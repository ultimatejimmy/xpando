/**
 * Pure helpers for the `fields:` of a form macro: reading them into a list the form builder
 * can edit, and writing that list back as YAML. No dependencies, so they run under Node for the
 * tests (`node --test --experimental-strip-types src/formfields.test.ts`).
 *
 * This is deliberately not a YAML parser. It reads only the shape a form's fields have
 *
 *     name:
 *       type: choice
 *       default: "a"
 *       values:
 *         - "a"
 *         - "b"
 *
 * and returns `null` for anything else (comments, anchors, block strings, unknown keys), so
 * the caller can keep the text as it is and let the user edit it as YAML instead of losing it.
 */

/** `date`, `time` and `yesno` are text questions the engine knows (`type: text`) with an `input:` for xpando's window. */
export type FieldKind = "text" | "choice" | "list" | "date" | "time" | "yesno";

export const DEFAULT_DATE_FORMAT = "%B %d, %Y";
export const DEFAULT_TIME_FORMAT = "%I:%M %p";

export interface FormField {
  name: string;
  kind: FieldKind;
  default: string;
  /** Text fields only: a larger box that accepts line breaks. */
  multiline: boolean;
  /** Choice and list fields: the options. */
  values: string[];
  /** List fields only: what goes between the picked options; empty means espanso's `, `. */
  separator: string;
  /** Date and time: how the answer is written (strftime style, like the date macro). */
  format: string;
  /** Yes/no: the text for each answer (either may be empty). */
  yesText: string;
  noText: string;
  /** Pick one: "buttons", "dropdown", or empty to choose by the number of options. */
  display: "" | "buttons" | "dropdown";
}

export const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const KEYS = ["type", "default", "multiline", "values", "separator", "input", "format", "yes_text", "no_text", "display"];

export function newField(name: string, kind: FieldKind = "text"): FormField {
  return {
    name,
    kind,
    default: "",
    multiline: false,
    values: kind === "choice" || kind === "list" ? ["Option 1", "Option 2"] : [],
    separator: "",
    format: kind === "date" ? DEFAULT_DATE_FORMAT : kind === "time" ? DEFAULT_TIME_FORMAT : "",
    yesText: kind === "yesno" ? "Yes" : "",
    noText: "",
    display: "",
  };
}

