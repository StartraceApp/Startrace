import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkFiles, readSources } from "./design-check.mjs";

const base = {
  "web/src/tokens.css": ":root{--gap:16px;--cap:12rem;--leading:1.45;--font:14px;--shape:10px}",
};
const check = (s, path = "web/src/test.css") => checkFiles({ ...base, [path]: s });
function rejects(css) {
  assert.ok(check(".item{" + css + "}").length, css);
}

test("literal measurements and shorthand bypasses", () => {
  for (const css of [
    "margin: 0 -12px auto",
    "padding-inline-start:.5rem",
    "margin-block: -1.5em",
    "inset-block: 0 2pt",
    "right:1ex",
    "gap:3vw",
    "row-gap:clamp(2px,1%,var(--gap))",
    "padding:calc(1rem - 2px)",
    "max-inline-size:calc(100% - 8px)",
    "border-end-start-radius:14px",
    "border-radius:25%",
    "font:italic 600 13px/1.2 system-ui",
    "font:600 var(--font)/1.35 sans-serif",
    "letter-spacing:-0.03em",
    "line-height:1.4",
    "line-height:18px",
    "font-size:8vw",
    "font-size:1cqi",
    "font-size:1em",
    "width:2em",
    "block-size:40dvw",
    "min-height:30cap",
    "flex:1 0 16rem",
    "grid: auto/1fr 4px",
    "grid-auto-rows:minmax(6px,auto)",
    "grid-template-columns:repeat(3,minmax(16em,1fr))",
    "transform:translateY(-2px)",
    "--private:2rem",
    "--private:calc(var(--gap) + 3px)",
    "--private:3vw",
    "width:var(--cap, 4em)",
    "margin:1E2PX",
    "max-width:140vw",
    "font-size:123%",
    "padding:3%",
    "margin-inline:2%",
    "font: italic 500 90% sans-serif",
    "line-height:calc(1.2)",
    "--hidden:7%",
    "--hidden:1.4",
  ])
    rejects(css);
  assert.ok(check("@property --x{syntax:'<length>';inherits:false;initial-value:3px}").length);
});

test("tokens, calculations, ratios and zero are valid", () => {
  const result = check(
    [
      "@property --theme-radius{syntax:'<length>';inherits:false;initial-value:0px}",
      ".icon{--theme-radius:0px;--alias:var(--shape);width:1em;height:1em;border-radius:50%}",
      ".panel{padding:0 var(--gap);margin:0 auto;inset:0;transform:translateX(-50%);",
      "height:100dvh;min-height:52svh;max-width:min(92vw, var(--cap));",
      "inline-size:36ch;grid-template-columns:repeat(2,minmax(0,1fr));",
      "gap:calc(var(--gap)/2);font:600 var(--font)/var(--leading) system-ui;",
      "line-height:inherit;letter-spacing:normal;transition:opacity 120ms;}",
      ".box{width:calc(100% - var(--gap));font:inherit;--bar:color-mix(in srgb,red 30%,blue);}",
      '.label::before{content:"var(--fake) 16px"} /* gap: 12px */',
    ].join("\n"),
  );
  assert.deepEqual(result, []);
});

test("breakpoints are directional and scoped to the right kind of query", () => {
  for (const query of [
    "@media (width >= 640px) and (height < 740px)",
    "@media (width < 480px)",
    "@media screen and (min-height: 810px)",
    "@media (max-height: 740px)",
    "@media (width >= 1366px)",
    "@media (prefers-reduced-motion: reduce)",
    "@container (width <= 520px)",
    "@container (width >= 680px)",
    "@container toolbar (width < 20em)",
    "@container toolbar (width < 50em)",
    "@container toolbar (width < 64em)",
  ])
    assert.deepEqual(check(query + "{}"), [], query);
  for (const query of [
    "@media (max-width: 640px)",
    "@media (width < 900px)",
    "@container (width >= 640px)",
    "@media (height < 480px)",
    "@media (max-height: 742px)",
    "@media (width < 40em)",
    "@media (width >= 640px) and (height < 601px)",
    "@container side (width > 400px)",
    "@media (width < calc(640px + 1px))",
    "@media (768px <= width)",
    "@container toolbar (width < 56em)",
    "@container toolbar (width >= 64em)",
    "@container side (width < 50em)",
    "@container toolbar (width < 520px)",
    "@container (width < 64em)",
    "@media (width < 64em)",
  ])
    assert.ok(check(query + "{}").length, query);
});

