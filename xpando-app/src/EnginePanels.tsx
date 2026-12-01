import { Fragment, useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, X } from "lucide-react";
import { SettingsGroup, SettingsRow, SwitchRow } from "./SettingsParts";
import { t } from "./translations/useTranslation";
import "./engine.css";

export type EngineKind = "stock" | "xpando" | "missing";

export interface EngineStatus {
  kind: EngineKind;
  path: string | null;
  version: string | null;
  bundled: boolean;
}

/** The engine xpando talks to, asked once. `null` while loading or when the backend lacks it. */
export function useEngine(): EngineStatus | null {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  useEffect(() => {
    invoke<EngineStatus>("engine_status")
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);
  return status;
}

function kindText(kind: EngineKind): string {
  switch (kind) {
    case "xpando":
      return t("xpando engine");
    case "stock":
      return t("a different espanso build (not xpando's)");
    case "missing":
      return t("not found");
  }
}

/** One line for the Advanced status bar. */
export function EngineLine({ engine }: { engine: EngineStatus | null }) {
  if (!engine) return null;
  return (
    <span title={engine.path ?? undefined}>
      {t("Engine")}: {kindText(engine.kind)}
      {engine.version ? ` ${engine.version}` : ""}
    </span>
  );
}

/** Shown (any mode) when a phrase uses Set clipboard but the engine would reject it. */
export function EngineWarning({ engine, usesSetClipboard }: { engine: EngineStatus | null; usesSetClipboard: boolean }) {
  if (!engine || !usesSetClipboard || engine.kind === "xpando") return null;
  return (
    <p className="eng-warning" role="alert">
      <AlertTriangle size={14} aria-hidden="true" />{" "}
      {t("This phrase uses a Set clipboard macro, but xpando's engine was not found, so it will not run.")}
    </p>
  );
}

interface HackPreview {
  candidate: { position: number; name: string; text: string };
  before: string[];
  after: string[];
}

/**
 * Advanced mode only. Offers to replace the PowerShell clipboard trick with a Set clipboard
 * macro. Nothing changes until the user presses Convert, after seeing both versions.
 */
export function ClipboardHackOffer<F>({
  file,
  index,
  hash,
  onConverted,
}: {
  file: string;
  index: number;
  hash: string;
  onConverted: (folder: F) => void;
}) {
  const [preview, setPreview] = useState<HackPreview | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setOpen(false);
    setError(null);
    invoke<HackPreview | null>("preview_clipboard_hack", { file, index })
      .then((p) => live && setPreview(p))
      .catch(() => live && setPreview(null));
    return () => {
      live = false;
    };
  }, [file, index, hash]);

  if (!preview) return null;

  const convert = () => {
    setBusy(true);
    invoke<F>("convert_clipboard_hack", {
      file,
      index,
      name: preview.candidate.name,
      expectedHash: hash,
    })
      .then(onConverted)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="eng-offer">
      <p>
        {t("The macro")} <span className="placeholder">{`{{${preview.candidate.name}}}`}</span>{" "}
        {t("copies text with PowerShell. It can be a Set clipboard macro instead, which is faster and works on every system.")}
      </p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)}>
          {t("Preview conversion")}
        </button>
      ) : (
        <>
          <div className="eng-diff">
            <div>
              <h4>{t("Now")}</h4>
              <pre>{preview.before.join("\n")}</pre>
            </div>
            <div>
              <h4>{t("After")}</h4>
              <pre>{preview.after.join("\n")}</pre>
            </div>
          </div>
          <div className="eng-actions">
            <button type="button" onClick={convert} disabled={busy}>
              {t("Convert")}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={busy}>
              {t("Cancel")}
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="eng-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export interface EngineRun {
  running: boolean;
  stopped_by_user: boolean;
  at_login: boolean;
  /** The portable copy (unpacked from a zip): it keeps everything in its own folder. */
  portable: boolean;
  problem: string | null;
  /** The desktop session is Wayland. */
  wayland: boolean;
  /** This install has the Wayland engine and it is the one in use. */
  wayland_engine: boolean;
  /** The Wayland engine lacks the permission it needs to read the keyboard. */
  needs_permission: boolean;
}

