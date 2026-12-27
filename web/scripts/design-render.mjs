import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { fixtures, enableFixture } from "./design-fixtures.mjs";
import { capturePopup } from "./design-popup.mjs";

// Run from web/. Playwright loads the production bundle without a server.
const dist = resolve(process.env.DESIGN_DIST || "dist");
const output = resolve(
  process.env.DESIGN_OUTPUT || "../output/playwright/design",
);
const origin = "http://127.0.0.1:49371"; // UI requires loopback. No port is opened.
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const programs = process.env["ProgramFiles(x86)"];
const edge =
  programs && resolve(programs, "Microsoft/Edge/Application/msedge.exe");
const assets = new Map([
  ["/", "index.html"],
  ["/amo-orbit.svg", "amo-orbit.svg"],
]);
for (const file of readdirSync(resolve(dist, "assets")))
  assets.set("/assets/" + file, "assets/" + file);
const report = {
  build: Object.fromEntries(
    [...assets.values()].map((file) => [
      file,
      sha(readFileSync(resolve(dist, file))),
    ]),
  ),
  screenshots: [],
  breakpoints: [],
  motion: [],
  failures: [],
};
const profiles = [
  [320, 720, "en", "dark"],
  [390, 844, "zh-CN", "light"],
  [768, 1024, "en", "light"],
  [1440, 900, "zh-CN", "dark"],
];
mkdirSync(resolve(output, "screenshots"), { recursive: true });

async function intercept(context, data, fail) {
  await context.routeWebSocket(/.*/, (ws) => {
    if (ws.url() !== origin.replace("http:", "ws:") + "/api/live") {
      fail("unexpected WebSocket");
      return ws.close();
    }
    ws.onMessage(() => ws.send(JSON.stringify({ changed: false })));
  });
  await context.route("**/*", async (route) => {
    const req = route.request();
    const { origin: host, pathname } = new URL(req.url());
    if (host === origin) {
      if (req.method() === "GET" && assets.has(pathname))
        return route.fulfill({ path: resolve(dist, assets.get(pathname)) });
      const name = pathname.slice(5);
      if (pathname === "/api/codex-monitor" && req.method() === "GET" && data.get(name) === null)
        return route.fulfill({ status: 503, json: { detail: "offline" } });
      if (
        pathname.startsWith("/api/") &&
        req.method() === "GET" &&
        data.has(name)
      )
        return route.fulfill({ json: await data.get(name) });
      if (pathname === "/api/timeline/behavior" && req.method() === "POST") {
        const batch = req.postDataJSON().ids.map(id => [id, data.get("records/" + id)?.model_summary]);
        return route.fulfill({ json: Object.fromEntries(batch) });
      }
      if (
        pathname === "/api/setup/recommended" &&
        req.method() === "POST" &&
        req.postDataJSON().confirm === true
      )
        return route.fulfill({ json: enableFixture(data) });
    }
    fail(
      host === origin
        ? "unexpected " + req.method() + " " + pathname
        : "external request",
    );
    return route.abort();
  });
}

