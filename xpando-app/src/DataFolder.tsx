import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, FolderInput, FolderOpen, RefreshCw, Settings as SettingsIcon, X } from "lucide-react";
import { UpdatesSection, type UpdatesApi } from "./Updates";
import { ExpansionSection } from "./EnginePanels";
import { SettingsGroup, SettingsRow } from "./SettingsParts";
import { t, useTranslation } from "./translations/useTranslation";
import "./data.css";

/** A pasted path: surrounding spaces and quotes ("Copy as path" adds quotes) are removed. */
export function cleanPath(raw: string): string {
  return raw.trim().replace(/^["'“‘]+|["'”’]+$/g, "").trim();
}

// ---------------------------------------------------------------------------------------
// Types (the backend's JSON)
// ---------------------------------------------------------------------------------------

export interface ConflictedCopy {
  file: string;
  original: string | null;
  original_exists: boolean;
}

export interface DataInfo {
  path: string;
  is_default: boolean;
  default_path: string | null;
  status: { kind: "ok" | "missing" | "not_a_directory" | "unreadable"; detail?: string };
  problem: string | null;
  conflicts: ConflictedCopy[];
}

interface Problem {
  file: string;
  reason: string;
}

interface CopyReport {
  copied: string[];
  already_there: string[];
  skipped: Problem[];
  failed: Problem[];
}

interface ImportPreview {
  source: string;
  files: { file: string; size: number; exists_in_destination: boolean }[];
  skipped: Problem[];
  unreadable: Problem[];
}

interface PathCheck {
  path: string;
  ok: boolean;
  problem: string | null;
  will_create: boolean;
  has_data: boolean;
}

interface ChangeResult {
  path: string;
  switched: boolean;
  report: CopyReport | null;
}

// ---------------------------------------------------------------------------------------
// Data folder state
// ---------------------------------------------------------------------------------------

/** Where the data is and how it is doing; `refresh` asks again (also whenever the window regains focus). */
export function useDataInfo(): { info: DataInfo | null; error: string | null; refresh: () => Promise<DataInfo | null> } {
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(
    () =>
      invoke<DataInfo>("data_info")
        .then((i) => {
          setInfo(i);
          setError(null);
          return i;
        })
        .catch((e) => {
          setError(String(e));
          return null;
        }),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { info, error, refresh };
}

function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return { ref, onClose };
}

function Dialog({
  title,
  dialog,
  children,
}: {
  title: string;
  dialog: ReturnType<typeof useDialog>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <dialog ref={dialog.ref} className="fm-dialog df-dialog" aria-labelledby={id} onClose={dialog.onClose}>
      <h2 id={id} className="fm-title">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

function fileLabel(file: string): string {
  return file.replace(/^match\//, "").replace(/^config\//, "Paramètres de l’application : ");
}

function Summary({ report }: { report: CopyReport }) {
  return (
    <>
      <p>
        {report.copied.length} {report.copied.length === 1 ? "fichier copié" : "fichiers copiés"}.
        {report.already_there.length > 0 && ` ${report.already_there.length} déjà présents et conservés.`}
      </p>
      {report.skipped.length > 0 && (
        <details className="df-details">
          <summary>{report.skipped.length} non copiés</summary>
          <ul>
            {report.skipped.map((s) => (
              <li key={s.file}>
                <code>{s.file}</code>: {s.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.failed.length > 0 && (
        <div className="fm-problem" role="alert">
          {report.failed.length} n’ont pas pu être copiés :
          <ul>
            {report.failed.map((s) => (
              <li key={s.file}>
                <code>{s.file}</code>: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Banners: unreachable folder and sync conflict copies
// ---------------------------------------------------------------------------------------

export function DataBanners({
  info,
  error,
  onRetry,
  onOpenSettings,
}: {
  info: DataInfo | null;
  error: string | null;
  onRetry: () => void;
  onOpenSettings: () => void;
}) {
  const [hidden, setHidden] = useState<string>("");
  const problem = info?.problem ?? error;
  const conflicts = info?.conflicts ?? [];
  const conflictKey = conflicts.map((c) => c.file).join("|");
  return (
    <>
      {problem && (
        <div className="df-banner df-banner-warn" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div className="df-banner-body">
            <strong>{t("data.unreachable")}</strong>
            <p>{problem}</p>
          </div>
          <div className="df-banner-actions">
            <button type="button" className="btn" onClick={onRetry}>
              <RefreshCw size={16} aria-hidden="true" />
              {t("data.try_again")}
            </button>
            <button type="button" className="btn" onClick={onOpenSettings}>
              <SettingsIcon size={16} aria-hidden="true" />
              {t("settings")}
            </button>
          </div>
        </div>
      )}
      {!problem && conflicts.length > 0 && hidden !== conflictKey && (
        <div className="df-banner" role="status">
          <AlertTriangle size={18} aria-hidden="true" />
          <div className="df-banner-body">
            <strong>
              {conflicts.length === 1 ? "1 fichier semble être" : `${conflicts.length} fichiers semblent être`} une copie créée par votre service de synchronisation.
            </strong>
            <p>
              xpando les charge comme n’importe quel autre fichier : une phrase peut donc se développer deux fois ou
              une ancienne version peut l’emporter. Ouvrez le dossier de données, conservez la version souhaitée et
              supprimez l’autre.
            </p>
            <ul>
              {conflicts.map((c) => (
                <li key={c.file}>
                  <code>{c.file}</code>
                  {c.original && (
                    <>
                      {" "}
                      (copie de <code>{c.original}</code>
                      {c.original_exists ? "" : ", introuvable"})
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <button type="button" className="btn btn-icon" aria-label="Masquer ce message" onClick={() => setHidden(conflictKey)}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Import from espanso
// ---------------------------------------------------------------------------------------

/** Asks for the import preview; `force` is the Settings button (ignores "already answered"). */
export function useImportOffer(ready: boolean) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  useEffect(() => {
    if (!ready) return;
    invoke<ImportPreview | null>("import_offer", { force: false })
      .then(setPreview)
      .catch(() => setPreview(null));
  }, [ready]);
  return { preview, close: () => setPreview(null), open: setPreview };
}

export function ImportDialog({
  preview,
  onClose,
  onImported,
}: {
  preview: ImportPreview;
  onClose: () => void;
  onImported: () => void;
}) {
  const dialog = useDialog(onClose);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CopyReport | null>(null);
  const toCopy = preview.files.filter((f) => !f.exists_in_destination).length;

  const run = () => {
    setBusy(true);
    setError(null);
    invoke<CopyReport>("import_espanso", { source: preview.source })
      .then((r) => {
        setReport(r);
        onImported();
      })
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };
  const never = () => {
    invoke("skip_import")
      .catch(() => undefined)
      .finally(() => dialog.ref.current?.close());
  };

  return (
    <Dialog title={report ? "Importation terminée" : "Importer vos phrases espanso dans xpando ?"} dialog={dialog}>
      {report ? (
        <>
          <Summary report={report} />
          <div className="fm-buttons">
            <button type="button" className="btn btn-primary" autoFocus onClick={() => dialog.ref.current?.close()}>
              Terminé
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            xpando a trouvé votre configuration espanso dans <code>{preview.source}</code>. Il peut copier vos phrases
            et les paramètres des applications dans son propre dossier. Vos fichiers espanso seront uniquement lus :
            ils ne seront ni modifiés, ni déplacés, ni supprimés.
          </p>
          <p className="fm-help">
            {toCopy} {toCopy === 1 ? "fichier sera copié" : "fichiers seront copiés"}.
            {preview.files.length > toCopy && ` ${preview.files.length - toCopy} existent déjà dans xpando et seront conservés.`}
          </p>
          <ul className="df-files" aria-label="Fichiers à copier">
            {preview.files.map((f) => (
              <li key={f.file}>
                <code>{fileLabel(f.file)}</code>
                {f.exists_in_destination && <span className="df-note"> déjà présent dans xpando, conservé</span>}
              </li>
            ))}
          </ul>
          {(preview.skipped.length > 0 || preview.unreadable.length > 0) && (
            <details className="df-details">
              <summary>{preview.skipped.length + preview.unreadable.length} ne seront pas copiés</summary>
              <ul>
                {[...preview.skipped, ...preview.unreadable].map((s) => (
                  <li key={s.file}>
                    <code>{s.file}</code>: {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {error && (
            <p className="fm-problem" role="alert">
              {error}
            </p>
          )}
          <div className="fm-buttons">
            <button type="button" className="btn btn-primary" autoFocus disabled={busy} onClick={run}>
              <FolderInput size={16} aria-hidden="true" />
              Importer
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => dialog.ref.current?.close()}>
              Plus tard
            </button>
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={never}>
              Ne plus demander
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------

export function SettingsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-icon" aria-label={t("settings")} title={t("settings")} onClick={onClick}>
      <SettingsIcon size={18} aria-hidden="true" />
    </button>
  );
}

type Step =
  | { kind: "view" }
  | { kind: "choose" }
  | { kind: "ask"; check: PathCheck }
  | { kind: "done"; result: ChangeResult };

export function SettingsDialog({
  info,
  onClose,
  onChanged,
  onOffer,
  updates,
}: {
  info: DataInfo | null;
  updates: UpdatesApi;
  onClose: () => void;
  /** The data folder changed (or an import ran): reload everything. */
  onChanged: () => void;
  onOffer: (preview: ImportPreview) => void;
}) {
  const { language, setLanguage } = useTranslation();
  const dialog = useDialog(onClose);
  const [step, setStep] = useState<Step>({ kind: "view" });
  const [text, setText] = useState("");
  const [check, setCheck] = useState<PathCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const inputId = useId();

  const validate = (path: string) => {
    if (!path.trim()) {
      setCheck(null);
      return;
    }
    invoke<PathCheck>("check_data_dir", { path })
      .then(setCheck)
      .catch((e) => setError(String(e)));
  };

  const browse = () => {
    setError(null);
    invoke<string | null>("pick_folder", { start: info?.path ?? null })
      .then((p) => {
        if (p) {
          const clean = cleanPath(p);
          setText(clean);
          validate(clean);
        }
      })
      .catch((e) =>
        setError(String(e) || "Impossible d’ouvrir la fenêtre de sélection. Saisissez le chemin du dossier à la place."),
      );
  };

  const apply = (path: string | null, copy: boolean) => {
    setBusy(true);
    setError(null);
    invoke<ChangeResult>("change_data_dir", { path, copy })
      .then((result) => {
        setStep({ kind: "done", result });
        if (result.switched) onChanged();
      })
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };

  const findEspanso = () => {
    setNote(null);
    setError(null);
    invoke<ImportPreview | null>("import_offer", { force: true })
      .then((p) => {
        if (p) {
          dialog.ref.current?.close();
          onOffer(p);
        } else {
          setNote("Aucune phrase espanso n’a été trouvée sur cet ordinateur.");
        }
      })
      .catch((e) => setError(String(e)));
  };

  const close = () => dialog.ref.current?.close();

  return (
    <Dialog title={t("settings")} dialog={dialog}>
      {step.kind === "view" && (
        <>
          <SettingsGroup title={t("settings.language")}>
            <SettingsRow title={t("settings.language_row")} help={t("settings.language_help")}>
              <select
                className="field"
                aria-label={t("settings.language_row")}
                value={language}
                onChange={(event) => setLanguage(event.target.value === "en" ? "en" : "fr")}
              >
                <option value="fr">Français</option>
                <option value="en">English</option>
              </select>
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title={t("settings.data_folder")}>
            <SettingsRow
              title={t("settings.phrases_saved_here")}
              help={
                <>
                  {info?.is_default ? t("settings.default_folder") : t("settings.custom_folder")}
                  {t("settings.cloud_folder_help")}
                </>
              }
              below={
                <>
                  <code className="st-path" title={info?.path}>
                    {info?.path ?? "..."}
                  </code>
                  {info?.problem && (
                    <p className="fm-problem" role="alert">
                      {info.problem}
                    </p>
                  )}
                </>
              }
            >
              {info && !info.is_default && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setError(null);
                    apply(null, false);
                  }}
                >
                  {t("settings.use_default_folder")}
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setStep({ kind: "choose" });
                  setText("");
                  setCheck(null);
                  setError(null);
                }}
              >
                {t("settings.change_folder")}
              </button>
            </SettingsRow>
            <SettingsRow
              title={t("settings.import_espanso")}
              help={t("settings.import_espanso_help")}
              below={note ? <p className="st-notice">{note}</p> : undefined}
            >
              <button type="button" className="btn" onClick={findEspanso}>
                <FolderInput size={16} aria-hidden="true" />
                {t("settings.find_phrases")}
              </button>
            </SettingsRow>
          </SettingsGroup>

          <ExpansionSection />

          <UpdatesSection u={updates} />
          {error && (
            <p className="fm-problem" role="alert">
              {error}
            </p>
          )}
          <div className="st-footer">
            <button type="button" className="btn btn-primary" autoFocus onClick={close}>
              {t("settings.close")}
            </button>
          </div>
        </>
      )}

      {step.kind === "choose" && (
        <>
          <p className="fm-help">Choisissez le dossier dans lequel xpando doit conserver vos phrases.</p>
          <div className="fm-form">
            <label htmlFor={inputId}>Dossier</label>
            <div className="df-row">
              <input
                id={inputId}
                className="field"
                type="text"
                value={text}
                autoFocus
                spellCheck={false}
                placeholder="Par exemple C:\Users\vous\OneDrive\xpando"
                onChange={(e) => {
                  setText(e.target.value);
                  setCheck(null);
                }}
                onBlur={() => {
                  const clean = cleanPath(text);
                  if (clean !== text) setText(clean);
                  validate(clean);
                }}
              />
              <button type="button" className="btn" onClick={browse}>
                <FolderOpen size={16} aria-hidden="true" /> Parcourir…
              </button>
            </div>
            {check && !check.ok && (
              <p className="fm-problem" role="alert">
                {check.problem}
              </p>
            )}
            {check?.ok && (
              <p className="fm-help">
                {check.will_create
                  ? "Ce dossier n’existe pas encore. xpando le créera."
                  : check.has_data
                    ? "Ce dossier contient déjà des phrases. xpando les utilisera sans rien écraser."
                    : "Ce dossier est prêt."}
              </p>
            )}
          </div>
          {error && (
            <p className="fm-problem" role="alert">
              {error}
            </p>
          )}
          <div className="fm-buttons">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !text.trim()}
              onClick={() =>
                invoke<PathCheck>("check_data_dir", { path: cleanPath(text) })
                  .then((c) => {
                    setCheck(c);
                    if (c.ok) setStep({ kind: "ask", check: c });
                  })
                  .catch((e) => setError(String(e)))
              }
            >
              Suivant
            </button>
            <button type="button" className="btn" onClick={() => setStep({ kind: "view" })}>
              Retour
            </button>
          </div>
        </>
      )}

      {step.kind === "ask" && (
        <>
          <p>
            Copier vos phrases existantes vers <code>{step.check.path}</code> ?
          </p>
          <p className="fm-help">
            La copie conserve tout. L’ancien dossier reste à son emplacement et aucun élément du nouveau dossier ne sera remplacé.
          </p>
          {error && (
            <p className="fm-problem" role="alert">
              {error}
            </p>
          )}
          <div className="fm-buttons">
            <button type="button" className="btn btn-primary" autoFocus disabled={busy} onClick={() => apply(step.check.path, true)}>
              Copier mes phrases
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => apply(step.check.path, false)}>
              {step.check.has_data ? "Utiliser ce dossier tel quel" : "Démarrer avec un dossier vide"}
            </button>
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setStep({ kind: "choose" })}>
              Retour
            </button>
          </div>
        </>
      )}

      {step.kind === "done" && (
        <>
          {step.result.switched ? (
            <p>
              xpando utilise maintenant <code>{step.result.path}</code>.
            </p>
          ) : (
            <p className="fm-problem" role="alert">
              Certains fichiers n’ont pas pu être copiés ; xpando a donc conservé l’ancien dossier.
            </p>
          )}
          {step.result.report && <Summary report={step.result.report} />}
          <div className="fm-buttons">
            <button type="button" className="btn btn-primary" autoFocus onClick={close}>
              Terminé
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
