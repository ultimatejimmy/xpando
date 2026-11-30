import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppWindow, FolderPlus, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { AppPicker } from "./AppPicker";
import { t } from "./translations/useTranslation";

/** Mirrors `xpando_core::folders`. */
export type ScopeKind = "all" | "only" | "except" | "nowhere";

export interface AppScope {
  config: string;
  name: string;
  label: string | null;
  exe_names: string[];
  exec_pattern: string | null;
  exec_simple: boolean;
  title_pattern: string | null;
  title_text: string | null;
  class_pattern: string | null;
  os: string | null;
}

export interface FolderInfo {
  file: string;
  name: string;
  scope: { kind: ScopeKind; apps: AppScope[] };
  locked: string | null;
  scope_locked: string | null;
  configs: string[];
  imported_by: string[];
}

export interface Change {
  file: string;
  action: "create" | "edit" | "rename" | "delete";
  detail: string;
  backup: string | null;
}

interface Outcome {
  changes: Change[];
  file: string | null;
}

type TitleChange = { kind: "keep" } | { kind: "clear" } | { kind: "contains"; text: string };
type ScopeSpec = { kind: "all" } | { kind: "apps"; exes: string[] | null; title: TitleChange };

/** The part of a folder the UI already has: its file, name, hash and phrase count. */
export interface FolderRef {
  name: string;
  file: string;
  hash: string;
  phrases: number;
}

export const CONFLICT_PREFIX = "file-changed:";

