import type { NewPlace } from "./WorksIn";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import "./editor.css";
import { useVars } from "./VarsEditor"; // xpando:vars
import { useAdvanced } from "./AdvancedPanels";
import { HelpTip } from "./HelpTip";
import { BodyModeSwitch, RichBodyEditor } from "./RichLazy"; // xpando:richtext
import type { BodyMode } from "./RichLazy"; // xpando:richtext
import { readClipboard } from "./clipboard"; // xpando:richtext
import { isBlankHtml, listWords } from "./richtextUtil"; // xpando:richtext
import type { RichHandle } from "./richtextUtil"; // xpando:richtext
import { t, useTranslation } from "./translations/useTranslation";

/** espanso's per-match options as the backend sends them (`null` = not set in the file). */
export interface EditorOptions {
  word: boolean | null;
  left_word: boolean | null;
  right_word: boolean | null;
  propagate_case: boolean | null;
  uppercase_style: string | null;
  force_mode: string | null;
  search_terms: string[];
  /** The xpando folder (`null`: not set, so the one named after the file; `""`: no folder). */
  folder: string | null;
}

export const NO_OPTIONS: EditorOptions = {
  word: null,
  left_word: null,
  right_word: null,
  propagate_case: null,
  uppercase_style: null,
  force_mode: null,
  search_terms: [],
  folder: null,
};

/** Tolerates a backend that predates `options`. */
export function normalizeOptions(o: Partial<EditorOptions> | null | undefined): EditorOptions {
  return { ...NO_OPTIONS, ...(o ?? {}), search_terms: o?.search_terms ?? [] };
}

function optionsKey(o: EditorOptions): string {
  return JSON.stringify([
    o.word,
    o.left_word,
    o.right_word,
    o.propagate_case,
    o.uppercase_style,
    o.force_mode,
    o.search_terms,
    o.folder,
  ]);
}

/** The parts of the browser's phrase and folder types that editing needs. */
export interface EditorPhrase {
  triggers: string[];
  is_regex: boolean;
  label: string | null;
  kind: string;
  content: string;
  preview: string;
  vars: { name: string; kind: string; params: [string, string][] }[];
  comment: string | null;
  index: number;
  line: number | null;
  options: EditorOptions;
}

export interface EditorFolder {
  name: string;
  file: string;
  hash: string;
  warnings: string[];
  phrases: EditorPhrase[];
}

/** Prefix the backend puts on the error for a file that changed since it was loaded. */
const CONFLICT_PREFIX = "file-changed:";

function isConflict(message: string): boolean {
  return message.startsWith(CONFLICT_PREFIX);
}

