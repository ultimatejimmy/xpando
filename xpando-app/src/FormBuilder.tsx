import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Info, Plus, Trash2, X } from "lucide-react";
import { t } from "./translations/useTranslation";
import {
  FIELD_NAME,
  appendToLayout,
  buildLayout,
  layoutNames,
  newField,
  parseFields,
  parseLayout,
  renameInLayout,
  serializeFields,
  uniqueFieldName,
} from "./formfields";
import { DEFAULT_DATE_FORMAT, DEFAULT_TIME_FORMAT } from "./formfields";
import type { FieldKind, FormField } from "./formfields";
import { formatWhen } from "./formlogic";

/** Whether the text already has `{{macro.question}}` (spaces inside the braces are allowed). */
export function answerUsed(body: string, macro: string, question: string): boolean {
  return new RegExp(`\\{\\{\\s*${macro}\\.${question}\\s*\\}\\}`).test(body);
}

function kindLabels(): Record<FieldKind, string> {
  return {
    text: t("Text box"),
    choice: t("Pick one from a list"),
    list: t("Pick several from a list"),
    date: t("Date"),
    time: t("Time"),
    yesno: t("Yes or no"),
  };
}

const DATE_FORMATS = ["%B %d, %Y", "%m/%d/%Y", "%d/%m/%Y", "%Y-%m-%d", "%A, %B %d", "%b %e"];
const TIME_FORMATS = ["%I:%M %p", "%H:%M"];

/** How a date or time is written: a few ready choices with today's date as the example, or your own. */
function FormatPicker({ id, kind, value, onChange }: { id: string; kind: "date" | "time"; value: string; onChange: (v: string) => void }) {
  const presets = kind === "date" ? DATE_FORMATS : TIME_FORMATS;
  const [custom, setCustom] = useState(!presets.includes(value));
  const now = new Date();
  return (
    <div className="var-field">
      <label htmlFor={id}>{t("Written as")}</label>
      <select
        id={id}
        className="field"
        value={custom ? "" : value}
        onChange={(e) => {
          if (e.target.value === "") setCustom(true);
          else {
            setCustom(false);
            onChange(e.target.value);
          }
        }}
      >
        {presets.map((p) => (
          <option key={p} value={p}>
            {formatWhen(p, now)}
          </option>
        ))}
        <option value="">{t("Something else…")}</option>
      </select>
      {custom && (
        <>
          <input
            className="field mono"
            aria-label={t("Format")}
            value={value}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onChange(e.target.value)}
          />
          <p className="var-hint">
            <Info size={16} aria-hidden="true" />
            {t("Example: {example}. %Y year, %m month, %d day, %B month name, %A weekday, %H hour, %I hour (12), %M minute, %p AM/PM.", {
              example: formatWhen(value, now),
            })}
          </p>
        </>
      )}
    </div>
  );
}

/** The name box: applied on leaving it or Enter, so the layout is never half-renamed. */
function NameBox({ id, value, error, onCommit }: { id: string; value: string; error: boolean; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      id={id}
      className="field mono"
      value={draft}
      spellCheck={false}
      autoComplete="off"
      aria-invalid={error}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onCommit(draft.trim());
        }
      }}
    />
  );
}

/**
 * Builds a form macro's questions without writing YAML or a layout. The form text is written
 * from each question's prompt. A layout the user wrote by hand (text beside a box and the
 * like) is kept as it is and edited as text; so is `fields` YAML the builder can't show
 * without changing it (`fallback`).
 */