test("only token declarations are exempt, popup and dashboard see their own variables", () => {
  const errors = checkFiles({
    ...base,
    "web/src/tokens.css": ":root{--shared:10px} .oops{height:2px}",
    "web/src/a.css": ".item{\n  width:var(--wrong,var(--private));\n  gap:var(--shared)}",
    "web/src/b.css": ":root{--private:var(--shared)}",
    "extension/public/popup.css": ".item{gap:var(--private);padding:var(--shared)}",
  });
  assert.equal(errors.length, 3);
  assert.match(errors[1], /a\.css:2:3 .*--wrong/);
  assert.match(errors[2], /popup\.css:1:\d+ .*--private/);
  assert.ok(check(".bad{gap:4px}", "web/src/nested/tokens.css").length);
  assert.ok(check(".broken {gap: 2px").length);
});

test("TSX object aliases, spreads, assignments and interpolated sizes", () => {
  for (const s of [
    "<div style={{padding: 17}}/>",
    '<div style={{ borderRadius:"7px" }}/>',
    "const s={lineHeight:1.5}; <div style={{...s}}/>",
    '<div style={{ minWidth: on ? "100%" : "17rem" }}/>',
    "const s={gap:`${amount}px`}; <div style={s}/>",
    '<div style={{fontSize: n + "vw"}}/>',
    '<div style={{"--hidden":"6em"}}/>',
    '<div style={{["marginTop"]: "9px"}}/>',
    "<div style={{padding:danger}}/>",
    'node.style.setProperty("--fake", count + "px")',
    'node.style.left = "11px"',
    'node.style["gap"] = "8px"',
    'node.style.cssText="gap:1rem;"',
    'node.style.setProperty("--theme-origin","10px")',
    '<div style={{ fontSize: 123 + "%" }}/>',
    '<div style={{padding:"3%"}}/>',
    '<div style={{"--size": 123 + "%",fontSize:"var(--size)"}}/>',
    'node.setAttribute("style", "inset:11px")',
    'node.style = "padding:2rem"',
  ])
    assert.ok(check(s, "web/src/x.tsx").length, s);
  assert.ok(check('el.style.paddingLeft = "2px";', "web/src/nested/x.ts").length);
});

test("real data-driven bars, timing, and SVG remain valid", () => {
  assert.deepEqual(
    check(
      [
        'const position=(x:number)=> (x - min) / (max-min) * 100 + "%";',
        'const demo=<div style={{left:position(low),right:"calc(100% - " + position(high) + ")",',
        'height: val / peak * 100 + "%", animationDelay:i*0.026+"s",width:50+"%",',
        'margin:0, fontSize:"var(--font)", transform:"scaleX(" + score + ")"}}/>;',
        'const svg=<svg><circle r="14" cx="9"/></svg>; const draw={fontSize:13};',
      ].join("\n"),
      "web/src/views/monitor.tsx",
    ),
    [],
  );
  assert.ok(check('el.style.setProperty("--theme-reach", "10px")', "web/src/theme.tsx").length);
});

test("HTML inline and block styles are inspected with source locations", () => {
  const errors = check(
    '<!-- style="width:6px" -->\n<div style="padding:5px"></div>\n<style>.x{margin:4rem}</style>',
    "web/index.html",
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0], /html:2:/);
  assert.match(errors[1], /html:3:/);
  assert.ok(check("<i style='height:10px'/>", "extension/public/popup.html").length);
});

test("components cannot redefine shared tokens or extend the spacing scale", () => {
  assert.ok(check(".x{--gap:var(--cap)}").length);
  for (const declaration of ["--space-13:13px", "--space-8:9px"])
    assert.ok(checkFiles({ "web/src/tokens.css": ":root{" + declaration + "}" }).length);
  assert.ok(check('el.style.padding = "13px"', "extension/src/popup.ts").length);
});

test("the offline source bundle includes every entry point needed for checking", () => {
  const files = readSources(fileURLToPath(new URL("../../", import.meta.url)));
  for (const name of [
    "web/src/tokens.css",
    "web/src/main.tsx",
    "web/src/theme.tsx",
    "web/index.html",
    "extension/public/popup.css",
    "extension/public/popup.html",
    "extension/src/popup.ts",
  ])
    assert.ok(Object.hasOwn(files, name), name);
});