// Inner table scrolling is intentional. The page and action groups must fit.
async function geometry({ home, primary, touch }) {
  await document.fonts.ready;
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
  const errors = [];
  const root = document.documentElement;
  const dialog = document.querySelector(".hook-guide[open]");
  if (dialog) {
    const bounds = dialog.getBoundingClientRect();
    if (bounds.width < Math.min(260, innerWidth - 40))
      errors.push("Hook guide too narrow: " + bounds.width);
    if (dialog.scrollWidth > dialog.clientWidth)
      errors.push("Hook guide has horizontal overflow");
    for (const item of dialog.querySelectorAll(".hg-head > *")) {
      const rect = item.getBoundingClientRect();
      if (
        rect.left < bounds.left ||
        rect.right > bounds.right ||
        rect.top < bounds.top ||
        rect.bottom > bounds.bottom
      )
        errors.push("Hook guide heading outside dialog");
    }
  }
  if (root.scrollWidth > root.clientWidth + 1)
    errors.push(
      "page exceeds viewport by " + (root.scrollWidth - root.clientWidth),
    );
  for (const selector of [
    ".mh-topbar",
    ".mh-nav",
    ".mh-actions",
    ".mh-heading",
    ".inventory-tools",
    ".qs-actions",
    ".hg-head",
    ".hg-bottom",
    ".pref-health",
    ".release-file",
    ".release-package",
    ".st-grid",
  ]) {
    for (const group of document.querySelectorAll(selector)) {
      const boxes = Array.from(group.children, (item) =>
        item.getBoundingClientRect(),
      ).filter((rect) => rect.width && rect.height);
      for (const [i, a] of boxes.entries()) {
        if (a.left < -1 || a.right > root.clientWidth + 1)
          errors.push(selector + " item outside viewport");
        for (const b of boxes.slice(0, i)) {
          if (
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
          )
            errors.push(selector + " overlap");
        }
      }
    }
  }
  // Grid cells can fit even when their text spills into adjacent controls.
  for (const item of document.querySelectorAll(
    ".mh-nav > *, .theme-picker label",
  )) {
    const box = item.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const parent = item.parentElement.getBoundingClientRect();
    const text = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (text.nextNode()) {
      const node = text.currentNode;
      if (!node.textContent.trim()) continue;
      range.selectNodeContents(node);
      if (
        [...range.getClientRects()].some(
          (line) =>
            line.width &&
            (line.left < Math.max(box.left, parent.left) - 1 ||
              line.right > Math.min(box.right, parent.right) + 1 ||
              line.top < Math.max(box.top, parent.top) - 1 ||
              line.bottom > Math.min(box.bottom, parent.bottom) + 1),
        )
      ) {
        errors.push("text exceeds control: " + node.textContent.trim());
      }
    }
  }
  const controls = [];
  for (const selector of [
    primary,
    ".mh-actions .mh-icon",
    ".theme-picker label",
    ".mh-nav > a",
    ".mh-stamp .mh-icon",
    ".release-offline summary",
    ".release-file input",
    ".release-digest textarea",
    ".release-confirm",
    ".release-package button",
  ]) {
    for (const action of document.querySelectorAll(selector)) {
      const box = action.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const { width, height } = box;
      controls.push({ selector, width, height });
      if (touch && (width < 44 || height < 44))
        errors.push(selector + " below 44px: " + width + " × " + height);
      // The primary action gets a Playwright scroll-and-hit check below.
      if (home) {
        const x = box.left + width / 2,
          y = box.top + height / 2;
        if (
          y >= 0 &&
          y < innerHeight &&
          !action.contains(document.elementFromPoint(x, y))
        )
          errors.push(selector + " obstructed");
      }
    }
  }
  const headline = document.querySelector(".mh-signal > span");
  if (headline && headline.clientHeight > 3.5 * parseFloat(getComputedStyle(headline).lineHeight))
    errors.push("Status wraps excessively");
  const title = document.querySelector(".match-main-title");
  return {
    controls,
    dialogWidth: dialog?.getBoundingClientRect().width,
    pageWidth: root.scrollWidth,
    pageHeight: root.scrollHeight,
    errors: [...new Set(errors)],
    rootFontSize: getComputedStyle(root).fontSize,
    titleFontSize: title ? getComputedStyle(title).fontSize : undefined,
  };
}