function errorText(e: unknown): string {
  return String(e);
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function phraseName(p: EditorPhrase): string {
  return p.label || p.triggers[0] || t("(untitled)");
}

/** Whether two reads of a phrase are the same entry content (the line may move). */
function samePhrase(a: EditorPhrase, b: EditorPhrase): boolean {
  return (
    sameList(a.triggers, b.triggers) &&
    a.is_regex === b.is_regex &&
    a.label === b.label &&
    a.kind === b.kind &&
    a.content === b.content &&
    a.comment === b.comment &&
    JSON.stringify(a.vars) === JSON.stringify(b.vars) &&
    optionsKey(normalizeOptions(a.options)) === optionsKey(normalizeOptions(b.options))
  );
}

// ---------------------------------------------------------------------------------------
// Option descriptions
// ---------------------------------------------------------------------------------------

type FlagKey = "word" | "left_word" | "right_word" | "propagate_case";

type FlagDef = { key: FlagKey; label: string; help: string; advanced?: boolean };

function getFlags(): FlagDef[] {
  return [
    {
      key: "word",
      label: t("Only expand when I type it as a whole word"),
      help: t("The trigger only expands when it has a space or punctuation on both sides, so it does not fire inside another word."),
    },
    {
      key: "propagate_case",
      label: t("Match the capitalization I type"),
      help: t("Typing the trigger capitalised or in capitals gives a capitalised or all-capitals result."),
    },
    {
      key: "left_word",
      label: t("Only expand at the start of a word"),
      help: t("Only expand when the trigger starts a word, so it does not fire in the middle of one."),
      advanced: true,
    },
    {
      key: "right_word",
      label: t("Only expand at the end of a word"),
      help: t("Only expand when the trigger ends a word, so it does not fire before more letters."),
      advanced: true,
    },
  ];
}

/** The file's own name of an option, shown small next to the plain label in Advanced mode. */
function KeyName({ name }: { name: string }) {
  return <code className="opt-key">{name}</code>;
}

function uppercaseStyles(): [string, string][] {
  return [
    ["", t("Default (all capitals)")],
    ["uppercase", t("All capitals")],
    ["capitalize", t("First letter only")],
    ["capitalize_words", t("First letter of each word")],
  ];
}

function forceModes(): [string, string][] {
  return [
    ["", t("Automatic")],
    ["clipboard", t("Paste from the clipboard")],
    ["keys", t("Type with the keyboard")],
  ];
}

function optionLabel(list: [string, string][], value: string): string {
  return list.find(([v]) => v === value)?.[1] ?? value;
}

/** Short names for the options that are set, for chips in the detail pane. */
export function optionChipTexts(raw: EditorOptions | null | undefined): string[] {
  const o = normalizeOptions(raw);
  const out: string[] = [];
  if (o.word) out.push(t("Whole word"));
  if (o.left_word) out.push(t("Word start"));
  if (o.right_word) out.push(t("Word end"));
  if (o.propagate_case) {
    out.push(
      o.uppercase_style
        ? t("Match case: {style}", { style: optionLabel(uppercaseStyles(), o.uppercase_style).toLowerCase() })
        : t("Match case"),
    );
  }
  if (o.force_mode) out.push(
      o.force_mode === "clipboard"
        ? t("Pastes")
        : o.force_mode === "keys"
          ? t("Types")
          : t("Mode: {mode}", { mode: o.force_mode }),
    );
  if (o.search_terms.length > 0) {
    out.push(
      o.search_terms.length === 1 ? t("1 search term") : t("{count} search terms", { count: o.search_terms.length }),
    );
  }
  return out;
}

/** The active options as small chips; nothing when none are set. */
export function OptionChips({ options }: { options: EditorOptions | null | undefined }) {
  const texts = optionChipTexts(options);
  if (texts.length === 0) return null;
  return (
    <>
      <p className="detail-meta">{t("Options")}</p>
      <div className="chips">
        {texts.map((text) => (
          <span className="chip" key={text}>
            {text}
          </span>
        ))}
      </div>
    </>
  );
}

/** Error text, plus a Reload button when the file changed on disk. */
function ErrorMessage({ message, onReload }: { message: string; onReload: () => void }) {
  const conflict = isConflict(message);
  return (
    <div className="editor-error" role="alert">
      <AlertTriangle size={16} aria-hidden="true" />
      <span className="grow">{conflict ? message.slice(CONFLICT_PREFIX.length).trim() : message}</span>
      {conflict && (
        <button type="button" className="btn" onClick={onReload}>
          <RefreshCw size={16} aria-hidden="true" />
          {t("Reload")}
        </button>
      )}
    </div>
  );
}

/** What "New phrase from clipboard" starts the editor with. */
export interface ClipboardStart {
  mode: BodyMode;
  /** HTML in rich mode, plain text in plain mode. */
  body: string;
  /** What could not be kept, in plain words. */
  notes: string[];
}

/** "New phrase" and, next to it, "New phrase from clipboard". */
export function NewPhraseButton({
  onClick,
  onFromClipboard,
  disabled,
}: {
  onClick: () => void;
  onFromClipboard: (start: ClipboardStart) => void;
  disabled?: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);
  async function fromClipboard() {
    setMessage(null);
    const r = await readClipboard();
    if (!r.ok) {
      setMessage(r.message);
      return;
    }
    const c = r.content;
    onFromClipboard(
      c.kind === "rich" ? { mode: "rich", body: c.html, notes: c.notes } : { mode: "plain", body: c.text, notes: [] },
    );
  }
  return (
    <>
      <div className="new-phrase-row">
        <button type="button" className="btn btn-primary" onClick={onClick} disabled={disabled}>
          <Plus size={16} aria-hidden="true" />
          {t("New phrase")}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void fromClipboard()}
          disabled={disabled}
          title={t("Start a new phrase with what you copied, keeping its formatting")}
        >
          <ClipboardPaste size={16} aria-hidden="true" />
          {t("From clipboard")}
        </button>
      </div>
      {message && (
        <p className="rt-error new-phrase-message" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          {message}
        </p>
      )}
    </>
  );
}

