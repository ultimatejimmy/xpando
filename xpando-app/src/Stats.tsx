import { useCallback, useEffect, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChartColumnBig, X } from "lucide-react";
import { Dialog, useDialog } from "./FolderManager";
import { SettingsGroup, SettingsRow, SwitchRow } from "./SettingsParts";
import { t } from "./translations/useTranslation";
import "./stats.css";

type Range = "today" | "week" | "month" | "all";

interface StatsSettings {
  pay_type: "hourly" | "salaried";
  hourly_rate: number;
  annual_salary: number;
  hours_per_week: number;
  speed_mode: "auto" | "manual";
  manual_wpm: number;
}

interface Summary {
  enabled: boolean;
  expansions: number;
  chars: number;
  seconds_saved: number;
  previous_seconds_saved: number | null;
  money_saved: number | null;
  hourly_rate: number | null;
  wpm: number;
  wpm_measured: boolean;
  best_day: number;
  days: { date: string; count: number }[];
  top: { trigger: string; count: number; seconds_saved: number }[];
  settings: StatsSettings;
}

const RANGES: { id: Range; label: string; previous: string | null }[] = [
  { id: "today", label: "Aujourd’hui", previous: null },
  { id: "week", label: "7 jours", previous: "les 7 jours précédents" },
  { id: "month", label: "30 jours", previous: "les 30 jours précédents" },
  { id: "all", label: "Depuis toujours", previous: null },
];

const WORKDAY_SECONDS = 8 * 3600;

/** "7 h 04 min", "12 min", "40 s". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const totalMin = Math.round(s / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h} h ${String(m).padStart(2, "0")} min`;
}

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const count = new Intl.NumberFormat("fr-FR");

function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("fr-FR", { weekday: "short", month: "short", day: "numeric" });
}

export function StatsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-icon" aria-label="Vos économies" title="Vos économies" onClick={onClick}>
      <ChartColumnBig size={18} aria-hidden="true" />
    </button>
  );
}

/**
 * Your savings: how much typing the phrases replaced, as time and money.
 * `names` maps a trigger to the phrase's name, for the top list.
 */