async function render(browser, [width, height, locale, theme], firstUse) {
  const touch = width <= 768;
  let scene = firstUse ? "first" : "home";
  const name = () => [scene, width, locale, theme].join("-");
  const fail = (error) =>
    report.failures.push({ scene: name(), error: String(error) });
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    locale,
    colorScheme: theme,
    reducedMotion: "reduce",
    serviceWorkers: "block",
    timezoneId: "Asia/Shanghai",
  });
  context.setDefaultTimeout(5000);
  try {
    const data = fixtures(firstUse);
    await intercept(context, data, fail);
    await context.addInitScript((lang) => {
      if (location.search === "?pair") localStorage.removeItem("amo");
      else localStorage.setItem("amo", "design-fixture");
      localStorage.setItem("amo.language", lang);
    }, locale);
    const page = await context.newPage();
    page.on("pageerror", (error) => fail(error.message));
    await page.clock.setFixedTime(new Date("2026-12-16T08:35:30Z"));
    const find = (selector) => page.locator(selector).first();
    const press = (selector) =>
      touch ? find(selector).tap() : find(selector).click();
    async function capture(ready, primary) {
      await expect(find(ready)).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator(".panel-connection")).toHaveCount(0);
      const metrics = await page.evaluate(geometry, {
        home: scene.startsWith("home"),
        primary,
        touch,
      });
      const file = "screenshots/" + name() + ".png";
      const bytes = await page.screenshot({
        path: resolve(output, file),
        animations: "disabled",
      });
      report.screenshots.push({
        file,
        width,
        height,
        locale,
        theme,
        touch,
        scene,
        sha256: sha(bytes),
        ...metrics,
      });
      metrics.errors.forEach(fail);
      // Verify hit testing after capturing the initial viewport. Never send a real action.
      if (touch) await find(primary).tap({ trial: true });
      else await find(primary).click({ trial: true });
    }
    await page.goto(origin + "/");
    if (firstUse) {
      await capture(".qs-copy", ".qs-start");
      scene = "hooks";
      await press(".qs-start");
      await capture(".hook-guide[open] .hg-item", ".hg-bottom button");
      await page.keyboard.press("Escape");
      await expect(page.locator(".hook-guide")).toHaveCount(0);
      return;
    }
    await expect(find(".mh-status")).toHaveAttribute("data-tone", "ready");
    await expect(find(".mh-history-table")).toContainText("gpt-6.3-astra");
    await capture(".match-list", ".go-reply");
    scene = "home-200";
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
      window.scrollTo(0, 0);
    });
    await capture(".match-list", ".go-reply");
    await page.evaluate(() =>
      document.documentElement.style.removeProperty("font-size"),
    );
    if (width === 320 || width === 1440) {
      for (const breakpoint of [480, 640, 800, 1024, 1366, 1920]) {
        for (const w of [breakpoint - 1, breakpoint]) {
          await page.setViewportSize({ width: w, height: 900 });
          await page.evaluate(() => window.scrollTo(0, 0));
          const result = await page.evaluate(geometry, {
            home: true,
            primary: ".go-reply",
            touch,
          });
          report.breakpoints.push({
            width: w,
            height: 900,
            theme,
            locale,
            touch,
            ...result,
          });
          for (const error of result.errors)
            report.failures.push({ scene: "home-" + w + "-" + locale, error });
        }
      }
      await page.setViewportSize({ width, height });
    }
    scene = "detail";
    await press(".go-reply");
    await capture(".reply-tools", ".reply-tools button");
    scene = "models";
    await page.goto(origin + "/#analysis-fingerprint");
    await expect(find(".inventory-scroll")).toContainText("gpt-6.3-astra");
    await capture(".inventory-scroll tbody tr", ".inventory-tools input");
    await find(".inventory-tools input").fill("6.3-astra");
    // Search includes aliases that point to the requested model.
    await expect(page.locator(".inventory-scroll tbody tr")).toHaveCount(2);
    await expect(find(".inventory-scroll")).toContainText("gpt-latest");
    scene = "settings";
    await press('.mh-actions a[href="#analysis-settings"]');
    await expect(find(".release-status")).toHaveAttribute("data-state", "idle");
    await capture(".probe-access", ".pref-health button[data-kind]");
    await expect(page.locator(".pref-health button[data-kind]")).toHaveCount(3);
    await press(".pref-health button[data-kind]");
    await expect(page.locator("#pref-monitor")).toBeFocused();
    await offlineUpdate(page, data, width, async (state, target, primary) => {
      scene = "offline-" + state;
      await find(target).evaluate(el => el.scrollIntoView({ block: "center" }));
      await capture(target, primary);
    });
    scene = "station";
    await press('.mh-nav a[href="#checkup"]');
    await expect(page.locator(".st-check")).toHaveCount(8);
    await capture(".st-estimate", ".st-cta");

    const pages = [
      ["knowledge", "gray-lab", ".lab-quick", ".lab-modes button"],
      ["digits", "checkup-digits", ".web-status", ".probe-manual-toggle"],
      ["queue", "checkup-queue", ".probe-budget", ".lab-modes button"],
      ["monitor", "analysis", ".study-switch", ".filters input"],
      ["diagnostics", "analysis-diagnostics", '.content[data-page="3"] .actions select', '.content .actions select'],
      ["performance", "analysis-performance", ".plot canvas", ".filters input"],
      ["events", "analysis-events", ".event", ".event"],
      ["timeline", "analysis-timeline", ".reply-timeline .link", ".reply-timeline .link"],
    ];
    for (const [key, hash, ready, primary] of pages) {
      scene = key;
      await page.goto(origin + "/#" + hash);
      await expect(find(ready)).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      await capture(ready, primary);
    }
    scene = "drawer";
    await press(".reply-timeline .link");
    await capture(".drawer .match-report", ".drawer .close");
    await page.keyboard.press("Escape");
    await expect(page.locator(".drawer")).toHaveCount(0);
    scene = "refresh-error-200";
    await page.goto(origin + "/?offline");
    const signal = find(".mh-signal");
    await expect(signal).toContainText("Codex");
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const snapshot = data.get("codex-monitor");
    data.set("codex-monitor", null);
    const refresh = find(".mh-stamp button");
    await refresh.press("Enter");
    await expect(signal).toHaveAttribute("data-refresh", "error");
    await capture(".mh-notice", ".mh-stamp button");
    expect(await signal.locator(".mh-feedback > span").evaluate(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.clientHeight <= 3 * parseFloat(getComputedStyle(el).lineHeight)
    )).toBe(true);
    data.set("codex-monitor", snapshot);
    await refresh.press("Space");
    await expect(signal).toHaveAttribute("data-refresh", "done");
    scene = "pair";
    await page.goto(origin + "/?pair");
    await capture(".pair-body form", ".pair-body input");
  } catch (error) {
    fail(error.message);
  } finally {
    await context.close();
  }
}

