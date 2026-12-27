import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { useI18n } from "./i18n";
import { Glyph } from "./reply-match";

type Tone = "light" | "dark";
type Mode = Tone | "auto";
type Rule = "system" | "schedule";
type Times = { light: string; dark: string };
type Preferences = Times & { mode: Mode; rule: Rule };

const key = "amo.appearance";
const defaults: Times = { light: "07:00", dark: "19:00" };
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const forcedColors = matchMedia("(forced-colors: active)");
const root = document.documentElement;

function preferences(): Preferences {
  const saved = localStorage.getItem("theme");
  const mode = saved === "light" || saved === "dark" ? saved : "auto";
  try {
    const settings = JSON.parse(localStorage.getItem(key) || "{}");
    const { light, dark } = settings;
    const times =
      typeof light === "string" &&
      typeof dark === "string" &&
      timePattern.test(light) &&
      timePattern.test(dark) &&
      light !== dark
        ? { light, dark }
        : defaults;
    return {
      ...times,
      mode,
      rule: settings.rule === "schedule" ? "schedule" : "system",
    };
  } catch {
    return { ...defaults, mode, rule: "system" };
  }
}

function resolve({ mode, rule, light, dark }: Preferences): Tone {
  if (mode !== "auto") return mode;
  if (rule === "system") return systemDark.matches ? "dark" : "light";
  const now = new Date();
  const local =
    String(now.getHours()).padStart(2, "0") +
    ":" +
    String(now.getMinutes()).padStart(2, "0");
  const daytime =
    light < dark
      ? local >= light && local < dark
      : local >= light || local < dark;
  return daytime ? "light" : "dark";
}

const initial = preferences();
root.dataset.themeMode = initial.mode;
root.dataset.theme = resolve(initial);

let wave: ViewTransition | undefined;
function paint(tone: Tone) {
  // If a newer choice overtakes a pending snapshot, only the last one may paint.
  wave?.skipTransition();
  wave = undefined;
  delete root.dataset.themeChanging;
  if (root.dataset.theme === tone) return;
  if (
    !document.startViewTransition ||
    document.hidden ||
    reduceMotion.matches ||
    forcedColors.matches
  ) {
    root.dataset.theme = tone;
    return;
  }
  root.dataset.themeChanging = "";
  let transition: ViewTransition;
  try {
    transition = document.startViewTransition(() => {
      if (wave === transition) root.dataset.theme = tone;
    });
  } catch {
    delete root.dataset.themeChanging;
    root.dataset.theme = tone;
    return;
  }
  wave = transition;
  const skip = () => transition.skipTransition();
  reduceMotion.addEventListener("change", skip, { once: true });
  forcedColors.addEventListener("change", skip, { once: true });
  // A quick second click or a backgrounded document can skip a transition.
  void transition.ready.catch(() => {});
  void transition.finished.then(() => {
    reduceMotion.removeEventListener("change", skip);
    forcedColors.removeEventListener("change", skip);
    if (wave !== transition) return;
    wave = undefined;
    delete root.dataset.themeChanging;
  });
}