/** Modal shown when the user tries to leave an editor that has unsaved changes. */
export function UnsavedChangesDialog({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const discarding = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="confirm"
      aria-labelledby={titleId}
      onClose={() => {
        if (!discarding.current) onKeep();
      }}
    >
      <h2 id={titleId} className="confirm-title">
        {t("Discard your changes?")}
      </h2>
      <p>{t("You have changes to this phrase that are not saved yet. If you leave now they are lost.")}</p>
      <div className="editor-buttons">
        <button type="button" className="btn btn-primary" autoFocus onClick={onKeep}>
          {t("Keep editing")}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => {
            discarding.current = true;
            ref.current?.close();
            onDiscard();
          }}
        >
          {t("Discard changes")}
        </button>
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------------------------
// The editor
// ---------------------------------------------------------------------------------------

interface EditorProps {
  folders: EditorFolder[];
  /** The file the phrase lives in, or the file a new phrase is added to. */
  file: string;
  /** The phrase as it was when editing started, or null to create one. Keep it stable. */
  phrase: EditorPhrase | null;
  /** Called with the reloaded folder and the index of the phrase to select. */
  onSaved: (folder: EditorFolder, select: number) => void;
  /** Leave the editor. The parent decides whether to ask first (see `onDirtyChange`). */
  onCancel: () => void;
  /** Reloads every folder from disk and returns them (null when that failed). */
  onReload: () => Promise<EditorFolder[] | null>;
  /** Reports whether the editor holds unsaved changes. */
  onDirtyChange: (dirty: boolean) => void;
  /** A new phrase that starts with the clipboard's text (xpando:richtext). */
  start?: ClipboardStart;
  /** The "Works in" control for the header, given whether there are unsaved changes. */
  worksIn?: (dirty: boolean) => ReactNode;
  /** For a new phrase: the "Works in" control, given the current choice and how to change it. */
  newWorksIn?: (place: NewPlace, setPlace: (next: NewPlace) => void) => ReactNode;
  /** Tells the user something after the editor has closed (the phrase was saved but not moved). */
  onNotice?: (text: string) => void;
  /** For a new phrase: where it should work to start with (an app selected in the list). */
  initialPlace?: NewPlace;
  /** The folders a phrase can be filed in. */
  folderNames?: string[];
  /** The folder an existing phrase is in when it has no label of its own (its file's). */
  fileDefaultFolder?: string | null;
  /** For a new phrase: the folder it starts in (`null`: none). */
  initialFolder?: string | null;
}

/** Plain text of a draft, for the copy button. */
function draftText(
  triggers: string[],
  label: string,
  description: string,
  body: string,
  o: EditorOptions,
): string {
  const lines = [
    triggers.length > 1
      ? t("Triggers: {list}", { list: triggers.join(", ") })
      : t("Trigger: {list}", { list: triggers.join(", ") }),
  ];
  if (label) lines.push(t("Name: {text}", { text: label }));
  if (description) lines.push(t("Description: {text}", { text: description.replace(/\n/g, "\n  ") }));
  const opts = optionChipTexts(o);
  if (opts.length > 0) lines.push(t("Options: {list}", { list: opts.join(", ") }));
  if (o.search_terms.length > 0) lines.push(t("Search terms: {list}", { list: o.search_terms.join(", ") }));
  lines.push(t("Text:"), body);
  return lines.join("\n");
}

export function PhraseEditor({
  folders,
  file: fileProp,
  phrase,
  onSaved,
  onCancel,
  onReload,
  onDirtyChange,
  start,
  worksIn,
  newWorksIn,
  onNotice,
  initialPlace,
  folderNames,
  fileDefaultFolder,
  initialFolder,
}: EditorProps) {
  const { language } = useTranslation();
  const file = fileProp;
  // A new phrase is saved into this folder first, then moved to where the user chose.
  const [newPlace, setNewPlace] = useState<NewPlace>(initialPlace ?? null);
  const folder = folders.find((f) => f.file === file);
  const baseOptions = useMemo(
    () => normalizeOptions(phrase ? phrase.options : { folder: initialFolder ?? "" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phrase],
  );
  const [triggers, setTriggers] = useState<string[]>(phrase ? phrase.triggers : [""]);
  const [label, setLabel] = useState(phrase?.label ?? "");
  const [description, setDescription] = useState(phrase?.comment ?? "");
  const [body, setBody] = useState(start?.body ?? phrase?.content ?? "");
  // xpando:richtext — `body` holds HTML in rich mode and plain text in plain mode.
  const originalMode: BodyMode = phrase?.kind === "html" ? "rich" : "plain";
  const [mode, setMode] = useState<BodyMode>(start?.mode ?? originalMode);
  const [switches, setSwitches] = useState(0);
  const [opts, setOpts] = useState<EditorOptions>(baseOptions);
  const [termDraft, setTermDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Which Save button was used last, so the save error appears next to it.
  const [saveFrom, setSaveFrom] = useState<"top" | "bottom">("top");
  const [stale, setStale] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const firstTrigger = useRef<HTMLInputElement>(null);
  const [advanced] = useAdvanced();
  // "More options" is closed until asked for; Advanced mode opens it, since that is what it is for.
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (advanced) setMoreOpen(true);
  }, [advanced]);
  const uid = useId();
  const richRef = useRef<RichHandle | null>(null); // xpando:richtext — insert at the cursor

  useEffect(() => {
    firstTrigger.current?.focus();
  }, []);

  const triggersEditable = !phrase || !phrase.is_regex;
  const bodyEditable = !phrase || phrase.kind === "replace" || phrase.kind === "html"; // xpando:vars, xpando:richtext
  const bodyNote = !phrase
    ? null
    : phrase.kind !== "replace"
      ? t("This phrase's text is stored as {kind}. It can't be edited here yet; the text is shown read-only.", {
          kind: phrase.kind,
        })
      : null;
  // xpando:vars — the Variables editor and Insert macro menu (see VarsEditor.tsx).
  const vars = useVars({
    file,
    index: phrase ? phrase.index : null,
    hasVars: (phrase?.vars.length ?? 0) > 0,
    body,
    setBody,
    bodyId: `${uid}-body`,
    richRef,
    bodyEditable,
    bodyIsHtml: mode === "rich",
    onBodyReplaced: () => setSwitches((n) => n + 1), // the rich text editor starts again from the new body
  });

  const { problems, warnings } = useMemo(() => {
    const problems: string[] = [];
    const warnings: string[] = [];
    if (triggersEditable) {
      if (triggers.some((trig) => trig.trim() === "")) problems.push(t("Every trigger needs text."));
      const seen = new Set<string>();
      for (const trig of triggers) {
        if (trig.trim() === "") continue;
        if (seen.has(trig)) problems.push(t("The trigger “{trigger}” is listed twice.", { trigger: trig }));
        seen.add(trig);
        const inFile = folder?.phrases.some(
          (p) => !p.is_regex && p.index !== phrase?.index && p.triggers.includes(trig),
        );
        if (inFile) {
          problems.push(t("The trigger “{trigger}” is already used by another phrase in this file.", { trigger: trig }));
        }
        const elsewhere = folders
          .filter((f) => f.file !== file && f.phrases.some((p) => !p.is_regex && p.triggers.includes(trig)))
          .map((f) => f.name);
        if (elsewhere.length > 0) {
          warnings.push(
            t("“{trigger}” is also used in {folders}. espanso may expand either one.", {
              trigger: trig,
              folders: elsewhere.join(", "),
            }),
          );
        }
      }
    }
    if (bodyEditable && (mode === "rich" ? isBlankHtml(body) : body.trim() === "")) {
      problems.push(t("Enter the text to insert.")); // xpando:richtext
    }
    if (termDraft.trim() !== "") {
      problems.push(t("Press Add to keep the search term you typed, or clear it."));
    }
    // xpando:vars
    return {
      problems: [...problems, ...vars.problems],
      warnings: [...warnings, ...vars.warnings],
    };
  }, [
    triggers,
    body,
    bodyEditable,
    triggersEditable,
    folder,
    folders,
    file,
    phrase,
    termDraft,
    mode,
    vars.problems,
    vars.warnings,
    language,
  ]);

  // What is set under "More options", so a closed disclosure still says what is inside.
  const moreSummary = [
    opts.propagate_case === true ? t("match capitalization") : null,
    advanced && opts.left_word === true ? t("start of word") : null,
    advanced && opts.right_word === true ? t("end of word") : null,
    description.trim() !== "" ? t("description") : null,
    opts.search_terms.length > 0
      ? opts.search_terms.length === 1
        ? t("1 search term")
        : t("{count} search terms", { count: opts.search_terms.length })
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  // Options that only Advanced mode shows: still kept and saved, so say they exist.
  const hiddenOptions = [
    opts.left_word ? t("start-of-word matching") : null,
    opts.right_word ? t("end-of-word matching") : null,
    opts.uppercase_style ? t("a capitals style") : null,
    opts.force_mode ? t("a chosen way of inserting the text") : null,
  ].filter((x): x is string => x !== null);

  const optionsChanged = optionsKey(opts) !== optionsKey(baseOptions);
  const descriptionChanged = description !== (phrase?.comment ?? "");
  const dirty = phrase
    ? !sameList(triggers, phrase.triggers) ||
      label !== (phrase.label ?? "") ||
      (bodyEditable && body !== phrase.content) ||
      descriptionChanged ||
      optionsChanged ||
      mode !== originalMode || // xpando:richtext
      vars.dirty // xpando:vars
    : triggers.length > 1 ||
      triggers.some((trig) => trig !== "") ||
      label !== "" ||
      body !== "" ||
      description !== "" ||
      optionsChanged ||
      mode !== originalMode || // xpando:richtext
      vars.dirty; // xpando:vars

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // Close the window or reload the page: the browser asks first while there is a draft.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function setTrigger(i: number, value: string) {
    setTriggers((ts) => ts.map((trig, j) => (j === i ? value : trig)));
  }

  function patchOptions(p: Partial<EditorOptions>) {
    setOpts((o) => ({ ...o, ...p }));
  }

  function addTerm() {
    const term = termDraft.trim();
    if (term === "") return;
    if (!opts.search_terms.includes(term)) patchOptions({ search_terms: [...opts.search_terms, term] });
    setTermDraft("");
  }

  async function save(from: "top" | "bottom" = "top") {
    if (!folder || problems.length > 0 || saving || stale) return;
    setSaveFrom(from);
    setSaving(true);
    setError(null);
    const labelOut = label === (phrase?.label ?? "") ? (phrase?.label ?? null) : label.trim() || null;
    try {
      const rich = mode === "rich"; // xpando:richtext
      const comment = !phrase || !descriptionChanged
        ? "Keep"
        : description.trim() === ""
          ? "Clear"
          : { Set: description };
      // xpando:richtext — editing an html phrase, or switching between plain and rich text.
      if (phrase && (originalMode === "rich" || mode !== originalMode)) {
        const switched = mode !== originalMode;
        let saved = await invoke<EditorFolder>("save_rich_phrase", {
          file,
          index: phrase.index,
          edit: {
            triggers,
            label: labelOut,
            body: rich ? null : body,
            comment,
            options: optionsChanged ? opts : null,
          },
          convert: switched ? (rich ? "html" : "plain") : null,
          html: rich && (switched || body !== phrase.content) ? body : null,
          expectedHash: folder.hash,
        });
        // The variables go in a second write (the rich-text command does not carry them);
        // it starts from the hash the first write returned.
        if (vars.dirty) {
          saved = await invoke<EditorFolder>("save_phrase_vars", {
            file,
            index: phrase.index,
            change: { vars: vars.specs, body: null },
            edit: { triggers, label: labelOut, body: null, comment: "Keep", options: null },
            expectedHash: saved.hash,
          });
        }
        onSaved(saved, phrase.index);
      } else if (!phrase && rich) {
        let saved = await invoke<EditorFolder>("create_rich_phrase", {
          file,
          phrase: {
            triggers,
            label: labelOut,
            body: "",
            comment: description.trim() === "" ? null : description,
            options: opts,
          },
          html: body,
          expectedHash: folder.hash,
        });
        const newIndex = Math.max(...saved.phrases.map((p) => p.index));
        if (vars.dirty && vars.specs) {
          saved = await invoke<EditorFolder>("save_phrase_vars", {
            file,
            index: newIndex,
            change: { vars: vars.specs, body: null },
            edit: { triggers, label: labelOut, body: null, comment: "Keep", options: null },
            expectedHash: saved.hash,
          });
        }
        await finishNew(saved, newIndex);
      } else if (phrase) {
        const edit = {
          triggers,
          label: labelOut,
          body: bodyEditable ? body : null,
          comment,
          options: optionsChanged ? opts : null,
        };
        // xpando:vars — when the variables changed, text and variables go in one write.
        const saved = vars.dirty
          ? await invoke<EditorFolder>("save_phrase_vars", {
              file,
              index: phrase.index,
              change: { vars: vars.specs, body: bodyEditable ? body : null },
              edit: { ...edit, body: null },
              expectedHash: folder.hash,
            })
          : await invoke<EditorFolder>("save_phrase", {
              file,
              index: phrase.index,
              edit,
              expectedHash: folder.hash,
            });
        onSaved(saved, phrase.index);
      } else {
        const newPhrase = {
          triggers,
          label: labelOut,
          body,
          comment: description.trim() === "" ? null : description,
          options: opts,
        };
        const saved =
          vars.dirty && vars.specs
            ? await invoke<EditorFolder>("create_phrase_with_vars", {
                file,
                phrase: newPhrase,
                variables: vars.specs,
                expectedHash: folder.hash,
              })
            : await invoke<EditorFolder>("create_phrase", {
                file,
                phrase: newPhrase,
                expectedHash: folder.hash,
              });
        await finishNew(saved, Math.max(...saved.phrases.map((p) => p.index)));
      }
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  /** A new phrase was added to `file`; when it should work in certain apps, move it there now. */
  async function finishNew(saved: EditorFolder, index: number) {
    if (!newPlace) {
      onSaved(saved, index);
      return;
    }
    try {
      const out = await invoke<{ to_file: string; to_index: number }>("set_phrase_where", {
        file,
        index,
        place: { kind: "apps", exes: newPlace.exes, names: newPlace.names },
        expectedHash: saved.hash,
      });
      const all = await onReload();
      const dest = all?.find((f) => f.file === out.to_file);
      if (dest) onSaved(dest, out.to_index);
      else onSaved(saved, index);
    } catch (err) {
      // The phrase exists already, so leave the editor and say where it ended up.
      onSaved(saved, index);
      onNotice?.(
        t("The phrase was saved in “{folder}”, but it could not be moved to the chosen apps. {error}", {
          folder: folder?.name ?? file,
          error: errorText(err),
        }),
      );
    }
  }

  // Ctrl+S saves from anywhere in the window while no dialog is open.
  const saveRef = useRef(save);
  saveRef.current = save;
  const varsRef = useRef(vars);
  varsRef.current = vars;
  // A macro name still being typed is applied first; the save then waits for the next render,
  // so it sees the renamed macro and text.
  const [saveSoon, setSaveSoon] = useState(false);
  useEffect(() => {
    if (!saveSoon) return;
    setSaveSoon(false);
    void saveRef.current();
  }, [saveSoon]);
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (document.querySelector("dialog[open]")) return;
        const name = varsRef.current.commitPendingName();
        if (name === "problem") return; // the name box says why; nothing is saved
        if (name === "applied") setSaveSoon(true);
        else void saveRef.current();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  /** Reload after a conflict, keeping the draft. */
  async function reload() {
    const fresh = await onReload();
    if (!fresh) return;
    setError(null);
    setSaving(false);
    const f = fresh.find((x) => x.file === file);
    if (!f) {
      setStale(t("The file this phrase belongs to is gone."));
      return;
    }
    if (phrase) {
      const live = f.phrases.find((p) => p.index === phrase.index);
      if (!live) {
        setStale(t("This phrase is no longer in the file."));
      } else if (!samePhrase(live, phrase)) {
        setStale(t("This phrase was changed in the file after you started editing."));
      }
    }
    // Otherwise the entry is unchanged on disk: the draft stays and can be saved again.
  }

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(draftText(triggers, label, description, body, opts));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t("Could not copy. Select the text above and copy it by hand."));
    }
  }

  function onFormKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      // Enter in a single-line field never saves; Ctrl+S or the Save button does.
      e.preventDefault();
    }
  }

  /** One checkbox of "When it expands", with its longer help one click away. */
  function flagRow({ key, label: text, help }: FlagDef) {
    return (
      <div className="opt-row" key={key}>
        <input
          type="checkbox"
          id={`${uid}-${key}`}
          checked={opts[key] === true}
          onChange={(e) => {
            const on = e.target.checked;
            const off = baseOptions[key] === false ? false : null;
            if (key === "propagate_case") {
              patchOptions({ propagate_case: on ? true : off, ...(on ? {} : { uppercase_style: null }) });
            } else {
              patchOptions({ [key]: on ? true : off });
            }
          }}
        />
        <label htmlFor={`${uid}-${key}`}>
          {text}
          {advanced && <KeyName name={key} />}
        </label>
        <HelpTip label={text}>{help}</HelpTip>
      </div>
    );
  }

  const staleView = stale !== null;
  const saveDisabled = saving || problems.length > 0 || (!!phrase && !dirty);

  if (staleView) {
    return (
      <div className="editor" role="region" aria-label={t("Unsaved draft")}>
        <h2 className="detail-title">{phrase ? t("Draft for “{name}”", { name: phraseName(phrase) }) : t("Draft for a new phrase")}</h2>
        <div className="editor-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span className="grow">
            {stale}{" "}
            {t("Your unsaved draft is kept below, read-only, so nothing you typed is lost. Copy it, then close this to see the current version.")}
          </span>
        </div>
        <div className="draft-copy">
          <pre aria-label={t("Your draft")}>{draftText(triggers, label, description, body, opts)}</pre>
          <div className="editor-buttons">
            <button type="button" className="btn btn-primary" onClick={() => void copyDraft()}>
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copied ? t("Copied") : t("Copy draft")}
            </button>
            <button type="button" className="btn" onClick={onCancel}>
              {t("Close draft")}
            </button>
          </div>
          {error && (
            <p className="editor-note" role="alert">
              <Info size={16} aria-hidden="true" />
              {error}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <form
      className="editor"
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
        void save(submitter?.dataset.where === "bottom" ? "bottom" : "top");
      }}
      onKeyDown={onFormKeyDown}
      aria-label={phrase ? t("Edit phrase") : t("New phrase")}
    >
      <div className="editor-head">
        <h2 className="detail-title">{phrase ? t("Edit “{name}”", { name: phraseName(phrase) }) : t("New phrase")}</h2>
        {!(phrase && worksIn) && !(!phrase && newWorksIn) && (
          <p className="detail-meta editor-where">
            {phrase
              ? t("In {where}", { where: advanced ? (folder?.file ?? file) : (folder?.name ?? file) })
              : t("Will be added to {where}", { where: advanced ? (folder?.file ?? file) : (folder?.name ?? file) })}
          </p>
        )}
      </div>

      <div className="editor-panel">
        <div className="editor-pair">
        <div className="editor-group" role="group" aria-labelledby={`${uid}-triggers`}>
          <span className="editor-legend" id={`${uid}-triggers`}>
            {phrase?.is_regex ? t("Regex trigger") : triggers.length > 1 ? t("Triggers") : t("Trigger")}
          </span>
          {triggers.map((trig, i) => (
            <div className="trigger-row" key={i}>
              <input
                ref={i === 0 ? firstTrigger : undefined}
                className="field mono"
                aria-label={t("Trigger {number}", { number: i + 1 })}
                value={trig}
                readOnly={!triggersEditable}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setTrigger(i, e.target.value)}
              />
              {triggersEditable && (
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label={t("Remove trigger {number}", { number: i + 1 })}
                  title={t("Remove trigger")}
                  disabled={triggers.length === 1}
                  onClick={() => setTriggers((ts) => ts.filter((_, j) => j !== i))}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          {triggersEditable ? (
            <div>
              <button type="button" className="btn btn-quiet" onClick={() => setTriggers((ts) => [...ts, ""])}>
                <Plus size={16} aria-hidden="true" />
                {t("Add another trigger")}
              </button>
            </div>
          ) : (
            <p className="editor-note">
              <Info size={16} aria-hidden="true" />
              {t("Regex triggers can't be edited here yet.")}
            </p>
          )}
        </div>

        <div className="editor-group">
          <label htmlFor={`${uid}-label`}>
            {t("Name")} <span className="editor-optional">{t("(optional)")}</span>
          </label>
          <input
            id={`${uid}-label`}
            className="field"
            value={label}
            autoComplete="off"
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        </div>

        {!phrase && newWorksIn && (
          <div className="editor-group" role="group" aria-labelledby={`${uid}-worksin`}>
            <span className="editor-legend" id={`${uid}-worksin`}>
              {t("Works in")}
            </span>
            {newWorksIn(newPlace, setNewPlace)}
          </div>
        )}

        {folderNames && (
          <div className="editor-group">
            <label htmlFor={`${uid}-folder`}>{t("Folder")}</label>
            <select
              id={`${uid}-folder`}
              className="field editor-dest"
              value={opts.folder ?? fileDefaultFolder ?? ""}
              onChange={(e) => patchOptions({ folder: e.target.value })}
            >
              <option value="">{t("No folder")}</option>
              {[...new Set([...(folderNames ?? []), opts.folder ?? fileDefaultFolder ?? ""])]
                .filter(Boolean)
                .map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
            </select>
          </div>
        )}

        {phrase && worksIn && (
          <div className="editor-group" role="group" aria-labelledby={`${uid}-worksin`}>
            <span className="editor-legend" id={`${uid}-worksin`}>
              {t("Works in")}
            </span>
            {worksIn(dirty)}
          </div>
        )}

        <div className="editor-group">
          <div className="rt-labelrow">
            <label htmlFor={`${uid}-body`} id={`${uid}-body-label`}>
              {t("Text")}
            </label>
            {bodyEditable && (
              <BodyModeSwitch
                mode={mode}
                body={body}
                onSwitch={(m, b) => {
                  setMode(m);
                  setBody(b);
                  setSwitches((n) => n + 1);
                }}
              />
            )}
          </div>
          {vars.menu /* xpando:vars (inserts into whichever editor is showing) */}
          {start && start.notes.length > 0 && (
            <div role="status">
              {start.notes.map((line) => (
                <p key={line} className="rt-hint">
                  <Info size={16} aria-hidden="true" />
                  {line}
                </p>
              ))}
            </div>
          )}
          {mode === "rich" ? (
            <RichBodyEditor
              // A new editor after each switch, so it starts from the converted body.
              key={switches}
              html={body}
              onChange={setBody}
              labelledBy={`${uid}-body-label`}
              handleRef={richRef}
            />
          ) : bodyEditable ? (
            <textarea
              id={`${uid}-body`}
              className="field mono"
              rows={8}
              value={body}
              spellCheck={false}
              onChange={(e) => setBody(e.target.value)}
            />
          ) : (
            <>
              <pre className="content-text" id={`${uid}-body`}>
                {phrase?.content}
              </pre>
              {bodyNote && (
                <p className="editor-note">
                  <Info size={16} aria-hidden="true" />
                  {bodyNote}
                </p>
              )}
            </>
          )}
        </div>

        {vars.section /* xpando:vars */}

        <div className="editor-group">{flagRow(getFlags()[0])}</div>

        <details
          className="editor-more"
          open={moreOpen}
          onToggle={(e) => setMoreOpen(e.currentTarget.open)}
        >
          <summary>
            <ChevronRight size={16} aria-hidden="true" className="editor-more-chev" />
            {t("More options")}
            {moreSummary && <span className="editor-more-sum">{moreSummary}</span>}
          </summary>
          <div className="editor-more-body">
            <div className="editor-group" role="group" aria-labelledby={`${uid}-match`}>
              <span className="editor-legend" id={`${uid}-match`}>
                {t("Matching")}
              </span>
              {getFlags()
                .slice(1)
                .filter((f) => advanced || !f.advanced)
                .map(flagRow)}
          {advanced && (
            <div className="opt-select opt-indent">
              <label htmlFor={`${uid}-upper`}>
                {t("Capitals style")} <KeyName name="uppercase_style" />
              </label>
              <select
                id={`${uid}-upper`}
                className="field"
                value={opts.uppercase_style ?? ""}
                disabled={opts.propagate_case !== true}
                aria-describedby={`${uid}-upper-help`}
                onChange={(e) => patchOptions({ uppercase_style: e.target.value || null })}
              >
                {opts.uppercase_style && !uppercaseStyles().some(([v]) => v === opts.uppercase_style) && (
                  <option value={opts.uppercase_style}>{opts.uppercase_style} {t("(not recognised)")}</option>
                )}
                {uppercaseStyles().map(([v, text]) => (
                  <option key={v} value={v}>
                    {text}
                  </option>
                ))}
              </select>
              <p className="opt-help" id={`${uid}-upper-help`}>
                {t("How the text is capitalised when you type the trigger in capitals. Needs “Match the capitalization I type”.")}
              </p>
            </div>
          )}
            </div>

            <div className="editor-group">
              <label htmlFor={`${uid}-desc`}>{t("Description")}</label>
              <textarea
                id={`${uid}-desc`}
                className="field"
                rows={2}
                value={description}
                aria-describedby={`${uid}-desc-help`}
                onChange={(e) => setDescription(e.target.value)}
              />
              <p className="editor-note" id={`${uid}-desc-help`}>
                {t("Notes for yourself.")}
                {advanced && " " + t("Saved as a # comment above the phrase in the file.")}
              </p>
            </div>

            <div className="editor-group" role="group" aria-labelledby={`${uid}-terms`}>
              <span className="editor-legend" id={`${uid}-terms`}>
                {t("Search terms")}
              </span>
              <p className="editor-note">
                {t("Extra words that find this phrase when you search. They don't change expansion.")}
              </p>
              {opts.search_terms.length > 0 && (
                <ul className="term-list">
                  {opts.search_terms.map((term) => (
                    <li key={term}>
                      <span className="chip grow">{term}</span>
                      <button
                        type="button"
                        className="btn btn-icon"
                        aria-label={t("Remove search term {term}", { term })}
                        title={t("Remove search term")}
                        onClick={() => patchOptions({ search_terms: opts.search_terms.filter((x) => x !== term) })}
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="term-row">
                <input
                  className="field"
                  aria-label={t("New search term")}
                  value={termDraft}
                  autoComplete="off"
                  onChange={(e) => setTermDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTerm();
                    }
                  }}
                />
                <button type="button" className="btn" onClick={addTerm} disabled={termDraft.trim() === ""}>
                  <Plus size={16} aria-hidden="true" />
                  {t("Add")}
                </button>
              </div>
            </div>

            {!advanced && hiddenOptions.length > 0 && (
              <p className="editor-note">
                <Info size={16} aria-hidden="true" />
                {hiddenOptions.length === 1
                  ? t("This phrase also uses {list}. Turn on Advanced to change it.", { list: listWords(hiddenOptions) })
                  : t("This phrase also uses {list}. Turn on Advanced to change them.", { list: listWords(hiddenOptions) })}
              </p>
            )}

            {advanced && (
              <div className="editor-group editor-adv" role="group" aria-labelledby={`${uid}-adv`}>
                <span className="editor-legend" id={`${uid}-adv`}>
                  {t("Insertion")}
                </span>
                <div className="opt-select">
                  <label htmlFor={`${uid}-mode`}>
                    {t("How the text is inserted")} <KeyName name="force_mode" />
                  </label>
                  <select
                    id={`${uid}-mode`}
                    className="field"
                    value={opts.force_mode ?? ""}
                    aria-describedby={`${uid}-mode-help`}
                    onChange={(e) => patchOptions({ force_mode: e.target.value || null })}
                  >
                    {opts.force_mode && !forceModes().some(([v]) => v === opts.force_mode) && (
                      <option value={opts.force_mode}>{opts.force_mode} {t("(not recognised)")}</option>
                    )}
                    {forceModes().map(([v, text]) => (
                      <option key={v} value={v}>
                        {text}
                      </option>
                    ))}
                  </select>
                  <p className="opt-help" id={`${uid}-mode-help`}>
                    {t("Automatic is best. Choose paste if typing drops characters, or typing if an app blocks paste.")}
                  </p>
                </div>
              </div>
            )}
          </div>
        </details>
      </div>

      {problems.length > 1 && (
        <ul className="editor-problems" aria-live="polite">
          {problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="editor-warnings" aria-live="polite">
          {warnings.map((w, i) => (
            <li key={i}>
              <AlertTriangle size={16} aria-hidden="true" />
              {w}
            </li>
          ))}
        </ul>
      )}
      {error && saveFrom === "bottom" && <ErrorMessage message={error} onReload={() => void reload()} />}

      <div className="editor-topbar" role="toolbar" aria-label={t("Save or cancel this phrase")}>
        <div className="editor-buttons">
          <button
            type="submit"
            className="btn btn-primary"
            data-where="top"
            disabled={saveDisabled}
            aria-describedby={problems.length > 0 ? `${uid}-topbar-note` : undefined}
            title={t("Save (Ctrl+S)")}
          >
            <Save size={16} aria-hidden="true" />
            {saving ? t("Saving…") : t("Save")}
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={saving} title={t("Cancel (Esc)")}>
            {t("Cancel")}
          </button>
          {dirty && (
            <span className="editor-unsaved">
              <span className="editor-unsaved-dot" aria-hidden="true" />
              {t("Unsaved changes")}
            </span>
          )}
        </div>
        {problems.length > 0 && (
          <p className="editor-topbar-note" id={`${uid}-topbar-note`}>
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {t("Can't save yet: {problem}", { problem: problems[0] })}
              {problems.length > 1 ? " " + t("(and {count} more below)", { count: problems.length - 1 }) : ""}
            </span>
          </p>
        )}
        {error && saveFrom === "top" && <ErrorMessage message={error} onReload={() => void reload()} />}
      </div>
    </form>
  );
}

interface ActionsProps {
  folder: EditorFolder;
  phrase: EditorPhrase;
  onEdit: () => void;
  /** Called with the reloaded folder after the phrase was deleted. */
  onDeleted: (folder: EditorFolder) => void;
  onReload: () => Promise<unknown>;
}

/** Edit and Delete buttons for the selected phrase, and the delete confirmation. */
export function PhraseActions({ folder, phrase, onEdit, onDeleted, onReload }: ActionsProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="detail-actions">
      <button type="button" className="btn btn-primary" onClick={onEdit}>
        <Pencil size={16} aria-hidden="true" />
        {t("Edit")}
      </button>
      <button type="button" className="btn" onClick={() => setConfirming(true)}>
        <Trash2 size={16} aria-hidden="true" />
        {t("Delete")}
      </button>
      {confirming && (
        <ConfirmDelete
          folder={folder}
          phrase={phrase}
          onClose={() => setConfirming(false)}
          onDeleted={onDeleted}
          onReload={onReload}
        />
      )}
    </div>
  );
}

function ConfirmDelete({
  folder,
  phrase,
  onClose,
  onDeleted,
  onReload,
}: {
  folder: EditorFolder;
  phrase: EditorPhrase;
  onClose: () => void;
  onDeleted: (folder: EditorFolder) => void;
  onReload: () => Promise<unknown>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const [advanced] = useAdvanced();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const saved = await invoke<EditorFolder>("delete_phrase", {
        file: folder.file,
        index: phrase.index,
        expectedHash: folder.hash,
      });
      onDeleted(saved);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <dialog ref={ref} className="confirm" aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId} className="confirm-title">
        {t("Delete “{name}”?", { name: phraseName(phrase) })}
      </h2>
      <p>
        {t("This removes the phrase")}{" "}
        {phrase.triggers.map((trig) => (
          <span className="chip" key={trig}>
            {trig}
          </span>
        ))}{" "}
        {t("from “{folder}”. A backup copy of the file is kept.", { folder: folder.name })}
      </p>
      {advanced && (
        <ul className="confirm-list">
          <li>{t("File: {file}", { file: folder.file })}</li>
          {phrase.line !== null && <li>{t("The entry starting at line {line}.", { line: phrase.line })}</li>}
          {phrase.comment && (
            <li>
              {t("The comment above it:")} <q className="confirm-comment">{phrase.comment}</q>
            </li>
          )}
          <li>{t("Nothing else in the file changes. The one-time backup is {file}.bak.", { file: folder.file })}</li>
        </ul>
      )}
      {error && <ErrorMessage message={error} onReload={() => void onReload().then(onClose)} />}
      <div className="editor-buttons">
        <button type="button" className="btn btn-danger" onClick={remove} disabled={busy}>
          <Trash2 size={16} aria-hidden="true" />
          {busy ? t("Deleting…") : t("Delete phrase")}
        </button>
        <button type="button" className="btn" autoFocus onClick={() => ref.current?.close()} disabled={busy}>
          {t("Cancel")}
        </button>
      </div>
    </dialog>
  );
}
