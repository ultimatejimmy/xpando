/**
 * Pure logic of the form window (the questions the engine asks when a phrase with a form
 * expands). No dependencies, so it runs under Node for the tests
 * (`node --test --experimental-strip-types src/formlogic.test.ts`).
 */

export interface WindowField {
  /** `date`, `time` and `yesno` are text questions with an `input:` the engine passes along. */
  type: "text" | "choice" | "list" | "date" | "time" | "yesno";
  default: string;
  multiline: boolean;
  values: string[];
  separator: string;
  /** Date and time: how the answer is written (strftime style). */
  format: string;
  yesText: string;
  noText: string;
  /** Pick one: how to show the options; empty chooses by their number and length. */
  display: "" | "buttons" | "dropdown";
}

export interface FormConfig {
  title?: string;
  layout: string;
  fields: Record<string, RawField>;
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
type RawField = Partial<WindowField> & { type?: string; input?: string; yes_text?: string; no_text?: string };

export function normalize(raw: RawField | undefined): WindowField {
  let type: WindowField["type"] = raw?.type === "choice" || raw?.type === "list" ? raw.type : "text";
  if (type === "text" && (raw?.input === "date" || raw?.input === "time" || raw?.input === "yesno")) type = raw.input;
  const text = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);
  return {
    type,
    format: text(raw?.format, type === "date" ? "%B %d, %Y" : type === "time" ? "%I:%M %p" : ""),
    yesText: text(raw?.yes_text, "Yes"),
    noText: text(raw?.no_text, ""),
    display: raw?.display === "buttons" || raw?.display === "dropdown" ? raw.display : "",
    default: typeof raw?.default === "string" ? raw.default : "",
    multiline: raw?.multiline === true,
    values: Array.isArray(raw?.values) ? raw.values.map(String) : [],
    separator: typeof raw?.separator === "string" ? raw.separator : ", ",
  };
}

/** What each question holds when the window opens: a text box its default, a pick-one its default or first option, a pick-several its default. */
export type Answer = string | string[];

const two = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const clock = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

export function initialAnswer(f: WindowField, now: Date = new Date()): Answer {
  if (f.type === "text") return f.default;
  if (f.type === "date") return f.default === "today" ? isoDate(now) : /^\d{4}-\d{2}-\d{2}$/.test(f.default) ? f.default : "";
  if (f.type === "time") return f.default === "now" ? clock(now) : /^\d{1,2}:\d{2}$/.test(f.default) ? f.default : "";
  if (f.type === "yesno") return f.default === "yes" ? "yes" : "no";
  if (f.type === "choice") return f.values.includes(f.default) ? f.default : (f.values[0] ?? "");
  return f.values.includes(f.default) ? [f.default] : [];
}

/** The text an answer stands for in the phrase (a pick-several joined in option order). */
export function answerText(f: WindowField, a: Answer, locale?: string): string {
  if (f.type === "date" || f.type === "time") {
    const when = typeof a === "string" ? parseWhen(f.type, a) : null;
    return when ? formatWhen(f.format, when, locale) : "";
  }
  if (f.type === "yesno") return a === "yes" ? f.yesText : f.noText;
  if (typeof a === "string") return a;
  return f.values.filter((v) => a.includes(v)).join(f.separator);
}

/** Few and short enough to show as buttons instead of a drop-down. */
export function fitsAsButtons(f: WindowField): boolean {
  if (f.display === "dropdown") return false;
  if (f.display === "buttons") return f.values.length > 0;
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

/** A `YYYY-MM-DD` or `HH:MM` answer as a moment (a time is today at that time); null if empty or invalid. */
export function parseWhen(kind: "date" | "time", raw: string, today: Date = new Date()): Date | null {
  if (kind === "date") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getMonth() === Number(m[2]) - 1 ? d : null;
  }
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return new Date(today.getFullYear(), today.getMonth(), today.getDate(), Number(m[1]), Number(m[2]));
}

/** strftime-style: %Y %y %m %d %e %B %b %A %a %H %I %M %S %p %%; other text is kept. */
export function formatWhen(format: string, d: Date, locale?: string): string {
  const name = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, opts).format(d);
  return format.replace(/%([YymdeBbAaHIMSp%])/g, (_, c: string) => {
    switch (c) {
      case "Y": return String(d.getFullYear());
      case "y": return two(d.getFullYear() % 100);
      case "m": return two(d.getMonth() + 1);
      case "d": return two(d.getDate());
      case "e": return String(d.getDate());
      case "B": return name({ month: "long" });
      case "b": return name({ month: "short" });
      case "A": return name({ weekday: "long" });
      case "a": return name({ weekday: "short" });
      case "H": return two(d.getHours());
      case "I": return two(d.getHours() % 12 === 0 ? 12 : d.getHours() % 12);
      case "M": return two(d.getMinutes());
      case "S": return two(d.getSeconds());
      case "p": return d.getHours() < 12 ? "AM" : "PM";
      default: return "%";
    }
  });
}
