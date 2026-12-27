import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import ts from "typescript";

// Load the real extension sources without building dist or contacting a worker.
export async function capturePopup(browser, output) {
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const [html, tokens, css, source] = await Promise.all([
    read("../../extension/public/popup.html"),
    read("../src/tokens.css"),
    read("../../extension/public/popup.css"),
    read("../../extension/src/popup.ts"),
  ]);
  const script = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const requiredTokens = [...new Set(Array.from(css.matchAll(/var\((--[\w-]+)/g), (m) => m[1]))];
  const documentHtml = html
    .replace('<link rel="stylesheet" href="popup.css" />', "")
    .replace('<script src="popup.js"></script>', "");
  const active = {
    paired: true,
    enabled: true,
    questions: true,
    last: {
      reported: "gpt-6.3-astra",
      status: "证据不足",
      fields: ["reported_model", "resolved_model_slug", "system_fingerprint"],
      time: "2026-03-18T09:30:00Z",
    },
  };
  const shots = [];
  await mkdir(join(output, "screenshots"), { recursive: true });
  for (const [scene, state, width, locale, theme] of [
    ["popup-pair", {}, 352, "zh-CN", "light"],
    ["popup", { paired: true }, 352, "zh-CN", "light"],
    ["popup-monitor", active, 352, "zh-CN", "light"],
    ["popup-monitor", active, 320, "en", "dark"],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 600 },
      locale,
      timezoneId: "UTC",
      serviceWorkers: "block",
    });
    const errors = [];
    try {
      page.on("pageerror", (err) => errors.push(err.message));
      await page.route("**/*", (route) => {
        errors.push("Unexpected popup request");
        return route.abort();
      });
      await page.setContent(documentHtml);
      await page.addStyleTag({ content: tokens + "\n" + css });
      await page.addScriptTag({
        content: `((chrome, AMO_API) => { ${script} })({
          runtime: { async sendMessage(message) {
            if (message.type !== "status") throw Error("Unexpected popup action");
            return ${JSON.stringify(state)};
          } },
          storage: { onChanged: { addListener() {} } },
        }, "about:blank#");`,
      });
      const stress = locale === "en";
      await page.evaluate(
        ({ theme, stress }) => {
          document.documentElement.dataset.theme = theme;
          // The shipped popup is Chinese. Only this fixture simulates longer English copy.
          if (stress) {
            document.documentElement.lang = "en";
            const labels = {
              state: "Monitoring replies and adjacent questions",
              last: "Latest · gpt-6.3-astra · Insufficient evidence · 18 Mar 2026, 09:30",
              fields: "Observed fields · reported_model, resolved_model_slug, system_fingerprint",
              disable: "Stop monitoring",
              dashboard: "Open local dashboard ↗",
              unpair: "Unpair",
            };
            for (const [id, text] of Object.entries(labels)) {
              document.getElementById(id).textContent = text;
            }
          }
        },
        { theme, stress },
      );
      const missing = await page.evaluate((names) => {
        const style = getComputedStyle(document.documentElement);
        return names.filter((name) => !style.getPropertyValue(name).trim());
      }, requiredTokens);
      if (missing.length) errors.push("Missing popup tokens " + missing.join(", "));
      for (const [id, expected] of Object.entries({
        pair: !state.paired,
        consent: !!state.paired && !state.enabled,
        disable: !!state.enabled,
        unpair: !!state.paired,
      })) {
        if ((await page.locator("#" + id).isVisible()) !== expected) {
          errors.push("Unexpected visibility for " + id);
        }
      }
      if (scene === "popup") {
        const consent = page.locator("#authorized");
        const enable = page.locator("#enable");
        if (await enable.isEnabled()) errors.push("Enabled without consent");
        await consent.check();
        if (await enable.isDisabled()) errors.push("Consent control is unresponsive");
        await consent.uncheck();
        if (await enable.isEnabled()) errors.push("Enabled after consent was removed");
      }
      const height = await page.evaluate(async () => {
        await document.fonts.ready;
        return Math.min(600, Math.ceil(document.body.getBoundingClientRect().height));
      });
      await page.setViewportSize({ width, height });
      const [pageWidth, pageHeight] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.scrollHeight,
      ]);
      if (pageWidth > width) errors.push("Popup horizontal overflow");
      const file = `screenshots/${scene}-${width}-${locale}-${theme}.png`;
      const png = await page.screenshot({ path: join(output, file), animations: "disabled" });
      const sha256 = createHash("sha256").update(png).digest("hex");
      shots.push({
        file,
        width,
        height,
        locale,
        theme,
        scene,
        sha256,
        pageWidth,
        pageHeight,
        errors,
        stress,
      });
    } finally {
      await page.close();
    }
  }
  return shots;
}