export function errorText(e: unknown): string {
  const s = String(e);
  return s.startsWith(CONFLICT_PREFIX) ? s.slice(CONFLICT_PREFIX.length).trim() : s;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function appName(a: AppScope): string {
  return a.label || capitalize(a.name);
}

function joinNames(apps: AppScope[]): string {
  const names = apps.map(appName);
  return names.length <= 2 ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

/** Short plain-language scope: "All apps", "Word only", "All apps except Word", "Not used". */
export function scopeLabel(info: FolderInfo | undefined): string {
  if (!info) return "";
  const { kind, apps } = info.scope;
  if (kind === "all") return t("All apps");
  if (kind === "only") return t("{apps} only", { apps: joinNames(apps) });
  if (kind === "except") return t("All apps except {apps}", { apps: joinNames(apps) });
  return t("Not used");
}

/** Loads scope information for every folder again whenever `version` changes. */
export function useFolderInfo(version: unknown): Record<string, FolderInfo> {
  const [infos, setInfos] = useState<Record<string, FolderInfo>>({});
  useEffect(() => {
    let live = true;
    invoke<FolderInfo[]>("list_folder_info")
      .then((list) => {
        if (live) setInfos(Object.fromEntries(list.map((i) => [i.file, i])));
      })
      .catch(() => {
        if (live) setInfos({});
      });
    return () => {
      live = false;
    };
  }, [version]);
  return infos;
}

/** The small scope text under a folder's name in the sidebar. */
export function ScopeLabel({ info, showAll = false }: { info: FolderInfo | undefined; showAll?: boolean }) {
  if (!info) return null;
  // "All apps" is the usual case and says nothing new: only Advanced mode spells it out.
  if (info.scope.kind === "all" && !showAll) return null;
  const warn = info.scope.kind === "nowhere";
  return (
    <span
      className={warn ? "fm-scope fm-scope-warn" : "fm-scope"}
      title={warn ? t("No config file loads this folder, so its phrases never expand.") : undefined}
    >
      {scopeLabel(info)}
    </span>
  );
}

// ---------------------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------------------

export function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return { ref, close: () => ref.current?.close(), onClose };
}

/** Runs `check` shortly after `deps` change; `null` result means "no preview available". */
function usePreview(check: () => Promise<Change[]> | null, deps: unknown[]) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const run = check();
    if (!run) {
      setChanges(null);
      setError(null);
      return;
    }
    const timer = setTimeout(() => {
      run
        .then((c) => {
          if (live) {
            setChanges(c);
            setError(null);
          }
        })
        .catch((e) => {
          if (live) {
            setChanges(null);
            setError(errorText(e));
          }
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { changes, error };
}

export function ChangeList({ changes }: { changes: Change[] }) {
  return (
    <ul className="fm-changes">
      {changes.map((c, i) => (
        <li key={`${c.file}-${i}`}>
          <code>{c.file}</code> <span className="fm-action">{actionText(c.action)}</span>
          {c.backup && (
            <>
              {" "}
              {t("Backup:")} <code>{c.backup}</code>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function actionText(action: Change["action"]): string {
  switch (action) {
    case "create":
      return t("will be created.");
    case "edit":
      return t("will be edited.");
    case "rename":
      return t("will be renamed.");
    case "delete":
      return t("will be deleted.");
  }
}

export function Problem({ message, onReload }: { message: string; onReload?: () => void }) {
  return (
    <p className="fm-problem" role="alert">
      {message}
      {onReload && (
        <>
          {" "}
          <button type="button" className="btn" onClick={onReload}>
            {t("Reload")}
          </button>
        </>
      )}
    </p>
  );
}

export function Dialog({
  title,
  labelId,
  dialog,
  children,
}: {
  title: string;
  labelId: string;
  dialog: ReturnType<typeof useDialog>;
  children: ReactNode;
}) {
  return (
    <dialog ref={dialog.ref} className="fm-dialog" aria-labelledby={labelId} onClose={dialog.onClose}>
      <h2 id={labelId} className="fm-title">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

// ---------------------------------------------------------------------------------------
// New folder
// ---------------------------------------------------------------------------------------

export function NewFolderButton({ onDone }: { onDone: (file: string | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn fm-new" onClick={() => setOpen(true)}>
        <FolderPlus size={16} aria-hidden="true" />
        {t("New folder")}
      </button>
      {open && <NewFolderDialog onClose={() => setOpen(false)} onDone={onDone} />}
    </>
  );
}

function NewFolderDialog({ onClose, onDone }: { onClose: () => void; onDone: (file: string | null) => void }) {
  const dialog = useDialog(onClose);
  const titleId = useId();
  const fieldId = useId();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await invoke<Outcome>("create_folder", { name });
      onDone(out.file);
      dialog.close();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title={t("New folder")} labelId={titleId} dialog={dialog}>
      <form onSubmit={submit} className="fm-form">
        <label htmlFor={fieldId}>{t("Folder name")}</label>
        <input
          id={fieldId}
          className="field"
          value={name}
          autoFocus
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
          aria-describedby={`${fieldId}-help`}
        />
        <p id={`${fieldId}-help`} className="fm-help">
          {t("Letters, digits, spaces, “,”, “-” and “_”. It applies to all apps until you limit it under Folder options.")}
        </p>
        {error && <Problem message={error} />}
        <div className="fm-buttons">
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
            <Plus size={16} aria-hidden="true" />
            {t("Create folder")}
          </button>
          <button type="button" className="btn" onClick={dialog.close} disabled={busy}>
            {t("Cancel")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------
// Folder toolbar: scope, Rename, Delete, Apps…
// ---------------------------------------------------------------------------------------

type Which = "rename" | "delete" | "apps" | null;

export function FolderToolbar({
  folder,
  info,
  advanced,
  onDone,
}: {
  folder: FolderRef;
  info: FolderInfo | undefined;
  advanced: boolean;
  onDone: (file: string | null) => void;
}) {
  const [which, setWhich] = useState<Which>(null);
  const close = () => setWhich(null);
  const lockNote = info?.locked ?? null;
  const scopeNote = info?.scope_locked ?? null;
  return (
    <div className="fm-bar">
      <FolderMenu
        label={t("Folder “{name}”", { name: folder.name })}
        items={[
          { id: "apps", text: t("Apps…"), icon: <AppWindow size={16} aria-hidden="true" />, disabled: !info || !!scopeNote },
          { id: "rename", text: t("Rename"), icon: <Pencil size={16} aria-hidden="true" />, disabled: !info || !!lockNote },
          { id: "delete", text: t("Delete"), icon: <Trash2 size={16} aria-hidden="true" />, disabled: !info || !!lockNote },
        ]}
        onPick={(id) => setWhich(id)}
      />
      {which === "rename" && <RenameDialog folder={folder} onClose={close} onDone={onDone} advanced={advanced} />}
      {which === "delete" && <DeleteDialog folder={folder} onClose={close} onDone={onDone} advanced={advanced} />}
      {which === "apps" && info && (
        <AppsDialog folder={folder} info={info} advanced={advanced} onClose={close} onDone={onDone} />
      )}
    </div>
  );
}

/** The lines under the folder's title: what it applies to (Advanced) and why it is locked, if it is. */
export function FolderExtras({ info, advanced }: { info: FolderInfo | undefined; advanced: boolean }) {
  const lockNote = info?.locked ?? null;
  const scopeNote = info?.scope_locked ?? null;
  if (!advanced && !lockNote && !scopeNote) return null;
  return (
    <div className="fm-extras">
      {advanced && (
        <p className="fm-bar-scope">
          <AppWindow size={16} aria-hidden="true" />
          <span>
            {t("Applies to:")} <strong>{info ? scopeLabel(info) : "…"}</strong>
          </span>
        </p>
      )}
      {(lockNote || scopeNote) && (
        <p className="fm-note">
          {lockNote
            ? t("This folder cannot be renamed or deleted here. {note}", { note: lockNote })
            : t("Its apps cannot be changed here. {note}", { note: scopeNote ?? "" })}
        </p>
      )}
    </div>
  );
}

/** One compact "Folder options" menu instead of three buttons in a row. */
function FolderMenu({
  label,
  items,
  onPick,
}: {
  label: string;
  items: { id: Exclude<Which, null>; text: string; icon: ReactNode; disabled: boolean }[];
  onPick: (id: Exclude<Which, null>) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const uid = useId();

  useEffect(() => {
    if (open) wrap.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [open]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    const els = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const at = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      els[(at + 1) % els.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      els[(at - 1 + els.length) % els.length]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div
      className="fm-menu"
      ref={wrap}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (!wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={button}
        className="btn btn-icon"
        aria-label={t("Folder options")}
        title={t("Folder options")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={`${uid}-menu`}
        onClick={() => setOpen((o) => !o)}
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="fm-menu-list" role="menu" id={`${uid}-menu`} aria-label={label}>
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              role="menuitem"
              className="fm-menu-item"
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                onPick(it.id);
              }}
            >
              {it.icon}
              {it.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- Rename ----------------------------------------------------------------------------

function RenameDialog({
  folder,
  advanced,
  onClose,
  onDone,
}: {
  folder: FolderRef;
  advanced: boolean;
  onClose: () => void;
  onDone: (file: string | null) => void;
}) {
  const dialog = useDialog(onClose);
  const titleId = useId();
  const fieldId = useId();
  const [name, setName] = useState(folder.name);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(false);
  const [busy, setBusy] = useState(false);
  const unchanged = name.trim() === folder.name;
  const preview = usePreview(
    () => (unchanged || !name.trim() ? null : invoke<Change[]>("preview_rename_folder", { file: folder.file, newName: name })),
    [name],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await invoke<Outcome>("rename_folder", {
        file: folder.file,
        newName: name,
        expectedHash: folder.hash,
      });
      onDone(out.file);
      dialog.close();
    } catch (err) {
      const text = String(err);
      setReload(text.startsWith(CONFLICT_PREFIX));
      setError(errorText(err));
      setBusy(false);
    }
  }

  const problem = error ?? preview.error;
  return (
    <Dialog title={t("Rename “{name}”", { name: folder.name })} labelId={titleId} dialog={dialog}>
      <form onSubmit={submit} className="fm-form">
        <label htmlFor={fieldId}>{t("New name")}</label>
        <input
          id={fieldId}
          className="field"
          value={name}
          autoFocus
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
        <p className="fm-help">
          {t("Phrases and the apps this folder applies to stay as they are.")}
        </p>
        {advanced && preview.changes && (
          <>
            <p className="fm-help">{t("Files that will change:")}</p>
            <ChangeList changes={preview.changes} />
          </>
        )}
        {problem && (
          <Problem
            message={problem}
            onReload={
              reload
                ? () => {
                    onDone(folder.file);
                    dialog.close();
                  }
                : undefined
            }
          />
        )}
        <div className="fm-buttons">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || unchanged || !name.trim() || !!preview.error}
          >
            {t("Rename")}
          </button>
          <button type="button" className="btn" onClick={dialog.close} disabled={busy}>
            {t("Cancel")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// ---- Delete ----------------------------------------------------------------------------

function DeleteDialog({
  folder,
  advanced,
  onClose,
  onDone,
}: {
  folder: FolderRef;
  advanced: boolean;
  onClose: () => void;
  onDone: (file: string | null) => void;
}) {
  const dialog = useDialog(onClose);
  const titleId = useId();
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(false);
  const [busy, setBusy] = useState(false);
  const preview = usePreview(() => invoke<Change[]>("preview_delete_folder", { file: folder.file }), []);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await invoke<Outcome>("delete_folder", { file: folder.file, confirm: true, expectedHash: folder.hash });
      onDone(null);
      dialog.close();
    } catch (err) {
      setReload(String(err).startsWith(CONFLICT_PREFIX));
      setError(errorText(err));
      setBusy(false);
    }
  }

  const problem = error ?? preview.error;
  return (
    <Dialog title={t("Delete folder “{name}”?", { name: folder.name })} labelId={titleId} dialog={dialog}>
      <p>
        {folder.phrases === 1
          ? t("This removes the folder and its 1 phrase from espanso. A backup copy is kept, so it can be restored.")
          : t("This removes the folder and its {count} phrases from espanso. A backup copy is kept, so it can be restored.", {
              count: folder.phrases,
            })}
      </p>
      {advanced && (
        <>
          <p className="fm-help">{t("These files will change:")}</p>
          {preview.changes ? <ChangeList changes={preview.changes} /> : !problem && <p className="fm-help">{t("Checking…")}</p>}
          <p className="fm-help">
            {t(
              "Every file that is deleted is first copied to the backup named above, so the folder can be restored by copying the backup back. Nothing else in your espanso configuration changes.",
            )}
          </p>
        </>
      )}
      {!advanced && !preview.changes && !problem && <p className="fm-help">{t("Checking…")}</p>}
      {problem && (
        <Problem
          message={problem}
          onReload={
            reload
              ? () => {
                  onDone(folder.file);
                  dialog.close();
                }
              : undefined
          }
        />
      )}
      <div className="fm-buttons">
        <button type="button" className="btn btn-danger" onClick={remove} disabled={busy || !preview.changes}>
          <Trash2 size={16} aria-hidden="true" />
          {busy ? t("Deleting…") : t("Delete folder")}
        </button>
        <button type="button" className="btn" autoFocus onClick={dialog.close} disabled={busy}>
          {t("Cancel")}
        </button>
      </div>
    </Dialog>
  );
}

// ---- Apps ------------------------------------------------------------------------------

function AppsDialog({
  folder,
  info,
  advanced,
  onClose,
  onDone,
}: {
  folder: FolderRef;
  info: FolderInfo;
  advanced: boolean;
  onClose: () => void;
  onDone: (file: string | null) => void;
}) {
  const dialog = useDialog(onClose);
  const titleId = useId();
  const listId = useId();
  const apps = info.scope.kind === "only" ? info.scope.apps : [];
  const customExec = apps.some((a) => a.exec_pattern && !a.exec_simple);
  const customTitle = apps.some((a) => a.title_pattern && !a.title_text);
  const [mode, setMode] = useState<"all" | "only">(info.scope.kind === "only" ? "only" : "all");
  const [exes, setExes] = useState<string[]>(() => [...new Set(apps.flatMap((a) => a.exe_names))]);
  const [title, setTitle] = useState(apps.find((a) => a.title_text)?.title_text ?? "");
  const [dropCustomExec, setDropCustomExec] = useState(false);
  const [dropCustomTitle, setDropCustomTitle] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(false);
  const [busy, setBusy] = useState(false);

  const spec: ScopeSpec =
    mode === "all"
      ? { kind: "all" }
      : {
          kind: "apps",
          exes: exes.length === 0 && customExec && !dropCustomExec ? null : exes,
          title: title.trim()
            ? { kind: "contains", text: title.trim() }
            : customTitle && !dropCustomTitle
              ? { kind: "keep" }
              : { kind: "clear" },
        };
  const alreadyAll = mode === "all" && info.scope.kind === "all";
  const preview = usePreview(
    () => (alreadyAll ? null : invoke<Change[]>("preview_folder_scope", { file: folder.file, spec })),
    [JSON.stringify(spec)],
  );

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const out = await invoke<Outcome>("set_folder_scope", { file: folder.file, spec, expectedHash: folder.hash });
      onDone(out.file);
      dialog.close();
    } catch (err) {
      setReload(String(err).startsWith(CONFLICT_PREFIX));
      setError(errorText(err));
      setBusy(false);
    }
  }

  const problem = error ?? preview.error;
  return (
    <Dialog title={t("Apps for “{name}”", { name: folder.name })} labelId={titleId} dialog={dialog}>
      <p className="fm-help">
        {t(
          "Choose where the phrases in this folder expand. In an app-specific folder they work only while one of its apps is in front.",
        )}
      </p>
      <fieldset className="fm-radios">
        <legend className="fm-legend">{t("Where should this folder work?")}</legend>
        <label className="fm-radio">
          <input type="radio" name={`${listId}-mode`} checked={mode === "all"} onChange={() => setMode("all")} />
          {t("All apps")}
        </label>
        <label className="fm-radio">
          <input type="radio" name={`${listId}-mode`} checked={mode === "only"} onChange={() => setMode("only")} />
          {t("Only these apps")}
        </label>
      </fieldset>

      {mode === "only" && (
        <div className="fm-apps">
          <AppPicker value={exes} advanced={advanced} onChange={(next) => setExes(next)} />
          {customExec && (
            <label className="fm-check">
              <input type="checkbox" checked={dropCustomExec} onChange={(e) => setDropCustomExec(e.target.checked)} />
              {t("Replace the program filter written by hand")}
              {advanced && (
                <>
                  {" "}
                  (<code>{apps.find((a) => a.exec_pattern && !a.exec_simple)?.exec_pattern}</code>)
                </>
              )}
            </label>
          )}

          <label htmlFor={`${listId}-title`}>{t("Window title contains (optional)")}</label>
          <input
            id={`${listId}-title`}
            className="field"
            value={title}
            autoComplete="off"
            placeholder={t("for example: Inbox")}
            onChange={(e) => setTitle(e.target.value)}
            aria-describedby={`${listId}-title-help`}
          />
          <p id={`${listId}-title-help`} className="fm-help">
            {t(
              "Only windows whose title has this text, such as one website. Capitals do not matter. With programs chosen, both must match.",
            )}
          </p>
          {customTitle && (
            <label className="fm-check">
              <input type="checkbox" checked={dropCustomTitle} onChange={(e) => setDropCustomTitle(e.target.checked)} />
              {t("Remove the window-title filter written by hand")}
              {advanced && (
                <>
                  {" "}
                  (<code>{apps.find((a) => a.title_pattern && !a.title_text)?.title_pattern}</code>)
                </>
              )}
            </label>
          )}
          {advanced && apps.length > 0 && (
            <p className="fm-help">
              {apps.length > 1 ? t("Config files:") : t("Config file:")}{" "}
              {apps.map((a, i) => (
                <span key={a.config}>
                  {i > 0 && ", "}
                  <code>config/{a.config}</code>
                </span>
              ))}
            </p>
          )}
        </div>
      )}

      {alreadyAll && <p className="fm-help">{t("This folder already applies to all apps.")}</p>}
      {advanced && preview.changes && preview.changes.length > 0 && (
        <>
          <p className="fm-help">{t("Files that will change:")}</p>
          <ChangeList changes={preview.changes} />
        </>
      )}
      {!advanced && preview.changes && preview.changes.length > 0 && (
        <p className="fm-help">{t("xpando will update the configuration that decides which apps use this folder.")}</p>
      )}
      {problem && (
        <Problem
          message={problem}
          onReload={
            reload
              ? () => {
                  onDone(folder.file);
                  dialog.close();
                }
              : undefined
          }
        />
      )}
      <div className="fm-buttons">
        <button
          type="button"
          className="btn btn-primary"
          onClick={save}
          disabled={busy || alreadyAll || !!preview.error || !preview.changes || preview.changes.length === 0}
        >
          {t("Save")}
        </button>
        <button type="button" className="btn" onClick={dialog.close} disabled={busy}>
          {t("Cancel")}
        </button>
      </div>
    </Dialog>
  );
}