export function StatsDialog({ onClose, names }: { onClose: () => void; names: Record<string, string> }) {
  const dialog = useDialog(onClose);
  const titleId = useId();
  const [range, setRange] = useState<Range>("month");
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [testing, setTesting] = useState(false);

  const load = useCallback(
    (r: Range) =>
      invoke<Summary>("stats_summary", { range: r, tzOffsetMin: -new Date().getTimezoneOffset() })
        .then((s) => {
          setData(s);
          setError(null);
        })
        .catch((e) => setError(String(e))),
    [],
  );

  useEffect(() => {
    void load(range);
  }, [range, load]);

  const saveSettings = (settings: StatsSettings) => {
    setData((d) => (d ? { ...d, settings } : d));
    invoke<StatsSettings>("stats_save_settings", { settings })
      .then(() => load(range))
      .catch((e) => setError(String(e)));
  };

  const setEnabled = (on: boolean) => {
    invoke("stats_set_enabled", { on })
      .then(() => load(range))
      .catch((e) => setError(String(e)));
  };

  const reset = () => {
    setConfirmReset(false);
    invoke("stats_reset")
      .then(() => load(range))
      .catch((e) => setError(String(e)));
  };

  const rangeInfo = RANGES.find((r) => r.id === range)!;
  const prev = data?.previous_seconds_saved ?? 0;
  const change =
    data && rangeInfo.previous && prev > 0 ? Math.round(((data.seconds_saved - prev) / prev) * 100) : null;
  const maxDay = Math.max(1, ...(data?.days.map((d) => d.count) ?? [1]));
  const maxTop = Math.max(1, ...(data?.top.map((t) => t.seconds_saved) ?? [1]));

  return (
    <Dialog title="Vos économies" labelId={titleId} dialog={dialog}>
      <div className="stats">
        <div className="stats-bar">
          <div className="stats-seg" role="radiogroup" aria-label="Période">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                role="radio"
                aria-checked={range === r.id}
                className={range === r.id ? "on" : ""}
                onClick={() => setRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {data && !data.enabled && (
          <p className="stats-note">
            Les statistiques sont en pause : les nouveaux développements ne sont pas comptabilisés.{" "}
            <button type="button" className="stats-link" onClick={() => setEnabled(true)}>
              Activer
            </button>
          </p>
        )}

        <div className="stats-grid">
        <div className="stats-main">
        <section className="stats-hero" aria-live="polite">
          <p className="stats-hero-k">Temps économisé avec xpando</p>
          <p className="stats-hero-v">{data ? formatDuration(data.seconds_saved) : "..."}</p>
          {data && (
            <p className="stats-hero-s">
              {data.money_saved !== null ? (
                <>
                  environ {money.format(data.money_saved)} de temps économisé
                  {data.seconds_saved >= 0.1 * WORKDAY_SECONDS &&
                    `, soit environ ${(data.seconds_saved / WORKDAY_SECONDS).toFixed(1)} jours de travail`}
                </>
              ) : (
                <>Ajoutez votre rémunération ci-dessous pour estimer sa valeur.</>
              )}
              {change !== null && (
                <>
                  {" "}
                  · {change >= 0 ? "+" : ""}
                  {change} % par rapport à {rangeInfo.previous}
                </>
              )}
            </p>
          )}
        </section>

        <div className="stats-tiles">
          <div className="stats-tile">
            <p className="k">Développements</p>
            <p className="v">{count.format(data?.expansions ?? 0)}</p>
          </div>
          <div className="stats-tile">
            <p className="k">Caractères</p>
            <p className="v">{count.format(data?.chars ?? 0)}</p>
          </div>
          <div className="stats-tile">
            <p className="k">Vitesse de frappe</p>
            <p className="v">{Math.round(data?.wpm ?? 0)} mots/min</p>
            <p className="s">
              {data?.settings.speed_mode === "manual"
                ? "définie par vous"
                : data?.wpm_measured
                  ? "mesurée"
                  : "estimée, en cours d’apprentissage"}
            </p>
          </div>
          <div className="stats-tile">
            <p className="k">Meilleur jour</p>
            <p className="v">{count.format(data?.best_day ?? 0)}</p>
          </div>
        </div>

        {testing && data ? (
          <section>
            <h3 className="stats-h">Test de vitesse de frappe</h3>
            <TypingTest
              onUse={(wpm) => {
                saveSettings({ ...data.settings, speed_mode: "manual", manual_wpm: wpm });
                setTesting(false);
              }}
              onClose={() => setTesting(false)}
            />
          </section>
        ) : (
          <>
        <section>
          <h3 className="stats-h">Développements par jour</h3>
          <div
            className="stats-bars"
            role="img"
            aria-label={`Développements par jour au cours des ${data?.days.length ?? 14} derniers jours. ${
              data?.days.map((d) => `${dayLabel(d.date)}: ${d.count}`).join(", ") ?? ""
            }`}
          >
            {data?.days.map((d) => (
              <div key={d.date} className="stats-col" title={`${dayLabel(d.date)}: ${d.count}`}>
                <i style={{ height: `${Math.max(d.count > 0 ? 4 : 0, (d.count / maxDay) * 100)}%` }} />
              </div>
            ))}
          </div>
        </section>

        <section>
          <h3 className="stats-h">Phrases les plus efficaces (temps économisé)</h3>
          {data && data.top.length === 0 ? (
            <p className="stats-empty">
              Aucun développement pour cette période. Saisissez un déclencheur pour voir vos économies ici.
            </p>
          ) : (
            <ol className="stats-top">
              {data?.top.slice(0, 5).map((t, i) => (
                <li key={t.trigger}>
                  <span className="n">{i + 1}</span>
                  <span className="name">
                    <code>{t.trigger}</code>
                    {names[t.trigger] && <span className="label">{names[t.trigger]}</span>}
                  </span>
                  <span className="meter" aria-hidden="true">
                    <i style={{ width: `${Math.max(3, (t.seconds_saved / maxTop) * 100)}%` }} />
                  </span>
                  <span className="time">
                    {formatDuration(t.seconds_saved)}
                    <span className="uses"> · {count.format(t.count)}×</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

          </>
        )}
        </div>
        <aside className="stats-side">
        {data && (
          <SavingsSettings
            data={data}
            onSave={saveSettings}
            onEnabled={setEnabled}
            testing={testing}
            onToggleTest={() => setTesting((t) => !t)}
            confirmReset={confirmReset}
            onAskReset={() => setConfirmReset(true)}
            onCancelReset={() => setConfirmReset(false)}
            onReset={reset}
          />
        )}
        </aside>
        </div>

        <div className="st-footer">
          <button type="button" className="btn btn-primary" onClick={dialog.close}>
            Terminé
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function num(text: string): number {
  const n = Number(text.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function NumberField({
  label,
  value,
  onCommit,
  prefix,
  suffix,
  width = 84,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
  prefix?: string;
  suffix?: string;
  width?: number;
}) {
  const [text, setText] = useState(value ? String(value) : "");
  useEffect(() => setText(value ? String(value) : ""), [value]);
  const commit = () => {
    const n = num(text);
    if (n !== value) onCommit(n);
  };
  return (
    <label className="stats-num">
      {prefix}
      <input
        className="field"
        inputMode="decimal"
        aria-label={label}
        style={{ width }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
      {suffix}
    </label>
  );
}

function SavingsSettings({
  data,
  onSave,
  onEnabled,
  testing,
  onToggleTest,
  confirmReset,
  onAskReset,
  onCancelReset,
  onReset,
}: {
  data: Summary;
  onSave: (s: StatsSettings) => void;
  onEnabled: (on: boolean) => void;
  testing: boolean;
  onToggleTest: () => void;
  confirmReset: boolean;
  onAskReset: () => void;
  onCancelReset: () => void;
  onReset: () => void;
}) {
  const s = data.settings;
  const set = (patch: Partial<StatsSettings>) => onSave({ ...s, ...patch });
  return (
    <SettingsGroup title="Paramètres des économies">
      <SettingsRow title="Type de rémunération" help="Permet de convertir le temps économisé en argent.">
        <div className="stats-seg" role="radiogroup" aria-label="Type de rémunération">
          {(["hourly", "salaried"] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={s.pay_type === p}
              className={s.pay_type === p ? "on" : ""}
              onClick={() => set({ pay_type: p })}
            >
              {p === "hourly" ? "À l’heure" : "Salarié"}
            </button>
          ))}
        </div>
      </SettingsRow>
      {s.pay_type === "hourly" ? (
        <SettingsRow title="Taux horaire">
          <NumberField label="Taux horaire" prefix="$" suffix="par heure" value={s.hourly_rate} onCommit={(n) => set({ hourly_rate: n })} />
        </SettingsRow>
      ) : (
        <SettingsRow
          title="Salaire annuel"
          help={
            data.hourly_rate !== null
              ? `Soit ${money.format(data.hourly_rate)} par heure (${s.hours_per_week} heures par semaine, 52 semaines).`
              : "Saisissez votre salaire annuel et le nombre d’heures travaillées par semaine."
          }
          below={
            <div className="stats-below">
              <NumberField label="Salaire annuel" prefix="$" suffix="par an" width={104} value={s.annual_salary} onCommit={(n) => set({ annual_salary: n })} />
              <NumberField label="Heures par semaine" suffix="h par semaine" width={56} value={s.hours_per_week} onCommit={(n) => set({ hours_per_week: n })} />
            </div>
          }
        />
      )}
      <SettingsRow
        title="Vitesse de frappe"
        help={
          <>
            {s.speed_mode === "auto"
              ? data.wpm_measured
                ? `Mesurée pendant la saisie : ${Math.round(data.wpm)} mots/min. Seuls la durée et le nombre de caractères sont conservés, jamais le texte saisi.`
                : "Mesurée pendant la saisie, sans rien configurer. En attendant d’avoir assez de données, la vitesse supposée est de 40 mots/min."
              : "La vitesse que vous avez indiquée."}{" "}
            <button type="button" className="stats-link" onClick={onToggleTest}>
              {testing ? "Fermer le test" : "Vous préférez la vérifier ? Faites un test de 30 s."}
            </button>
          </>
        }
        below={
          s.speed_mode === "manual" ? (
            <div className="stats-below">
              <NumberField label="Mots par minute" suffix="mots/min" width={56} value={s.manual_wpm} onCommit={(n) => set({ manual_wpm: Math.max(1, n) })} />
            </div>
          ) : undefined
        }
      >
        <div className="stats-seg" role="radiogroup" aria-label="Vitesse de frappe">
          {(["auto", "manual"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={s.speed_mode === m}
              className={s.speed_mode === m ? "on" : ""}
              onClick={() => set({ speed_mode: m })}
            >
              {m === "auto" ? "Automatique" : "Manuelle"}
            </button>
          ))}
        </div>
      </SettingsRow>
      <SwitchRow
        title="Compter mes développements"
        help="Désactivez cette option pour arrêter le comptage. Les statistiques restent sur cet ordinateur et ne contiennent aucun texte de phrase."
        checked={data.enabled}
        onChange={onEnabled}
      />
      <SettingsRow title="Réinitialiser les statistiques" help="Supprime l’historique des développements. Votre rémunération et votre vitesse de frappe sont conservées.">
        {confirmReset ? (
          <>
            <button type="button" className="btn btn-danger stats-small" onClick={onReset}>
              Supprimer l’historique
            </button>
            <button type="button" className="btn btn-quiet stats-small" onClick={onCancelReset}>
              Conserver
            </button>
          </>
        ) : (
          <button type="button" className="btn stats-small" onClick={onAskReset}>
            Réinitialiser
          </button>
        )}
      </SettingsRow>
    </SettingsGroup>
  );
}

// Arthur Conan Doyle, "A Scandal in Bohemia" (1891), public domain.
const SAMPLE =
  "Pour Sherlock Holmes, elle est toujours la femme. Je l’ai rarement entendu la désigner autrement. À ses yeux, elle éclipse et domine toutes les autres femmes. Ce n’est pas qu’il éprouve pour Irène Adler un sentiment proche de l’amour. Toutes les émotions, et celle-ci en particulier, répugnent à son esprit froid, précis et admirablement équilibré.";
const SOURCE = "Arthur Conan Doyle, Un scandale en Bohême";
const TEST_SECONDS = 30;

/** A 30 second typing test; the clock starts at the first key. */
function TypingTest({ onUse, onClose }: { onUse: (wpm: number) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [left, setLeft] = useState<number | null>(null);
  const [result, setResult] = useState<number | null>(null);
  const startedAt = useRef<number | null>(null);
  const typedRef = useRef("");
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => area.current?.focus(), []);

  /** Counts the characters that match the passage and turns them into words per minute. */
  const finish = (seconds: number) => {
    const t = typedRef.current;
    let right = 0;
    for (let i = 0; i < t.length && i < SAMPLE.length; i++) if (t[i] === SAMPLE[i]) right++;
    setResult(Math.max(1, Math.round(right / 5 / (Math.max(seconds, 1) / 60))));
  };

  useEffect(() => {
    if (left === null || result !== null) return;
    const id = window.setInterval(() => {
      const elapsed = (Date.now() - (startedAt.current ?? Date.now())) / 1000;
      const remaining = Math.max(0, TEST_SECONDS - elapsed);
      setLeft(Math.ceil(remaining));
      if (remaining <= 0) finish(TEST_SECONDS);
    }, 250);
    return () => window.clearInterval(id);
  }, [left === null, result]); // eslint-disable-line react-hooks/exhaustive-deps

  const onChange = (value: string) => {
    if (result !== null) return;
    if (startedAt.current === null) {
      startedAt.current = Date.now();
      setLeft(TEST_SECONDS);
    }
    const next = value.slice(0, SAMPLE.length);
    typedRef.current = next;
    setTyped(next);
    if (next.length === SAMPLE.length) finish((Date.now() - startedAt.current) / 1000);
  };

  const again = () => {
    startedAt.current = null;
    typedRef.current = "";
    setTyped("");
    setLeft(null);
    setResult(null);
    area.current?.focus();
  };

  return (
    <div className="stats-test">
      <p className="stats-test-text" aria-hidden="true">
        {[...SAMPLE].map((c, i) => (
          <span key={i} className={i >= typed.length ? "" : typed[i] === c ? "ok" : "bad"}>
            {c}
          </span>
        ))}
      </p>
      <p className="stats-test-src">{SOURCE}</p>
      <textarea
        className="field"
        ref={area}
        rows={2}
        aria-label="Saisissez le texte ci-dessus"
        placeholder="Commencez à saisir le texte ci-dessus. Les 30 secondes commencent à la première touche."
        value={typed}
        disabled={result !== null}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="stats-test-foot">
        {result === null ? (
          <span className="stats-test-time">{left === null ? "30 s" : `${left} s`}</span>
        ) : (
          <>
            <strong>{result} mots/min</strong>
            <button type="button" className="btn btn-primary" onClick={() => onUse(result)}>
              Utiliser cette vitesse
            </button>
            <button type="button" className="btn" onClick={again}>
              {t("data.try_again")}
            </button>
          </>
        )}
        <button type="button" className="btn btn-quiet" onClick={onClose} aria-label="Fermer le test">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
