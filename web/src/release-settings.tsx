import { useEffect, useRef, useState } from "react";
import type { LocalApi } from "./gray-lab";
import { useI18n } from "./i18n";
import { Glyph } from "./reply-match";

const states = {
  idle: "尚未检查",
  current: "已是最新版",
  empty: "暂无正式发行版",
  available: "发现新版本",
  installing: "更新中，正在等待星鉴重启",
  installed: "更新已完成",
  error: "更新失败",
  manual: "需要手动安装",
} as const;
type Updates = {
  repo: string;
  current: string;
  latest: string | null;
  automatic: boolean;
  state: keyof typeof states;
  checked_at: string | null;
  error: string | null;
  managed: boolean;
  release_url: string | null;
};
type Action = "check" | "install" | "config";
const maxZipBytes = 256_000_000;
const offlineErrors = {
  400: "无法读取更新包。请选择有效的 ZIP，并检查 SHA-256 格式。",
  409: "当前安装无法使用此包。请检查是否正在更新，并核对版本和安装环境。",
  413: "ZIP 超过 256 MB，请选择较小的更新包。",
  422: "校验失败。请核对 ZIP 和官方 SHA-256，或改用匹配的标准包。",
} as const;
type OfflineResult = keyof typeof offlineErrors | "unknown" | "accepted";
function version(tag: string) {
  return /^v/i.test(tag) ? tag : "v" + tag;
}

export function ReleaseSettings({ api }: { api: LocalApi }) {
  const { t, date, message } = useI18n();
  const [data, setData] = useState<Updates>();
  const [busy, setBusy] = useState<Action | "offline">();
  const [failed, setFailed] = useState<boolean | "unknown">(false);
  const [attempt, retry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const installing = data?.state === "installing";
  const locked = Boolean(busy) || installing || refreshing || failed === "unknown";

  useEffect(() => {
    let current = true;
    let timer: number;
    async function load() {
      try {
        const info = await api<Updates>("updates");
        if (current) {
          setData(info);
          setFailed(false);
          if (info.state === "installing")
            timer = window.setTimeout(load, 2500);
        }
      } catch {
        if (!current) return;
        if (installing) timer = window.setTimeout(load, 3500);
        setFailed(previous => previous === "unknown" ? previous : true);
      } finally {
        if (current) setRefreshing(false);
      }
    }
    if (installing) timer = window.setTimeout(load, 2500);
    else void load();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, attempt, installing]);
  async function update(action: Action) {
    if (!data || locked) return;
    setBusy(action);
    setFailed(false);
    try {
      const body =
        action === "install"
          ? { version: data.latest }
          : action === "config"
            ? { automatic: !data.automatic }
            : {};
      const info = await api<Updates>("updates/" + action, "POST", body);
      setData(info);
    } catch {
      setFailed(true);
    } finally {
      setBusy(undefined);
    }
  }

  async function installOffline(file: File, digest: string): Promise<OfflineResult> {
    if (!data?.managed || locked) return "unknown";
    setBusy("offline");
    setFailed(false);
    try {
      const info = await api<Updates>("updates/offline?sha256=" + digest, "POST", file);
      setData(info);
      return "accepted";
    } catch (error) {
      const status = (error as { status?: number })?.status;
      if (status && Object.hasOwn(offlineErrors, status))
        return status as keyof typeof offlineErrors;
      // A dropped response can mean the service has already restarted.
      // Refresh status before allowing another installation.
      setFailed("unknown");
      return "unknown";
    } finally {
      setBusy(undefined);
    }
  }

  const release = data?.release_url ?? (data?.managed
    ? "https://github.com/" + data.repo + "/releases"
    : null);
  return (
    <section className="release-settings" aria-labelledby="release-title">
      <div className="lab-row">
        <h2 id="release-title">{t("应用更新")}</h2>
        {data && (
          <small>
            {t("当前版本")} {version(data.current)}
          </small>
        )}
      </div>
      {data ? (
        <>
          <div className="release-status" role="status" data-state={data.state}>
            <b>
              {refreshing ? t("正在刷新…")
                : busy === "config" ? t("保存中…")
                : busy === "check"
                ? t("检查中…")
                : busy === "offline" ? t("正在核验离线包…")
                : busy === "install"
                  ? t("正在准备更新…")
                  : t(states[data.state])}
              {busy !== "offline" && data.latest &&
                data.latest !== data.current &&
                data.state !== "current" &&
                " · " + version(data.latest)}
            </b>
            {data.checked_at && (
              <small>
                {t("最近检查")} {date(data.checked_at)}
              </small>
            )}
          </div>
          <label className="setting">
            {data.managed ? t("自动更新") : t("自动检查更新")}
            <input
              type="checkbox"
              checked={busy === "config" ? !data.automatic : data.automatic}
              disabled={locked}
              aria-describedby="release-desc"
              onChange={() => void update("config")}
            />
          </label>
          <p id="release-desc">
            {data.managed
              ? t(
                  "开启后每 12 小时检查 GitHub。在线更新只补齐有变化的依赖，验证后自动安装，仅重启星鉴。",
                )
              : t(
                  "源码目录已保护。启用后每 12 小时检查 GitHub 并提醒，不覆盖本地修改。",
                )}
          </p>
          <small>
            {data.repo} · {t("私有仓库需使用已获授权的 GitHub CLI。")}
          </small>
          {data.error && <p role="alert">{message(data.error)}</p>}
          <div className="actions">
            <button onClick={() => void update("check")} disabled={locked} aria-busy={busy === "check"}>
              <Glyph name="refresh" size={16} />
              {busy === "check" ? t("检查中…") : t("检查更新")}
            </button>
            {data.managed && data.latest && data.state === "available" && (
              <button
                className="primary"
                onClick={() => void update("install")}
                disabled={locked}
                aria-busy={busy === "install"}
              >
                {busy === "install" ? t("正在准备更新…") : t("更新并重启星鉴")}
              </button>
            )}
            {release?.startsWith(
              "https://github.com/" + data.repo + "/releases",
            ) && (
              <a href={release} target="_blank" rel="noopener noreferrer">
                {t("查看发布页")} ↗
              </a>
            )}
            {data.state === "installed" && (
              <button onClick={() => location.reload()}>{t("刷新页面")}</button>
            )}
          </div>
          {data.managed && !installing && (
            <OfflineUpdate
              disabled={locked}
              sending={busy === "offline"}
              install={installOffline}
            />
          )}
        </>
      ) : failed ? null : (
        <p role="status">{t("正在读取更新状态…")}</p>
      )}
      {failed && (
        <p role="alert">
          {installing
            ? t("正在重新连接本地服务…")
            : failed === "unknown"
            ? t("暂时无法确认结果，请先刷新状态，避免重复提交。")
            : t("无法获取更新状态。请检查本地服务。")}{" "}
          <button
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true);
              if (failed !== "unknown") setFailed(false);
              retry((n) => n + 1);
            }}
          >
            {t("刷新")}
          </button>
        </p>
      )}
    </section>
  );
}