const ThemeContext = createContext<{
  prefs: Preferences;
  tone: Tone;
  update: (next: Partial<Preferences>) => void;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState(initial);
  const [tone, setTone] = useState(() => resolve(initial));
  function update(next: Partial<Preferences>) {
    const value = { ...prefs, ...next };
    const { mode, ...settings } = value;
    localStorage.setItem(key, JSON.stringify(settings));
    localStorage.setItem("theme", mode);
    setPrefs(value);
  }

  useLayoutEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === "theme" || event.key === key)
        setPrefs(preferences());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useLayoutEffect(() => {
    root.dataset.themeMode = prefs.mode;
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const next = resolve(prefs);
      paint(next);
      setTone(next);
      if (
        prefs.mode === "auto" &&
        prefs.rule === "schedule" &&
        !document.hidden
      ) {
        // Recheck at the minute boundary, including clock and time zone changes.
        timer = window.setTimeout(refresh, 60_000 - (Date.now() % 60_000));
      }
    };
    refresh();
    if (prefs.mode !== "auto") return;
    if (prefs.rule === "system") systemDark.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      systemDark.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [prefs]);

  return (
    <ThemeContext.Provider value={{ prefs, tone, update }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function ThemePicker() {
  const { prefs, update } = useContext(ThemeContext)!;
  const { t } = useI18n();
  const modes = [
    ["light", "sun", t("浅色模式"), t("浅色")],
    ["auto", "automatic", t("自动模式"), t("自动")],
    ["dark", "moon", t("深色模式"), t("深色")],
  ] as const;
  return (
    <div
      className="theme-picker"
      role="radiogroup"
      aria-label={t("外观模式")}
      data-mode={prefs.mode}
    >
      {/* Threshold only the two moving lobes. Text, icons and hit areas stay crisp. */}
      <span className="theme-fluid" aria-hidden="true">
        <svg width="0" height="0" focusable="false">
          <defs>
            <filter id="theme-merge" colorInterpolationFilters="sRGB">
              <feGaussianBlur stdDeviation="2.6" />
              <feColorMatrix
                type="matrix"
                values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 16 -7"
              />
            </filter>
          </defs>
        </svg>
      </span>
      {modes.map(([mode, icon, name, short]) => (
        <label
          key={mode}
          title={
            mode === "auto"
              ? t("自动模式 · {rule}", {
                  rule: prefs.rule === "system" ? t("跟随系统") : t("定时切换"),
                })
              : name
          }
        >
          <input
            type="radio"
            name="theme-mode"
            aria-label={name}
            checked={prefs.mode === mode}
            onChange={() => update({ mode })}
          />
          <Glyph name={icon} size={17} />
          <span>{short}</span>
        </label>
      ))}
    </div>
  );
}

export function ThemeRules() {
  const { prefs, tone, update } = useContext(ThemeContext)!;
  const { t } = useI18n();
  const [times, setTimes] = useState<Times>({
    light: prefs.light,
    dark: prefs.dark,
  });
  useLayoutEffect(() => {
    setTimes({ light: prefs.light, dark: prefs.dark });
  }, [prefs.light, prefs.dark, prefs.mode, prefs.rule]);

  const automatic = prefs.mode === "auto";
  const scheduled = prefs.rule === "schedule";
  const rules = [
    ["system", "display", t("跟随系统")],
    ["schedule", "clock", t("定时切换")],
  ] as const;
  const fields = [
    ["light", "sun", t("浅色开始时间")],
    ["dark", "moon", t("深色开始时间")],
  ] as const;
  const error =
    !times.light || !times.dark
      ? t("请填写两个完整的时间。")
      : times.light === times.dark
        ? t("浅色和深色的开始时间不能相同。")
        : "";

  function changeTime(which: Tone, value: string) {
    const next = { ...times, [which]: value };
    setTimes(next);
    if (next.light && next.dark && next.light !== next.dark)
      update({ ...next, mode: "auto" });
  }
  return (
    <section className="theme-rules" aria-labelledby="theme-heading">
      <div className="theme-caption">
        <h2 id="theme-heading">{t("日夜切换")}</h2>
        <span>
          <Glyph name={tone === "dark" ? "moon" : "sun"} size={15} />
          {t(automatic ? "自动 · {theme}" : "手动 · {theme}", {
            theme: tone === "light" ? t("浅色") : t("深色"),
          })}
        </span>
      </div>
      {automatic && scheduled && !error && (
        <p>
          {t("本机时间 {time} 将切换为{theme}。", {
            time: tone === "dark" ? prefs.light : prefs.dark,
            theme: tone === "dark" ? t("浅色") : t("深色"),
          })}
        </p>
      )}
      <div
        className="theme-options"
        role="radiogroup"
        aria-labelledby="theme-heading"
      >
        {rules.map(([rule, icon, label]) => (
          <label key={rule}>
            <input
              type="radio"
              name="theme-rule"
              aria-label={label}
              checked={automatic && prefs.rule === rule}
              onChange={() => update({ mode: "auto", rule })}
            />
            <Glyph name={icon} size={17} />
            {label}
          </label>
        ))}
      </div>
      {scheduled && automatic && (
        <>
          <div className="theme-times">
            {fields.map(([which, icon, label]) => (
              <label key={which}>
                <span>
                  <Glyph name={icon} size={15} />
                  {label}
                </span>
                <input
                  type="time"
                  required
                  aria-label={label}
                  aria-invalid={!!error}
                  aria-describedby={error ? "theme-error" : undefined}
                  value={times[which]}
                  onChange={(e) => changeTime(which, e.currentTarget.value)}
                />
              </label>
            ))}
          </div>
          {error && (
            <p role="alert" id="theme-error">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