// ---------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** A YAML scalar written plainly, in single quotes or in double quotes; null if anything else. */
function scalar(src: string): string | null {
  const s = src.trim();
  if (s === "") return "";
  if (s.startsWith('"')) {
    if (s.length < 2 || !s.endsWith('"')) return null;
    try {
      const v: unknown = JSON.parse(s);
      return typeof v === "string" ? v : null;
    } catch {
      return null;
    }
  }
  if (s.startsWith("'")) {
    if (s.length < 2 || !s.endsWith("'")) return null;
    const inner = s.slice(1, -1);
    // Inside single quotes the only escape is '' for a quote; a lone ' ends the string early.
    return /(^|[^'])'([^']|$)/.test(inner.replace(/''/g, "")) ? null : inner.replace(/''/g, "'");
  }
  // Plain: no comments, flow collections, anchors, tags, block markers or other special starts.
  if (/^[\[\]{}&*!|>%@`#]/.test(s) || /\s#/.test(s) || /:(\s|$)/.test(s)) return null;
  return s;
}

/** `[a, b, "c, d"]` as a list of scalars; null if it holds anything but plain scalars. */
function flowList(src: string): string[] | null {
  const s = src.trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return null;
  const inner = s.slice(1, -1);
  if (inner.trim() === "") return [];
  const parts: string[] = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (c === "\\" && quote === '"') cur += inner[++i] ?? "";
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === ",") {
      parts.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (quote) return null;
  parts.push(cur);
  const out: string[] = [];
  for (const p of parts) {
    const v = scalar(p);
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

/** Reads the `fields:` value; null when it is not in the simple shape (keep it as YAML then). */
export function parseFields(raw: string): FormField[] | null {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  if (lines.some((l) => l.trim().startsWith("#") || l.includes("\t"))) return null;
  const body = lines.filter((l) => l.trim() !== "");
  if (body.length === 0) return [];
  const base = indentOf(body[0]);
  const fields: FormField[] = [];
  let i = 0;
  while (i < body.length) {
    const head = body[i];
    if (indentOf(head) !== base) return null;
    const m = /^(\S[^:]*):\s*$/.exec(head.trim());
    if (!m) return null;
    const nameRaw = m[1];
    const name = nameRaw.startsWith('"') || nameRaw.startsWith("'") ? scalar(nameRaw) : nameRaw;
    if (name === null || fields.some((f) => f.name === name)) return null;
    i++;
    const field = newField(name);
    field.values = [];
    field.format = "";
    field.yesText = "";
    field.noText = "";
    let input = "";
    let childIndent = -1;
    const seen = new Set<string>();
    while (i < body.length && indentOf(body[i]) > base) {
      const line = body[i];
      const ind = indentOf(line);
      if (childIndent < 0) childIndent = ind;
      if (ind !== childIndent) return null;
      const kv = /^([A-Za-z_]+):(?:\s+(.*))?$/.exec(line.trim());
      if (!kv || !KEYS.includes(kv[1]) || seen.has(kv[1])) return null;
      const key = kv[1];
      const rest = (kv[2] ?? "").trim();
      seen.add(key);
      i++;
      if (key === "values") {
        if (rest !== "") {
          const list = flowList(rest);
          if (list === null) return null;
          field.values = list;
          continue;
        }
        // A block list: `- item` lines, indented the same as `values:` or deeper.
        while (i < body.length && indentOf(body[i]) >= childIndent && /^\s*-(\s|$)/.test(body[i])) {
          if (indentOf(body[i]) === childIndent && !body[i].trim().startsWith("-")) break;
          const v = scalar(body[i].trim().slice(1));
          if (v === null) return null;
          field.values.push(v);
          i++;
        }
        continue;
      }
      const v = scalar(rest);
      if (v === null || rest === "") {
        // `default:` with nothing is an empty default; any other key needs a value.
        if ((key === "default" || key === "yes_text" || key === "no_text") && rest === "") continue;
        return null;
      }
      if (key === "type") {
        if (v !== "text" && v !== "choice" && v !== "list") return null;
        field.kind = v;
      } else if (key === "input") {
        if (v !== "date" && v !== "time" && v !== "yesno") return null;
        input = v;
      } else if (key === "format") field.format = v;
      else if (key === "yes_text") field.yesText = v;
      else if (key === "no_text") field.noText = v;
      else if (key === "display") {
        if (v !== "buttons" && v !== "dropdown") return null;
        field.display = v;
      } else if (key === "default") field.default = v;
      else if (key === "separator") field.separator = v;
      else if (key === "multiline") {
        if (v !== "true" && v !== "false") return null;
        field.multiline = v === "true";
      }
    }
    if (input !== "") {
      if (field.kind !== "text") return null;
      field.kind = input as FieldKind;
      if (input === "date" && field.format === "") field.format = DEFAULT_DATE_FORMAT;
      if (input === "time" && field.format === "") field.format = DEFAULT_TIME_FORMAT;
    }
    fields.push(field);
  }
  return fields;
}

// ---------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------

const dq = (s: string) => JSON.stringify(s);

/** The `fields:` value for these fields (fields without a usable, unique name are left out). */
export function serializeFields(fields: FormField[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of fields) {
    if (!FIELD_NAME.test(f.name) || seen.has(f.name)) continue;
    seen.add(f.name);
    out.push(`${f.name}:`);
    const engineType = f.kind === "choice" || f.kind === "list" ? f.kind : "text";
    out.push(`  type: ${engineType}`);
    if (f.kind === "date" || f.kind === "time" || f.kind === "yesno") out.push(`  input: ${f.kind}`);
    if (f.default !== "") out.push(`  default: ${dq(f.default)}`);
    if (f.kind === "date") out.push(`  format: ${dq(f.format || DEFAULT_DATE_FORMAT)}`);
    if (f.kind === "time") out.push(`  format: ${dq(f.format || DEFAULT_TIME_FORMAT)}`);
    if (f.kind === "yesno") {
      out.push(`  yes_text: ${dq(f.yesText)}`);
      out.push(`  no_text: ${dq(f.noText)}`);
    }
    if (f.kind === "choice" && f.display !== "") out.push(`  display: ${dq(f.display)}`);
    if (f.kind === "text" && f.multiline) out.push("  multiline: true");
    if (f.kind === "list" && f.separator !== "") out.push(`  separator: ${dq(f.separator)}`);
    if (f.kind === "choice" || f.kind === "list") {
      if (f.values.length === 0) out.push("  values: []");
      else {
        out.push("  values:");
        for (const v of f.values) out.push(`    - ${dq(v)}`);
      }
    }
  }
  return out.join("\n");
}

// ---------------------------------------------------------------------------------------
// The layout
// ---------------------------------------------------------------------------------------

/** The names of the `[[name]]` places in the form's text, in order, without repeats. */
export function layoutNames(layout: string): string[] {
  return [...new Set([...layout.matchAll(/\[\[(\w+)\]\]/g)].map((m) => m[1]))];
}

/** Renames every `[[from]]` in the layout. */
export function renameInLayout(layout: string, from: string, to: string): string {
  return layout.split(`[[${from}]]`).join(`[[${to}]]`);
}

/** The layout with `[[name]]` added on a new line at the end. */
export function appendToLayout(layout: string, name: string): string {
  const base = layout.replace(/\s+$/, "");
  return base === "" ? `[[${name}]]` : `${base}\n[[${name}]]`;
}

/** A name that no field has yet: `base`, `base2`, … */
export function uniqueFieldName(base: string, fields: FormField[]): string {
  const taken = new Set(fields.map((f) => f.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

// ---------------------------------------------------------------------------------------
// A layout the builder writes itself
// ---------------------------------------------------------------------------------------

/** The text a builder-written layout holds: an optional intro, and a prompt per question. */
export interface BuiltLayout {
  intro: string;
  /** The text above each question's box, by question name. */
  labels: Record<string, string>;
}

/**
 * The layout for these questions: the intro, then for each question its prompt on one line
 * and `[[name]]` on the next, with a blank line between the parts.
 */
export function buildLayout(intro: string, fields: { name: string }[], labels: Record<string, string>): string {
  const chunks: string[] = [];
  if (intro.trim() !== "") chunks.push(intro.trim());
  for (const f of fields) {
    if (!FIELD_NAME.test(f.name)) continue;
    const label = (labels[f.name] ?? "").replace(/\s*\n\s*/g, " ").trim();
    chunks.push(label === "" ? `[[${f.name}]]` : `${label}\n[[${f.name}]]`);
  }
  return chunks.join("\n\n");
}

/**
 * Reads a layout that `buildLayout` could have written; null for any other (text beside a
 * box, several boxes on a line, text after a box), which then stays as the user wrote it.
 */
export function parseLayout(layout: string): BuiltLayout | null {
  const text = layout.replace(/\r\n?/g, "\n").trim();
  if (text === "") return { intro: "", labels: {} };
  const chunks = text.split(/\n[ \t]*\n/).map((c) => c.trim());
  let intro = "";
  const labels: Record<string, string> = {};
  for (let i = 0; i < chunks.length; i++) {
    const lines = chunks[i].split("\n");
    const last = lines[lines.length - 1].trim();
    const m = /^\[\[(\w+)\]\]$/.exec(last);
    if (!m) {
      // Text with no box: only as the very first chunk, and it is the intro.
      if (i !== 0 || chunks[i].includes("[[")) return null;
      intro = chunks[i];
      continue;
    }
    const before = lines.slice(0, -1);
    if (before.length > 1 || before.some((l) => l.includes("[[")) || m[1] in labels) return null;
    labels[m[1]] = before[0]?.trim() ?? "";
  }
  return { intro, labels };
}