function OfflineUpdate({ disabled, sending, install }: {
  disabled: boolean;
  sending: boolean;
  install: (file: File, digest: string) => Promise<OfflineResult>;
}) {
  const { t } = useI18n();
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [digest, setDigest] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [failure, setFailure] = useState<keyof typeof offlineErrors>();
  const badZip = file && (!/\.zip$/i.test(file.name) || !file.size || file.size > maxZipBytes);
  const validHash = /^[a-f\d]{64}$/i.test(digest.trim());
  const ready = !disabled && file && !badZip && validHash;
  const problem = badZip
    ? file.size > maxZipBytes ? offlineErrors[413] : "请选择非空的 ZIP 文件。"
    : digest && !validHash ? "SHA-256 应为 64 位十六进制字符。"
    : failure ? offlineErrors[failure] : undefined;

  function edit(value: string) {
    setDigest(value);
    setConfirmed(false);
    setFailure(undefined);
  }
  async function submit() {
    if (!ready || !confirmed) return;
    const result = await install(file, digest.trim().toLowerCase());
    setConfirmed(false);
    setFailure(typeof result === "number" ? result : undefined);
    if (result === "accepted") {
      if (picker.current) picker.current.value = "";
      setFile(undefined);
      setDigest("");
    }
  }
  return (
    <details className="release-offline">
      <summary>{t("从本地 ZIP 更新")}</summary>
      <div className="release-package">
        <p id="release-file-help">
          {t("可选新版标准包或含所需依赖的补丁包，最大 256 MB。")}
        </p>
        <div className="release-file">
          <label>
            {t("选择 ZIP")}
            <input
              type="file"
              ref={picker}
              accept=".zip"
              aria-describedby="release-file-help release-filename"
              disabled={disabled}
              aria-invalid={!!badZip}
              onChange={e => {
                setFile(e.target.files?.[0]);
                edit("");
              }}
            />
          </label>
          <bdi id="release-filename" role="status">{file?.name || t("尚未选择文件")}</bdi>
        </div>
        <label className="release-digest">
          {t("从官方发布页复制此 ZIP 对应的 SHA-256")}
          <textarea
            rows={2}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            placeholder={t("64 位十六进制字符")}
            disabled={disabled || !file || !!badZip}
            value={digest}
            aria-invalid={!!digest && !validHash}
            onChange={e => edit(e.target.value)}
          />
        </label>
        {problem && <p role="alert">{t(problem)}</p>}
        <label className="release-confirm">
          <input
            type="checkbox"
            disabled={!ready}
            checked={confirmed}
            onChange={e => setConfirmed(e.target.checked)}
          />
          {t("我已核对官方发布页上的文件名和 SHA-256。")}
        </label>
        <button
          className="primary"
          type="button"
          disabled={!ready || !confirmed}
          onClick={() => void submit()}
          aria-busy={sending}
        >
          {sending ? t("正在核验离线包…") : t("校验、安装并重启星鉴")}
        </button>
      </div>
    </details>
  );
}

export function ReceiptHelp() {
  const { t } = useI18n();
  return (
    <details className="receipt-help">
      <summary>{t("用普通 Codex 图标接收型号回执")}</summary>
      <p>
        {t(
          "在星鉴安装目录双击 Codex-Receipts.cmd，输入 Y 启用，输入 R 撤销。完全退出 Codex，重新登录 Windows 后照常打开。",
        )}
      </p>
      <p>
        {t(
          "如需在回复结束后提示型号，双击 Codex-Hook.cmd，输入 T 并在 Codex 中审核 Stop 钩子。",
        )}
      </p>
    </details>
  );
}