export function FormBuilder({
  macroName,
  body,
  insert,
  layout,
  fieldsRaw,
  onChange,
  fallback,
}: {
  /** The macro's name; an answer is used in the text as `{{macroName.question}}`. */
  macroName: string;
  /** The phrase text, to tell which answers it already uses. */
  body: string;
  /** Puts text at the cursor in the phrase; null when the text can't be edited from here. */
  insert: ((snippet: string) => void) | null;
  layout: string;
  fieldsRaw: string;
  /** New layout text and the new `fields` YAML (empty when there are no questions). */
  onChange: (layout: string, fields: string) => void;
  fallback: ReactNode;
}) {
  const uid = useId();
  const parsed = useMemo(() => parseFields(fieldsRaw), [fieldsRaw]);
  const built = useMemo(() => parseLayout(layout), [layout]);
  const [yamlMode, setYamlMode] = useState(false);
  const [fields, setFields] = useState<FormField[]>(parsed ?? []);
  const [labels, setLabels] = useState<Record<string, string>>(built?.labels ?? {});
  const [intro, setIntro] = useState(built?.intro ?? "");
  const [custom, setCustom] = useState(built === null);
  const written = useRef({ fields: fieldsRaw, layout });

  // Changed from outside (Undo, loading): take it over. Our own writes are not echoed back.
  useEffect(() => {
    if (fieldsRaw === written.current.fields && layout === written.current.layout) return;
    written.current = { fields: fieldsRaw, layout };
    if (parsed) setFields(parsed);
    setCustom(built === null);
    if (built) {
      setLabels(built.labels);
      setIntro(built.intro);
    }
  }, [fieldsRaw, layout, parsed, built]);

  if (parsed === null || yamlMode) {
    return (
      <>
        {parsed === null ? (
          <p className="var-hint">
            <Info size={16} aria-hidden="true" />
            {t("These questions use YAML the builder can't show without changing it, so they are edited as text.")}
          </p>
        ) : (
          <div>
            <button type="button" className="btn" onClick={() => setYamlMode(false)}>
              {t("Back to the question builder")}
            </button>
          </div>
        )}
        {fallback}
      </>
    );
  }

  function commit(next: FormField[], opts: { labels?: Record<string, string>; intro?: string; layout?: string } = {}) {
    const nextLabels = opts.labels ?? labels;
    const nextIntro = opts.intro ?? intro;
    setFields(next);
    setLabels(nextLabels);
    setIntro(nextIntro);
    const nextLayout = custom ? (opts.layout ?? layout) : buildLayout(nextIntro, next, nextLabels);
    const text = serializeFields(next);
    written.current = { fields: text, layout: nextLayout };
    onChange(nextLayout, text);
  }
  const patch = (i: number, p: Partial<FormField>) => commit(fields.map((f, j) => (j === i ? { ...f, ...p } : f)));

  function rename(i: number, name: string) {
    const from = fields[i].name;
    if (name === from) return;
    // An unusable name is kept as typed in the list (and flagged) but not written to the file.
    const usable = FIELD_NAME.test(name) && !fields.some((f, j) => j !== i && f.name === name);
    const nextLabels = { ...labels };
    if (usable && from in nextLabels) {
      nextLabels[name] = nextLabels[from];
      delete nextLabels[from];
    }
    commit(
      fields.map((f, j) => (j === i ? { ...f, name } : f)),
      { labels: nextLabels, layout: usable && from !== "" ? renameInLayout(layout, from, name) : layout },
    );
  }

  function add() {
    const name = uniqueFieldName("question", fields);
    commit([...fields, newField(name)], {
      labels: { ...labels, [name]: "" },
      layout: appendToLayout(layout, name),
    });
    requestAnimationFrame(() => document.getElementById(`${uid}-${fields.length}-label`)?.focus());
  }

  function move(i: number, d: number) {
    const j = i + d;
    if (j < 0 || j >= fields.length) return;
    const next = [...fields];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  }

  function setKind(i: number, kind: FieldKind) {
    const f = fields[i];
    const listy = kind === "choice" || kind === "list";
    // A start value only means something for the kind it was made for.
    const keepDefault = kind === f.kind || (f.kind === "text" && kind === "text") || (listy && (f.kind === "choice" || f.kind === "list"));
    patch(i, {
      kind,
      default: keepDefault ? f.default : "",
      values: listy && f.values.length === 0 ? ["Option 1", "Option 2"] : f.values,
      format: kind === "date" ? f.format || DEFAULT_DATE_FORMAT : kind === "time" ? f.format || DEFAULT_TIME_FORMAT : f.format,
      yesText: kind === "yesno" && f.yesText === "" && f.noText === "" ? "Yes" : f.yesText,
      display: kind === "choice" ? f.display : "",
    });
  }

  function useBuilderLayout() {
    // Keep what the old layout said above each box where it was a line of its own.
    const next = { ...labels };
    const lines = layout.split("\n").map((l) => l.trim());
    for (const f of fields) {
      const at = lines.findIndex((l) => l === `[[${f.name}]]`);
      if (!(f.name in next)) next[f.name] = at > 0 && lines[at - 1] !== "" && !lines[at - 1].includes("[[") ? lines[at - 1] : "";
    }
    setCustom(false);
    const nextLayout = buildLayout(intro, fields, next);
    setLabels(next);
    written.current = { fields: serializeFields(fields), layout: nextLayout };
    onChange(nextLayout, serializeFields(fields));
  }

  const inLayout = layoutNames(layout);
  const names = fields.map((f) => f.name);
  const missing = inLayout.filter((n) => !names.includes(n));
  const unplaced = names.filter((n) => n !== "" && !inLayout.includes(n));
  const kinds = kindLabels();

  return (
    <div className="var-field" role="group" aria-label={t("The questions")}>
      <span className="var-label">{t("The questions")}</span>
      {custom ? (
        <div className="var-field">
          <label htmlFor={`${uid}-layout`}>{t("What the form looks like")}</label>
          <textarea
            id={`${uid}-layout`}
            className="field"
            rows={4}
            value={layout}
            spellCheck={false}
            onChange={(e) => commit(fields, { layout: e.target.value })}
          />
          <p className="var-hint">
            <Info size={16} aria-hidden="true" />
            {t("This form text was written by hand, so it is kept as it is. Put [[name]] where an answer goes.")}{" "}
            <button type="button" className="btn" onClick={useBuilderLayout}>
              {t("Let the builder write it")}
            </button>
          </p>
        </div>
      ) : (
        <div className="var-field">
          <label htmlFor={`${uid}-intro`}>{t("Text above the questions (optional)")}</label>
          <input
            id={`${uid}-intro`}
            className="field"
            value={intro}
            autoComplete="off"
            onChange={(e) => commit(fields, { intro: e.target.value })}
          />
        </div>
      )}
      {fields.length === 0 && (
        <p className="var-hint">
          <Info size={16} aria-hidden="true" />
          {t("No questions yet. Add one to get started.")}
        </p>
      )}
      <ol className="var-cards">
        {fields.map((f, i) => {
          const id = `${uid}-${i}`;
          const bad = f.name === "" || !FIELD_NAME.test(f.name) || fields.some((o, j) => j !== i && o.name === f.name);
          return (
            <li className="var-card" key={i} aria-label={t("Question {name}", { name: f.name || i + 1 })}>
              {!custom && (
                <div className="var-field">
                  <label htmlFor={`${id}-label`}>{t("Question text")}</label>
                  <input
                    id={`${id}-label`}
                    className="field"
                    value={labels[f.name] ?? ""}
                    placeholder={t("What is the name?")}
                    autoComplete="off"
                    onChange={(e) => commit(fields, { labels: { ...labels, [f.name]: e.target.value } })}
                  />
                </div>
              )}
              <div className="var-head">
                <div className="var-field var-name">
                  <label htmlFor={`${id}-name`}>{t("Short name for the answer")}</label>
                  <NameBox id={`${id}-name`} value={f.name} error={bad} onCommit={(v) => rename(i, v)} />
                </div>
                <div className="var-field var-type">
                  <label htmlFor={`${id}-kind`}>{t("Answered with")}</label>
                  <select id={`${id}-kind`} className="field" value={f.kind} onChange={(e) => setKind(i, e.target.value as FieldKind)}>
                    {(Object.keys(kinds) as FieldKind[]).map((k) => (
                      <option key={k} value={k}>
                        {kinds[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="var-buttons">
                  <button type="button" className="btn btn-icon" aria-label={t("Move question up")} title={t("Move up")} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn btn-icon" aria-label={t("Move question down")} title={t("Move down")} disabled={i === fields.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon"
                    aria-label={t("Remove question {name}", { name: f.name || i + 1 })}
                    title={t("Remove question")}
                    onClick={() => commit(fields.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {bad && (
                <p className="var-error" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  {t("Give it a name of letters, digits and _ that no other question uses. Until then it is not saved.")}
                </p>
              )}
              {FIELD_NAME.test(f.name) && (
                <div className="form-use">
                  <span className="form-use-label">{t("Answer goes in the text as")}</span>
                  <code className="placeholder">{`{{${macroName}.${f.name}}}`}</code>
                  {answerUsed(body, macroName, f.name) ? (
                    <span className="form-use-ok">{t("Used in the text")}</span>
                  ) : (
                    insert && (
                      <button type="button" className="btn" onClick={() => insert(`{{${macroName}.${f.name}}}`)}>
                        {t("Put it in the text")}
                      </button>
                    )
                  )}
                </div>
              )}
              {f.kind === "date" || f.kind === "time" ? (
                <>
                  <FormatPicker id={`${id}-format`} kind={f.kind} value={f.format} onChange={(v) => patch(i, { format: v })} />
                  <div className="var-check">
                    <input
                      id={`${id}-now`}
                      type="checkbox"
                      checked={f.default === (f.kind === "date" ? "today" : "now")}
                      onChange={(e) => patch(i, { default: e.target.checked ? (f.kind === "date" ? "today" : "now") : "" })}
                    />
                    <label htmlFor={`${id}-now`}>{f.kind === "date" ? t("Start with today's date") : t("Start with the current time")}</label>
                  </div>
                </>
              ) : f.kind === "yesno" ? (
                <>
                  <div className="var-field">
                    <label htmlFor={`${id}-yes`}>{t("Put this in the text for Yes")}</label>
                    <input id={`${id}-yes`} className="field" value={f.yesText} autoComplete="off" onChange={(e) => patch(i, { yesText: e.target.value })} />
                  </div>
                  <div className="var-field">
                    <label htmlFor={`${id}-no`}>{t("Put this in the text for No (can be empty)")}</label>
                    <input id={`${id}-no`} className="field" value={f.noText} autoComplete="off" onChange={(e) => patch(i, { noText: e.target.value })} />
                  </div>
                  <div className="var-check">
                    <input id={`${id}-yesfirst`} type="checkbox" checked={f.default === "yes"} onChange={(e) => patch(i, { default: e.target.checked ? "yes" : "" })} />
                    <label htmlFor={`${id}-yesfirst`}>{t("Start on Yes")}</label>
                  </div>
                </>
              ) : f.kind === "text" ? (
                <>
                  <div className="var-field">
                    <label htmlFor={`${id}-default`}>{t("Starts with")}</label>
                    <input id={`${id}-default`} className="field" value={f.default} autoComplete="off" onChange={(e) => patch(i, { default: e.target.value })} />
                  </div>
                  <div className="var-check">
                    <input id={`${id}-multi`} type="checkbox" checked={f.multiline} onChange={(e) => patch(i, { multiline: e.target.checked })} />
                    <label htmlFor={`${id}-multi`}>{t("Allow several lines")}</label>
                  </div>
                </>
              ) : (
                <>
                  <div className="var-field" role="group" aria-label={t("Options")}>
                    <span className="var-label">{t("Options")}</span>
                    {f.values.map((v, k) => (
                      <div className="trigger-row" key={k}>
                        <input
                          className="field"
                          aria-label={t("Option {number}", { number: k + 1 })}
                          value={v}
                          autoComplete="off"
                          spellCheck={false}
                          onChange={(e) => patch(i, { values: f.values.map((x, j) => (j === k ? e.target.value : x)) })}
                        />
                        <button
                          type="button"
                          className="btn btn-icon"
                          aria-label={t("Remove option {number}", { number: k + 1 })}
                          title={t("Remove")}
                          onClick={() => patch(i, { values: f.values.filter((_, j) => j !== k) })}
                        >
                          <X size={16} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    <div>
                      <button type="button" className="btn" onClick={() => patch(i, { values: [...f.values, ""] })}>
                        <Plus size={16} aria-hidden="true" />
                        {t("Add option")}
                      </button>
                    </div>
                  </div>
                  <div className="var-field">
                    <label htmlFor={`${id}-default`}>{t("Selected at first")}</label>
                    <select id={`${id}-default`} className="field" value={f.default} onChange={(e) => patch(i, { default: e.target.value })}>
                      <option value="">{t("Nothing in particular")}</option>
                      {f.values.filter((v) => v !== "").map((v, k) => (
                        <option key={k} value={v}>
                          {v}
                        </option>
                      ))}
                      {f.default !== "" && !f.values.includes(f.default) && <option value={f.default}>{f.default}</option>}
                    </select>
                  </div>
                  {f.kind === "choice" && (
                    <div className="var-field">
                      <label htmlFor={`${id}-display`}>{t("Show the options as")}</label>
                      <select
                        id={`${id}-display`}
                        className="field"
                        value={f.display}
                        onChange={(e) => patch(i, { display: e.target.value as FormField["display"] })}
                      >
                        <option value="">{t("Automatic (buttons when there are few)")}</option>
                        <option value="buttons">{t("Buttons")}</option>
                        <option value="dropdown">{t("Drop-down list")}</option>
                      </select>
                    </div>
                  )}
                  {f.kind === "list" && (
                    <div className="var-field">
                      <label htmlFor={`${id}-sep`}>{t("Put this between the picked options")}</label>
                      <input id={`${id}-sep`} className="field mono" value={f.separator} placeholder=", " autoComplete="off" spellCheck={false} onChange={(e) => patch(i, { separator: e.target.value })} />
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ol>
      {custom && missing.length > 0 && (
        <p className="var-notice">
          <AlertTriangle size={16} aria-hidden="true" />
          <span className="grow">
            {t("The form text has {names} but no question for it.", { names: missing.map((n) => `[[${n}]]`).join(", ") })}
          </span>
          <button type="button" className="btn" onClick={() => commit([...fields, ...missing.map((n) => newField(n))])}>
            <Plus size={16} aria-hidden="true" />
            {t("Add the missing questions")}
          </button>
        </p>
      )}
      {custom && unplaced.length > 0 && (
        <p className="var-hint">
          <Info size={16} aria-hidden="true" />
          {t("Not shown yet, because the form text has no {names}.", { names: unplaced.map((n) => `[[${n}]]`).join(", ") })}
        </p>
      )}
      <div className="var-add">
        <button type="button" className="btn" onClick={add}>
          <Plus size={16} aria-hidden="true" />
          {t("Add a question")}
        </button>
        <button type="button" className="btn" onClick={() => setYamlMode(true)}>
          {t("Edit as YAML")}
        </button>
      </div>
    </div>
  );
}