// Only generated bytes reach this mock. No live service, release or installer.
async function offlineUpdate(page, data, width, shot) {
  const panel = page.locator(".release-offline");
  const file = panel.locator('[type="file"]');
  const digest = panel.locator("textarea");
  const confirm = panel.locator('[type="checkbox"]');
  const submit = panel.locator("button");
  const problem = panel.getByRole("alert");
  const settings = page.locator(".release-settings");
  const bytes = Buffer.from("PK\u0003\u0004fixture");
  const zip = { name: "Startrace-Windows-x64-v1.0.1-patch.zip", mimeType: "application/zip", buffer: bytes };
  const hash = sha(bytes);
  const status = data.get("updates");
  // Chromium can omit File payloads from intercepted request data. Verify
  // the browser's actual fetch body as well as headers and URL on the route.
  await page.evaluate(expected => {
    const send = window.fetch;
    window.rawUploads = [];
    window.fetch = async (url, init) => {
      if (String(url).startsWith("/api/updates/offline?"))
        window.rawUploads.push(init.body instanceof File && await init.body.text() === expected);
      return send(url, init);
    };
  }, bytes.toString());
  let response = 422, release;
  const gate = new Promise(done => { release = done; });
  const posts = [];
  await page.route(origin + "/api/updates/offline**", async route => {
    const req = route.request();
    posts.push({
      binary: req.headers()["content-type"] === "application/octet-stream",
      authenticated: req.headers().authorization === "Bearer design-fixture",
      hash: new URL(req.url()).search === "?sha256=" + hash,
      method: req.method(),
    });
    if (response !== 200) return route.fulfill({ status: response, json: { detail: "synthetic" } });
    await gate;
    return route.fulfill({ json: { ...status, state: "installing", latest: "1.0.1" } });
  });
  await panel.locator("summary").press("Enter");
  await expect(submit).toBeDisabled();
  for (const invalid of [{ ...zip, name: "file.txt" }, { ...zip, buffer: Buffer.alloc(0) }]) {
    await file.setInputFiles(invalid);
    await expect(problem).toContainText("ZIP");
    await expect(digest).toBeDisabled();
  }
  // Exercise the byte limit without allocating a large file.
  await file.evaluate(input => {
    Object.defineProperty(input, "files", { configurable: true, value: [{ name: "large.zip", size: 256_000_001 }] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    delete input.files;
  });
  await expect(problem).toContainText("256 MB");
  await file.setInputFiles(zip);
  await digest.fill(hash.slice(1));
  await expect(problem).toContainText("64");
  await expect(confirm).toBeDisabled();
  await digest.fill(hash.toUpperCase());
  await confirm.check();
  await digest.fill("g".repeat(64));
  await expect(confirm).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await digest.fill(hash.toUpperCase());
  await expect(submit).toBeDisabled();
  await confirm.check();
  expect(posts).toHaveLength(0);
  await shot("ready", ".release-offline", ".release-package button");
  for (response of width === 1440 ? [400, 409, 413, 422] : [422]) {
    if (await submit.isDisabled()) await confirm.check();
    await submit.click();
    await expect(confirm).not.toBeChecked();
    await expect(problem).toContainText({
      400: "SHA-256", 409: /安装|install/, 413: "256 MB", 422: /校验失败|Verification failed/,
    }[response]);
  }
  await shot("rejected", ".release-offline", ".release-digest textarea");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await shot("error-200", ".release-package [role=alert]", ".release-digest textarea");
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await file.setInputFiles({ ...zip, name: "Startrace-Windows-x64-v1.0.1.zip" });
  await expect(digest).toHaveValue("");
  await expect(problem).toHaveCount(0);
  await digest.fill(hash.toUpperCase());
  await confirm.check();
  if (width === 1440) {
    response = 503;
    await submit.click();
    const alert = settings.getByRole("alert");
    await expect(alert).toContainText("暂时无法确认结果");
    await expect(file).toBeDisabled();
    await alert.getByRole("button").click();
    await expect(file).toBeEnabled();
    await expect(submit).toBeDisabled();
    await confirm.check();
  }
  response = 200;
  await submit.dblclick();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await expect(file).toBeDisabled();
  await expect(settings.locator(".actions button").first()).toBeDisabled();
  await shot("busy", ".release-offline", ".release-offline summary");
  if (width === 1440) {
    await page.route(origin + "/api/updates", route => route.fulfill({
      status: 503, json: { detail: "restarting" },
    }), { times: 1 });
    data.set("updates", { ...status, current: "1.0.1", state: "installed" });
  }
  release();
  await expect(settings.locator(".release-status")).toHaveAttribute("data-state", "installing");
  if (width === 1440) {
    await expect(settings.getByRole("alert")).toContainText("正在重新连接");
    await shot("reconnect", ".release-settings", ".release-settings [role=alert] button");
    await expect(settings.locator(".release-status")).toHaveAttribute("data-state", "installed");
    await expect(settings.getByRole("button", { name: "刷新页面" })).toBeVisible();
  }
  expect(posts).toHaveLength(width === 1440 ? 6 : 2);
  expect(await page.evaluate(() => window.rawUploads)).toEqual(posts.map(() => true));
  for (const post of posts) expect(post).toEqual({
    binary: true, authenticated: true, hash: true, method: "POST",
  });
  data.set("updates", { ...status, managed: false });
  await page.reload();
  await expect(settings.locator(".release-status")).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(settings.locator(".actions button")).toHaveCount(1);
  data.set("updates", status);
}

// Freeze real animations through the browser clock to inspect the middle frame.
// All business data, including the running checkup, stays in the intercepted map.
async function motionPass(browser, width, height) {
  const data = structuredClone(fixtures(false));
  const touch = width < 800, locale = "zh-CN";
  let scene = "startup";
  const fail = error => report.failures.push({ scene: scene + "-" + width, error: String(error) });
  const context = await browser.newContext({
    viewport: { width, height }, hasTouch: touch, locale, colorScheme: "light",
    reducedMotion: "no-preference", serviceWorkers: "block", timezoneId: "Asia/Shanghai",
  });
  context.setDefaultTimeout(6000);
  let release;
  try {
    await intercept(context, data, fail);
    await context.addInitScript(() => {
      localStorage.setItem("amo", "design-fixture");
      localStorage.setItem("amo.language", "zh-CN");
      localStorage.setItem("theme", "light");
      document.addEventListener("animationstart", e => {
        if (!["workbench-fold", "lab-deal", "island-open"].includes(e.animationName)) return;
        const effect = e.target.getAnimations().find(a => a.animationName === e.animationName);
        if (effect) {
          effect.pause();
          effect.currentTime = effect.effect.getTiming().duration * .32;
        }
      });
    });
    const page = await context.newPage();
    page.on("pageerror", e => fail(e.message));
    const click = selector => touch ? page.tap(selector) : page.click(selector);
    const resume = () => page.evaluate(() => {
      for (const a of document.getAnimations()) if (a.playState === "paused") a.finish();
    });
    const frame = async (name, theme = "light") => {
      if (name) await page.waitForFunction(id => document.getAnimations()
        .some(a => a.animationName === id && a.playState === "paused"), name);
      if (name === "workbench-fold") {
        for (const target of [".shade", ".drawer"])
          expect(await page.locator(target).evaluate(el => getComputedStyle(el).opacity)).toBe("1");
      }
      const file = "screenshots/" + [scene, width, locale, theme].join("-") + ".png";
      const bytes = await page.screenshot({ path: resolve(output, file) });
      report.screenshots.push({ file, scene, width, height, locale, theme, touch, sha256: sha(bytes) });
      await resume();
    };
    await page.goto(origin + "/");
    const art = page.locator(".match-panel canvas");
    await expect(art).toHaveAttribute("data-phase", "forming");
    await expect(art).toHaveAttribute("data-phase", "steady");

    scene = "island";
    const gate = new Promise(resolve => { release = resolve; });
    const snapshot = data.get("codex-monitor");
    data.set("codex-monitor", gate.then(() => snapshot));
    const signal = page.locator(".mh-signal");
    const startWidth = (await signal.boundingBox()).width;
    const refresh = page.locator(".mh-stamp button");
    expect(await refresh.evaluate(button => {
      button.click();
      return button.getAnimations().some(a => a.id === "startrace-press");
    })).toBe(true);
    await expect(refresh).toBeDisabled();
    await expect(signal).toHaveAttribute("data-refresh", "busy");
    await expect.poll(async () => (await signal.boundingBox()).width).toBeGreaterThan(startWidth);
    // Check the expanded label as well as the changing outline.
    await expect.poll(() => signal.locator(".mh-feedback").evaluate(label => {
      const copy = label.firstElementChild;
      return getComputedStyle(label).opacity === "1" && copy.scrollWidth <= copy.clientWidth;
    })).toBe(true);
    await frame("island-open");
    release();
    await expect(signal).toHaveAttribute("data-refresh", "done");
    await expect(refresh).toBeEnabled();

    scene = "dust";
    await click(".match-list li:nth-child(2) button");
    await expect(art).toHaveAttribute("data-phase", "dispersing");
    await expect(page.locator(".match-list button[aria-pressed=true]")).toHaveCount(1);
    await frame();
    await expect(art).toHaveAttribute("data-phase", "steady");
    scene = "mirror";
    const picker = page.locator(".theme-picker input");
    const supported = await page.evaluate(() => {
      if (!document.startViewTransition) return false;
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = callback => {
        const tr = start(callback);
        tr.ready.then(() => {
          for (const a of document.getAnimations()) {
            if (a.animationName === "theme-mirror" || a.effect.target.matches?.(".theme-fluid")) {
              a.pause();
              a.currentTime = a.effect.getTiming().duration * .28;
            }
          }
        }, () => {});
        document.startViewTransition = start;
        return tr;
      };
      return true;
    });
    if (touch) await picker.nth(2).tap();
    else await picker.nth(2).click();
    if (supported) {
      await page.waitForFunction(() => document.getAnimations().some(a =>
        a.playState === "paused" && a.effect.target.matches?.(".theme-fluid") &&
        a.transitionProperty === "transform"));
      await frame("theme-mirror", "dark");
    }
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-theme", "dark");
    await expect(page.locator(".theme-picker")).toHaveAttribute("data-mode", "dark");
    await expect(page.locator("[data-theme-changing]")).toHaveCount(0);
    await picker.evaluateAll(inputs => { for (const i of [0, 2, 0, 2]) inputs[i].click(); });
    await expect(page.locator("[data-theme-changing]")).toHaveCount(0);
    await expect(root).toHaveAttribute("data-theme", "dark");
    scene = "fold";
    await click('.mh-nav a[href="#analysis-timeline"]');
    await click(".reply-timeline .link");
    await frame("workbench-fold", "dark");
    await page.keyboard.press("Escape");
    await expect(page.locator(".drawer")).toHaveCount(0);

    scene = "progress";
    const station = data.get("probes/station");
    station.config.busy = true;
    station.jobs = [{
      id: "synthetic", created_at: data.get("state").records[0].observed_at,
      model: station.model, status: "running", calls: 2, input_tokens: 128, output_tokens: 124,
      items: ["digital"], maximum: 3, maximum_responses: 3,
      results: { digital: { status: "pending", calls: 2 } },
    }];
    await click('.mh-nav a[href="#checkup"]');
    const launch = page.locator(".st-launch");
    await expect(launch.locator(".st-meter")).toHaveAttribute("data-running", "true");
    await expect.poll(() => launch.evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("lab-rim");
    await frame("lab-deal", "dark");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => launch.evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
    await click('.mh-nav a[href="#codex-monitor"]');
    await expect(page.locator(".orbit-art")).toHaveAttribute("data-running", "false");
    await expect(art).toHaveAttribute("data-phase", "steady");
    await picker.nth(0).click();
    await expect(root).toHaveAttribute("data-theme", "light");
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    report.motion.push({ width, touch, mirror: supported, reduced: true,
      checks: ["formation", "press", "refresh", "dispersion", "rapid-theme", "fold", "stack", "rim", "reduced"],
    });
  } catch (error) {
    fail(error.message);
  } finally {
    release?.();
    await context.close();
  }
}

let browser;
try {
  browser = await chromium.launch({
    executablePath:
      process.env.AMO_BROWSER || (edge && existsSync(edge) ? edge : undefined),
    headless: true,
    args: [
      "--disable-background-networking",
      "--disable-sync",
      "--disable-component-update",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--proxy-server=http://offline.invalid:80",
      "--proxy-bypass-list=<-loopback>",
    ],
  });
  report.browser = browser.version();
  for (const profile of profiles) {
    await render(browser, profile, false);
    await render(browser, profile, true);
  }
  if (
    report.screenshots.length !== profiles.length * (19 + 4) + 1 ||
    report.breakpoints.length !== 24
  )
    report.failures.push({
      scene: "web",
      error: "Incomplete dashboard screenshots",
    });
  await motionPass(browser, 1440, 900);
  await motionPass(browser, 390, 844);
  const popup = await capturePopup(browser, output);
  report.screenshots.push(...popup);
  for (const shot of popup)
    for (const error of shot.errors)
      report.failures.push({ scene: shot.file, error });
  if (popup.length < 4)
    report.failures.push({
      scene: "popup",
      error: "Incomplete popup screenshots",
    });
} catch (error) {
  report.failures.push({ scene: "browser", error: error.message });
} finally {
  await browser?.close();
  writeFileSync(
    resolve(output, "report.json"),
    JSON.stringify(report, null, 2),
  );
}
if (report.failures.length) {
  console.error(report.failures.slice(0, 10));
  console.error(
    report.failures.length,
    "failures. See",
    resolve(output, "report.json"),
  );
  process.exitCode = 1;
}
console.log(report.screenshots.length, "screenshots in", output);
