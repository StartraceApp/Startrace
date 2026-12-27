import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { build } from "vite";

// Every pass gets a new build and evidence directory. Never serve or replace
// the dashboard used by the running monitor.
const base = resolve(process.env.DESIGN_OUTPUT || "test-results-design");
mkdirSync(base, { recursive: true });
const output = mkdtempSync(resolve(base, new Date().toISOString().replace(/[:.]/g, "-") + "-"));
const dist = resolve(output, "dist");
console.log("Visual verification:", output);
await build({ build: { outDir: dist, emptyOutDir: false } });
process.env.DESIGN_DIST = dist;
process.env.DESIGN_OUTPUT = output;
await import("./design-render.mjs");

const report = JSON.parse(readFileSync(resolve(output, "report.json"), "utf8"));
const gallery = ["# Startrace", "", "Browser " + report.browser, ""];
const names = new Set();
for (const shot of report.screenshots) {
  const image = readFileSync(resolve(output, shot.file));
  const hash = createHash("sha256").update(image).digest("hex");
  if (names.has(shot.file) || hash !== shot.sha256 || image.readUInt32BE(16) !== shot.width) {
    throw Error("Duplicate or invalid screenshot: " + shot.file);
  }
  names.add(shot.file);
  const label = [shot.scene, shot.width, shot.locale, shot.theme].join(" · ");
  gallery.push("## " + label, "", "![" + label + "](" + shot.file + ")", "");
}
writeFileSync(resolve(output, "review.md"), gallery.join("\n"));
console.log("Inspect the rendered screenshots:", resolve(output, "review.md"));
if (!names.size || report.failures.length) process.exitCode = 1;