/**
 * Shown on a Linux Wayland session. With the Wayland engine (the .deb) it asks for the permission
 * the engine needs to read the keyboard; without it (the AppImage) it says phrases cannot expand.
 */
export function WaylandBanner() {
  const [run, setRun] = useState<EngineRun | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    invoke<EngineRun>("engine_run_state")
      .then(setRun)
      .catch(() => setRun(null));
  }, []);

  async function allow() {
    setBusy(true);
    setError(null);
    try {
      setRun(await invoke<EngineRun>("engine_grant_permission"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!run || !run.wayland || hidden) return null;
  if (run.wayland_engine && !run.needs_permission) return null;
  const needsPermission = run.wayland_engine;
  return (
    <div className="df-banner df-banner-warn" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <div className="df-banner-body">
        {needsPermission ? (
          <>
            <strong>{t("xpando needs your permission to read the keyboard.")}</strong>
            <p>
              {t(
                "On a Wayland desktop, xpando reads the keyboard directly, and Linux only allows that with a permission. Click Allow and enter your password once.",
              )}
            </p>
          </>
        ) : (
          <>
            <strong>{t("Phrases cannot expand in a Wayland session.")}</strong>
            <p>
              {t(
                "xpando can only watch your typing in an X11 session. Log out, choose an X11 session from the menu on the login screen (on Ubuntu: the gear icon, then Ubuntu on Xorg), and sign in again.",
              )}
            </p>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      {needsPermission && (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void allow()}>
          {t("Allow")}
        </button>
      )}
      <button type="button" className="btn btn-icon" aria-label={t("Hide this message")} onClick={() => setHidden(true)}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export interface AppDetection {
  /** A GNOME Wayland session, where per-app phrases need xpando's GNOME extension. */
  applicable: boolean;
  on: boolean;
  /** The running GNOME knows the extension (it needs a new login after it is installed). */
  known: boolean;
  installed: boolean;
  problem: string | null;
}

/** Whether xpando can tell which app has the focus on GNOME with Wayland, and a way to turn it on. */
export function useAppDetection() {
  const [state, setState] = useState<AppDetection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () =>
      invoke<AppDetection>("app_detection_state")
        .then(setState)
        .catch(() => setState(null));
    void refresh();
    // The app turns the extension on by itself a moment after it starts, so look again when the
    // window comes back into view.
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  async function enable() {
    setBusy(true);
    setError(null);
    try {
      setState(await invoke<AppDetection>("app_detection_enable"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return { state, busy, error, enable };
}

function AppDetectionRow() {
  const { state, busy, error, enable } = useAppDetection();
  if (!state?.applicable) return null;
  let help: string;
  if (state.problem) help = state.problem;
  else if (state.on) help = t("On. Phrases limited to some apps can tell which app you are in.");
  else if (state.known) help = t("Off. Phrases limited to some apps cannot work until you turn it on.");
  else if (state.installed) help = t("Installed. Log out and back in once to finish setting it up.");
  else help = t("Not installed. It comes with the .deb package.");
  return (
    <SettingsRow title={t("App detection")} help={help} below={error && <p className="fm-problem" role="alert">{error}</p>}>
      {!state.problem && state.known && !state.on && (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void enable()}>
          {t("Turn on")}
        </button>
      )}
    </SettingsRow>
  );
}

/** The key name the engine uses for a pressed key, or null for keys it cannot take. */
function engineKey(e: KeyboardEvent): string | null {
  const c = e.code;
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit[0-9]$/.test(c)) return c.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(c)) return c;
  const named: Record<string, string> = {
    Space: "SPACE",
    Enter: "ENTER",
    Tab: "TAB",
    ArrowUp: "UP",
    ArrowDown: "DOWN",
    ArrowLeft: "LEFT",
    ArrowRight: "RIGHT",
    Home: "HOME",
    End: "END",
    PageUp: "PAGEUP",
    PageDown: "PAGEDOWN",
    Insert: "INSERT",
    Delete: "DELETE",
  };
  return named[c] ?? null;
}

function prettyKey(k: string): string {
  return k.length === 1 ? k : k.charAt(0) + k.slice(1).toLowerCase();
}

/** "Press the keys you want" row for the shortcut that opens the search box. */
function SearchShortcutRow() {
  const [value, setValue] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<string>("search_shortcut_get")
      .then(setValue)
      .catch(() => setValue(null));
  }, []);

  const save = useCallback(async (next: string) => {
    setBusy(true);
    setError(null);
    try {
      setValue(await invoke<string>("search_shortcut_set", { value: next }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)) return;
      if (e.key === "Escape") {
        setRecording(false);
        return;
      }
      const key = engineKey(e);
      const mods = [e.ctrlKey && "CTRL", e.altKey && "ALT", e.shiftKey && "SHIFT"].filter(Boolean) as string[];
      if (!key) {
        setError(t("That key cannot be used. Try a letter, number, F key or Space."));
        setRecording(false);
        return;
      }
      if (mods.length === 0) {
        setError(t("Hold Ctrl or Alt while you press the key."));
        setRecording(false);
        return;
      }
      setRecording(false);
      void save([...mods, key].join("+"));
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [recording, save]);

  if (value === null) return null;
  const parts = value === "OFF" ? [] : value.split("+");
  return (
    <SettingsRow
      title={t("Open the search box")}
      help={value === "OFF" ? t("Off. Choose a shortcut to turn it on.") : t("Press this anywhere to find a phrase.")}
      below={
        error ? (
          <p className="st-notice" role="alert">
            {error}
          </p>
        ) : undefined
      }
    >
      {recording ? (
        <span className="st-keys" role="status">
          {t("Press the keys you want…")}
        </span>
      ) : (
        <span className="st-keys">
          {parts.map((p, i) => (
            <Fragment key={p + i}>
              {i > 0 && "+"}
              <kbd className="st-cap">{prettyKey(p)}</kbd>
            </Fragment>
          ))}
        </span>
      )}
      <button
        type="button"
        className="btn st-key"
        disabled={busy}
        onClick={() => {
          setError(null);
          setRecording((r) => !r);
        }}
      >
        {recording ? t("Cancel") : busy ? t("Saving...") : t("Change")}
      </button>
    </SettingsRow>
  );
}

/** Settings: is expansion on, whether it starts at sign-in, and the search box shortcut. */
export function ExpansionSection() {
  const [run, setRun] = useState<EngineRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    invoke<EngineRun>("engine_run_state")
      .then((r) => alive && setRun(r))
      .catch(() => alive && setRun(null));
    return () => {
      alive = false;
    };
  }, []);

  async function act(command: string, args?: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const next = await invoke<EngineRun>(command, args);
      setRun(next);
      if (next.problem) setError(next.problem);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!run) return null;
  return (
    <SettingsGroup title={t("Expansion and search")}>
      {!run.running && (
        <SettingsRow
          title={t("Expansion is off")}
          help={run.stopped_by_user ? t("You turned it off. Phrases do not expand until you turn it on.") : t("Phrases are not expanding.")}
        >
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act("engine_start")}>
            {t("Turn on")}
          </button>
        </SettingsRow>
      )}
      <SwitchRow
        title={t("Start when I sign in to this computer")}
        help={
          run.portable
            ? t("This remembers the folder xpando is in. If you move the folder, turn it on again.")
            : undefined
        }
        checked={run.at_login}
        disabled={busy}
        onChange={(on) => void act("engine_set_at_login", { on })}
      />
      <SearchShortcutRow />
      <AppDetectionRow />
      {run.portable && (
        <SettingsRow
          title={t("Portable copy")}
          help={t(
            "xpando keeps everything in its own folder and does not use your user profile. Expansion keeps running after you close the window, which stops the folder being moved or deleted. Turn it off and quit first.",
          )}
        >
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              invoke("engine_quit").catch((e) => {
                setError(String(e));
                setBusy(false);
              });
            }}
          >
            {t("Turn off and quit")}
          </button>
        </SettingsRow>
      )}
      {error && (
        <div className="st-row">
          <p className="fm-problem" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        </div>
      )}
    </SettingsGroup>
  );
}
