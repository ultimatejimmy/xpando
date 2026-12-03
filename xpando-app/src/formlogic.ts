/**
 * Pure logic of the form window (the questions the engine asks when a phrase with a form
 * expands). No dependencies, so it runs under Node for the tests
 * (`node --test --experimental-strip-types src/formlogic.test.ts`).
 */

export interface WindowField {
  type: "text" | "choice" | "list";
  default: string;
  multiline: boolean;
  values: string[];
  separator: string;
}

export interface FormConfig {
  title?: string;
  layout: string;
  fields: Record<string, Partial<WindowField> & { type?: string }>;
  preview?: { body: string; name: string } | null;
}

/** What the window shows, top to bottom. */
export type Row =
  | { kind: "note"; text: string }
  | { kind: "field"; name: string; label: string };

/**
 * Reads the layout: each line is text, a `[[name]]` box, or both. Text on a line with boxes, or on the line above a lone box,
 * becomes the prompt above the first box. Boxes are always shown full width, one under the
 * other, whatever the line looked like.
 */
export function parseRows(layout: string): Row[] {
  const lines = layout.replace(/\r\n?/g, "\n").split("\n");
  const rows: Row[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const names = [...line.matchAll(/\[\[(\w+)\]\]/g)].map((m) => m[1]);
    const text = line
      .replace(/\[\[(\w+)\]\]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (names.length === 0) {
      // A line of text right above a line that is only a box is that box's prompt.
      const next = lines[i + 1]?.trim() ?? "";
      const m = /^\[\[(\w+)\]\]$/.exec(next);
      if (m) {
        rows.push({ kind: "field", name: m[1], label: text });
        i++;
      } else rows.push({ kind: "note", text });
      continue;
    }
    names.forEach((name, k) => rows.push({ kind: "field", name, label: k === 0 ? text : "" }));
  }
  return rows;
}

/** A field as the engine sent it, with everything filled in. */
export function normalize(raw: Partial<WindowField> & { type?: string } | undefined): WindowField {
  const type = raw?.type === "choice" || raw?.type === "list" ? raw.type : "text";
  return {
    type,
    default: typeof raw?.default === "string" ? raw.default : "",
    multiline: raw?.multiline === true,
    values: Array.isArray(raw?.values) ? raw.values.map(String) : [],
    separator: typeof raw?.separator === "string" ? raw.separator : ", ",
  };
}

/** What each question holds when the window opens: a text box its default, a pick-one its default or first option, a pick-several its default. */
export type Answer = string | string[];

export function initialAnswer(f: WindowField): Answer {
  if (f.type === "text") return f.default;
  if (f.type === "choice") return f.values.includes(f.default) ? f.default : (f.values[0] ?? "");
  return f.values.includes(f.default) ? [f.default] : [];
}

/** The text an answer stands for in the phrase (a pick-several joined in option order). */
export function answerText(f: WindowField, a: Answer): string {
  if (typeof a === "string") return a;
  return f.values.filter((v) => a.includes(v)).join(f.separator);
}

/** Few and short enough to show as buttons instead of a drop-down. */
export function fitsAsButtons(f: WindowField): boolean {
  return f.values.length > 0 && f.values.length <= 6 && f.values.join("").length <= 60;
}

/**
 * The phrase with this form's answers put in: `{{form.name}}` becomes the answer. Anything
 * else (the date, the clipboard, other forms) is left as written, since only the engine knows it.
 */
export function previewText(body: string, formName: string, answers: Record<string, string>): string {
  return body.replace(/\{\{\s*(\w+)\.(\w+)\s*\}\}/g, (all, name: string, field: string) =>
    name === formName && field in answers ? answers[field] : all,
  );
}
