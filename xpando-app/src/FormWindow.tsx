import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "./translations/useTranslation";
import { answerText, fitsAsButtons, initialAnswer, normalize, parseRows, previewText } from "./formlogic";
import type { Answer, FormConfig, WindowField } from "./formlogic";
import "./formwindow.css";

/** The window the engine opens when a phrase with a form expands (`xpando --form`). */
export default function FormWindow() {
  const [config, setConfig] = useState<FormConfig | null>(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    invoke<FormConfig>("form_get")
      .then(setConfig)
      .catch((e) => setFailed(String(e)));
  }, []);

  if (failed) return <p className="fw-error">{failed}</p>;
  return config ? <Form config={config} /> : null;
}

function Form({ config }: { config: FormConfig }) {
  const rows = useMemo(() => parseRows(config.layout), [config.layout]);
  const fields = useMemo(() => {
    const out: Record<string, WindowField> = {};
    for (const r of rows) if (r.kind === "field") out[r.name] = normalize(config.fields[r.name]);
    return out;
  }, [rows, config.fields]);
  const [answers, setAnswers] = useState<Record<string, Answer>>(() =>
    Object.fromEntries(Object.entries(fields).map(([n, f]) => [n, initialAnswer(f)])),
  );
  const root = useRef<HTMLFormElement>(null);

  const texts = useMemo(
    () => Object.fromEntries(Object.entries(fields).map(([n, f]) => [n, answerText(f, answers[n] ?? "", navigator.language)])),
    [fields, answers],
  );
  const preview = config.preview ? previewText(config.preview.body, config.preview.name, texts) : null;

  // Fit the window to the form and show it, with the cursor in the first box.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const height = el.getBoundingClientRect().height;
    invoke("form_fit", { width: 460, height: Math.ceil(height) })
      .catch(() => undefined)
      .finally(() => el.querySelector<HTMLElement>("input, textarea, button.fw-chip")?.focus());
    // Once, at the start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = () => void invoke("form_done", { answers: null });
  function submit(e?: FormEvent) {
    e?.preventDefault();
    void invoke("form_done", { answers: texts });
  }
  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  }
  const set = (name: string, a: Answer) => setAnswers((all) => ({ ...all, [name]: a }));

  return (
    <form className="fw" ref={root} onSubmit={submit} onKeyDown={onKeyDown}>
      <div className="fw-body">
        {rows.map((row, i) => {
          if (row.kind === "note") {
            return (
              <p className="fw-note" key={i}>
                {row.text}
              </p>
            );
          }
          const f = fields[row.name];
          const id = `fw-${row.name}`;
          const value = answers[row.name];
          return (
            <div className="fw-field" key={i}>
              {row.label && (
                <label className="fw-label" htmlFor={id} id={`${id}-l`}>
                  {row.label}
                </label>
              )}
              {f.type === "text" &&
                (f.multiline ? (
                  <textarea id={id} className="fw-input" rows={4} value={value as string} onChange={(e) => set(row.name, e.target.value)} />
                ) : (
                  <input id={id} className="fw-input" value={value as string} autoComplete="off" onChange={(e) => set(row.name, e.target.value)} />
                ))}
              {(f.type === "date" || f.type === "time") && (
                <input
                  id={id}
                  type={f.type}
                  className="fw-input"
                  value={value as string}
                  onChange={(e) => set(row.name, e.target.value)}
                />
              )}
              {f.type === "yesno" && (
                <div className="fw-chips" role="radiogroup" aria-labelledby={row.label ? `${id}-l` : undefined}>
                  {(["yes", "no"] as const).map((v) => (
                    <button
                      type="button"
                      key={v}
                      role="radio"
                      aria-checked={value === v}
                      className={`fw-chip${value === v ? " is-on" : ""}`}
                      onClick={() => set(row.name, v)}
                    >
                      {v === "yes" ? t("Yes") : t("No")}
                    </button>
                  ))}
                </div>
              )}
              {f.type === "choice" &&
                (fitsAsButtons(f) ? (
                  <div className="fw-chips" role="radiogroup" aria-labelledby={row.label ? `${id}-l` : undefined}>
                    {f.values.map((v) => (
                      <button
                        type="button"
                        key={v}
                        role="radio"
                        aria-checked={value === v}
                        className={`fw-chip${value === v ? " is-on" : ""}`}
                        onClick={() => set(row.name, v)}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                ) : (
                  <select id={id} className="fw-input" value={value as string} onChange={(e) => set(row.name, e.target.value)}>
                    {f.values.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                ))}
              {f.type === "list" && (
                <div className="fw-chips" role="group" aria-labelledby={row.label ? `${id}-l` : undefined}>
                  {f.values.map((v) => {
                    const on = (value as string[]).includes(v);
                    return (
                      <button
                        type="button"
                        key={v}
                        role="checkbox"
                        aria-checked={on}
                        className={`fw-chip${on ? " is-on" : ""}`}
                        onClick={() => set(row.name, on ? (value as string[]).filter((x) => x !== v) : [...(value as string[]), v])}
                      >
                        {v}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {preview !== null && (
          <div className="fw-preview" aria-live="polite">
            <span className="fw-preview-label">{t("Will insert")}</span>
            <p>{preview}</p>
          </div>
        )}
      </div>
      <div className="fw-foot">
        <span className="fw-hint">{t("Ctrl+Enter to insert · Esc to cancel")}</span>
        <button type="button" className="fw-btn" onClick={cancel}>
          {t("Cancel")}
        </button>
        <button type="submit" className="fw-btn fw-primary">
          {t("Insert")}
        </button>
      </div>
    </form>
  );
}
