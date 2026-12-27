// Local display data only. No service, profile, subscription or real model access.
const ids = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "gpt-6.2-astra",
  "gpt-5.6-luna",
  "gpt-5.5",
  "gpt-5.4-mini",
  "gpt-5.4",
  "gpt-5.3-codex",
  "gpt-5.2",
  "gpt-6.3-experimental-preview-with-a-long-identifier",
  "gpt-latest",
  "image-preview",
];
const models = ids.map((id, i) => ({
  id,
  api: i !== 8,
  codex: i < 6 ? "list" : null,
  base: id,
  kind: i === 11 ? "special" : "text",
  canonical: i === 10 ? ids[0] : null,
  samples: i === 9 ? 3 : i >= 10 ? 0 : 288 - i * 21,
  state: ["low", "alias", "unsupported"][i - 9] ?? "ready",
}));
const stamp = "2026-12-16T08:35:00Z";
const records = ids.slice(0, 5).map((model, i) => {
  const observed_at = new Date(Date.parse(stamp) - i * 3200000).toISOString();
  const scores = [model, ids[(i + 1) % 5], ids[(i + 2) % 5]].map((name, j) => ({
    name,
    percent: [68, 21, 11][j],
    gray: i === 2 && j === 0,
  }));
  return {
    id: String(i + 1).repeat(32),
    phase: "final",
    source: "live",
    client: "codex",
    observed_at,
    updated_at: observed_at,
    timing: { ttft_ms: [510, 870, 720, 470, 680][i], network_ms: 40 + 6*i, total_ms: [5300, 6100, 4400, 4900, 3200][i] },
    drift: { score: [.12, .18, .33, .14, .24][i] },
    tools: [],
    features: { length_chars: 620 + 31*i },
    metadata: {
      configured_model: model,
      reasoning_effort: "high",
      output_tokens: 489,
    },
    inference: { status: "insufficient" },
    behavior_summary: {
      source: "inferred",
      candidate_count: 3,
      models: scores,
    },
    catalog_shares: Object.fromEntries(
      scores.map((s) => [s.name, s.percent / 100]),
    ),
    model_summary: { source: "inferred", candidate_count: 3, models: scores },
    ...(i === 2
      ? { catalog_scope: { reason: "ambiguous" } }
      : { response_model: model }),
  };
});
const config = {
  ready: true,
  busy: false,
  enabled: false,
  auto: false,
  digital: true,
  tokenizer: true,
  screening: false,
  traceone: false,
  used: 0,
  limit: 1,
  remaining: 1,
};
const settings = {
  retention_days: 90,
  monitor_enabled: true,
  capture_enabled: true,
  recovery_enabled: true,
  codex_enabled: true,
  features_enabled: true,
  receipts_enabled: true,
  rollouts_enabled: true,
  inference_enabled: true,
  probe_context_enabled: true,
  drift_enabled: true,
  reminders_enabled: true,
  desktop_reminders: true,
  reply_reminders: true,
  save_raw: false,
  store_vectors: false,
};
const installed = {
  windows: true,
  supported: true,
  supervised: true,
  startup: "installed",
  notifications: "installed",
  receipts: "installed",
  hook: "installed",
  terminal: "installed",
  connection: "listening",
  auto_retest: false,
};

export function fixtures(firstUse) {
  const enabled = !firstUse;
  return new Map(
    Object.entries({
      state: {
        settings: { ...settings, monitor_enabled: enabled },
        records: enabled ? records : [],
        changes: enabled ? records.slice(0, 3).map((r, i) => ({
          id: i, reply_id: r.id, observed_at: r.observed_at,
          kind: "reported_switch", evidence: { model: r.metadata.configured_model },
        })) : [],
        baselines: [],
        diagnostics: [],
        total: enabled ? records.length : 0,
        version: "demo",
      },
      "setup/options": enabled
        ? installed
        : {
            ...installed,
            supervised: false,
            startup: "absent",
            notifications: "absent",
            receipts: "absent",
            hook: "absent",
            terminal: "absent",
            connection: "unattached",
          },
      "codex-study": { groups: [], scores: [], trials: [] },
      "codex-monitor": {
        enabled,
        running: enabled,
        state: enabled ? "running" : "disabled",
        started_at: stamp,
        last_scan_at: enabled ? stamp : null,
        interval_seconds: 60,
        alerts: [],
        coverage: {
          threads: enabled ? 12 : 0,
          turns: enabled ? 48 : 0,
          background_turns: 0,
        },
        delivery: { mode: "windows_toast", available: true },
      },
      "model-inventory": { models, daily: { n: 48, hits: 35 } },
      catalog: { observations: [] },
      evaluations: [],
      updates: {
        repo: "StartraceApp/Startrace",
        current: "1.0.0",
        latest: null,
        automatic: false,
        state: "idle",
        managed: true,
        error: null,
        release_url: null,
      },
      inference: {
        mode: "basic",
        enhanced: false,
        reader: "missing",
        api_configured: false,
        api_model: ids[4],
        codex_model: ids[0],
        codex_models: ids.slice(0, 4),
      },
      "gray-lab/status": { enabled: false, ready: false, reason: "disabled", model: ids[0], remaining: 0, limit: 0, job: null },
      "gray-lab": {
        packs: [{
          id: "demo", version: "2026.12", published: stamp, target_model: ids[0],
          prompt: "1 + 1 = ?", questions: [{ id: "Q1", group: "control", question: "1 + 1 = ?" }],
        }],
        weekly: { automatic: false, updating: false },
      },
      "probes/web": { ready: true, job: null },
      probes: {
        config,
        bank: { version: "1.2", revision: "demo", models: ids.slice(0, 5), reference_count: 160, tokenizer_classes: 4 },
        jobs: [], backend_history: null,
      },
      "probes/station": {
        model: ids[0],
        config,
        costs: {
          digital: 3,
          traceone: 1,
          continuity: 5,
          tokenizer: 12,
          gray: 1,
          conversation: 3,
          tools: 3,
          route: 3,
        },
        extra_responses: { tools: 3 },
        trace_models: ids.slice(0, 5),
        gray_models: [ids[0]],
        gray_generic: true,
        continuity: {},
        jobs: [],
      },
      ...Object.fromEntries(records.map((r) => ["records/" + r.id, r])),
    }),
  );
}

export function enableFixture(data) {
  const setup = { ...installed, connection: "restart" };
  data.set("setup/options", setup);
  return {
    setup,
    settings,
    changed: ["startup", "notifications", "receipts", "hook", "terminal"],
    issues: {},
  };
}
