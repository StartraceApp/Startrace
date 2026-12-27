// Static rules shared by the checkout and the offline Windows source bundle.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import ts from "typescript";

const tokens = "web/src/tokens.css";
const boundaries = {
  media: { width: [480, 640, 800, 1024, 1366, 1920], height: [740, 810] },
  container: { width: [400, 480, 520, 680, 800, 900] },
};
const size =
  /^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|flex(?:-basis)?|grid(?:-(?:template|auto)(?:-columns|-rows)?)?|column-width|columns)$/;
const spacing =
  /^(?:(?:scroll-)?(?:margin|padding)(?:-.+)?|(?:grid-)?(?:row-|column-)?gap|inset(?:-.+)?|top|right|bottom|left|translate|transform|text-indent|border-spacing|outline-offset)$/;
const text = /^(?:font|font-size|letter-spacing|word-spacing|line-height)$/;
const radius = /^border(?:-[\w-]+)?-radius$/;
const measured = (p) =>
  p.startsWith("--") || size.test(p) || spacing.test(p) || text.test(p) || radius.test(p);
const lengths = /(?<![\w.#-])([+-]?(?:\d*\.?\d+)(?:e[+-]?\d+)?)(%|[a-z]+)(?![\w-])/gi;
const units =
  /^(?:px|pt|pc|cm|mm|in|q|r?(?:em|ex|cap|ic|lh|ch)|[sdl]?v(?:h|w|b|i|min|max)|cq(?:h|w|b|i|min|max)|fr|%)$/i;
const blanks = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

function invalidMeasure(p, value) {
  const custom = p.startsWith("--");
  if (custom && Number(value)) return value;
  if (custom && /^(?:color-mix|rgb|hsl|oklch|oklab|color)\(/i.test(value))
    value = value.replace(/[\d.]+%/g, "");
  for (const [raw, number, suffix] of value.matchAll(lengths)) {
    const n = Number(number),
      unit = suffix.toLowerCase();
    if (!n || !units.test(unit)) continue;
    if (unit === "%") {
      if (size.test(p) || /^(?:inset(?:-.+)?|left|top|right|bottom|translate|transform)$/.test(p)) continue;
      if (radius.test(p) && n === 50) continue;
      if ((p === "font-size" || p === "font") && n === 100) continue;
    }
    if (unit === "fr" && p.startsWith("grid")) continue;
    if (size.test(p)) {
      if (unit === "ch") continue;
      if (unit === "em" && n === 1 && /^(width|height|inline-size|block-size)$/.test(p)) continue;
      if (n > 0 && n <= 100 && /^(?:(?:min|max)-)?(?:width|height)$/.test(p) && /^[sdl]?v[wh]$/.test(unit))
        continue;
    }
    return raw;
  }
  // A line-height following the slash in a font shorthand can be unitless.
  // Strip balanced functions first so calc(var(--x) / 2) isn't misread.
  if (text.test(p)) {
    let flat = value;
    while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, "");
    const leading = p === "font" ? flat.split("/")[1] : p === "line-height" ? flat : "";
    if (Number.parseFloat(leading)) return leading.trim();
    if (p === "line-height" && /[1-9]/.test(value) && !/\bvar\(/i.test(value)) return value;
    if (
      (p === "font" || p === "font-size") &&
      /\b(?:xx?-?small|small|medium|large|xx?-?large|larger|smaller)\b/i.test(flat)
    )
      return flat;
  }
  return null;
}

function checkQuery(name, params, error) {
  if (!Object.hasOwn(boundaries, name)) return;
  const rules = boundaries[name];
  if (name === "container" && !params.startsWith("(")) {
    if (!/^toolbar\s+\(\s*width\s*<\s*(20|50|64)em\s*\)$/.test(params))
      error("@container " + params + " 未配置的命名容器断点");
    return;
  }
  const rest = params
    .replace(blanks, " ")
    .replace(/\(\s*(?:min|max)-height\s*:\s*(\d+)px\s*\)/gi, (whole, n) =>
      rules.height?.includes(Number(n)) ? "" : whole,
    )
    .replace(/\(\s*(width|height)\s*(<=|<|>=)\s*(\d+)px\s*\)/gi, (whole, axis, op, n) =>
      (op !== "<=" || name === "container") && rules[axis.toLowerCase()]?.includes(Number(n)) ? "" : whole,
    );
  if (/\b(?:width|height|inline-size|block-size)\b/i.test(rest)) {
    error("@" + name + " " + params + " 请使用规定的范围断点");
  }
}

function css(source, offset, ctx) {
  let root;
  try {
    root = postcss.parse(source, { from: ctx.path });
  } catch (e) {
    ctx.error(offset + (e.input?.offset ?? 0), e.reason ?? e.message);
    return;
  }
  root.walkAtRules((a) => {
    if (a.name === "property") ctx.declare(a.params);
    checkQuery(a.name.toLowerCase(), a.params, (reason) =>
      ctx.error(offset + a.source.start.offset, reason),
    );
  });
  root.walkDecls((d) => {
    let p = d.prop;
    if (p === "initial-value" && d.parent.name === "property") p = d.parent.params;
    ctx.property(p, d.value, offset + d.source.start.offset);
  });
}

function html(source, ctx) {
  const pattern =
    /<!--[\s\S]*?-->|<style\b[^>]*>([\s\S]*?)<\/style\s*>|\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/dgi;
  for (const m of source.matchAll(pattern)) {
    if (m[1] != null) css(m[1], m.indices[1][0], ctx);
    if (m[2] != null) {
      const quoted = /^['"]/.test(m[2]);
      css(quoted ? m[2].slice(1, -1) : m[2], m.indices[2][0] + Number(quoted), ctx);
    }
  }
}

const kebab = (name) =>
  name.startsWith("--") ? name : name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

function script(source, ctx) {
  const file = ts.createSourceFile(ctx.path, source, ts.ScriptTarget.Latest, true);
  const bindings = new Map();
  function walk(node, visit) {
    visit(node);
    ts.forEachChild(node, (child) => walk(child, visit));
  }
  walk(file, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const key = n.name.text;
      bindings.set(key, bindings.has(key) ? null : n.initializer);
    }
  });
  // Only inspect actual style assignments, not chart options, SVG attributes or canvas geometry.
  function unwrap(n, depth = 0) {
    if (!n || depth > 12) return n;
    if (
      ts.isParenthesizedExpression(n) ||
      ts.isAsExpression(n) ||
      ts.isSatisfiesExpression(n) ||
      ts.isTypeAssertionExpression(n)
    )
      return unwrap(n.expression, depth + 1);
    if (ts.isIdentifier(n) && bindings.get(n.text)) return unwrap(bindings.get(n.text), depth + 1);
    return n;
  }
  function value(n, depth = 0) {
    if (!n || depth > 12) return null;
    n = unwrap(n);
    const sub = (x) => value(x, depth + 1);
    if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return n.text;
    if (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand)) return n.getText(file);
    if (ts.isTemplateExpression(n))
      return n.head.text + n.templateSpans.map((s) => (sub(s.expression) ?? "1") + s.literal.text).join("");
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return (sub(n.left) ?? "1") + (sub(n.right) ?? "1");
    if (ts.isCallExpression(n)) {
      const f = unwrap(n.expression);
      if (ts.isArrowFunction(f) && !ts.isBlock(f.body)) return sub(f.body);
    }
    return null;
  }
  function assignment(prop, n, depth = 0) {
    if (!n || depth > 12) return;
    const p = kebab(prop);
    const pos = n.getStart(file);
    n = unwrap(n);
    if (ts.isConditionalExpression(n)) {
      assignment(p, n.whenTrue, depth + 1);
      assignment(p, n.whenFalse, depth + 1);
      return;
    }
    if (n.kind === ts.SyntaxKind.NullKeyword || n.getText(file) === "undefined") return;
    const v = value(n);
    if (v != null) {
      if (p === "css-text") css(v, pos, ctx);
      else ctx.property(p, v, pos);
    }
    if (
      (v === null && (p === "css-text" || measured(p))) ||
      (v && Number(v) && measured(p) && !p.startsWith("--") && !["flex", "grid", "line-height"].includes(p))
    ) {
      ctx.error(pos, p + " 不能直接指定数值或未解析的动态尺寸");
    }
  }
  function style(n, depth = 0) {
    if (!n || depth > 12) return;
    n = unwrap(n);
    if (ts.isConditionalExpression(n)) {
      style(n.whenTrue, depth + 1);
      style(n.whenFalse, depth + 1);
    } else if (ts.isObjectLiteralExpression(n)) {
      for (const entry of n.properties) {
        if (ts.isSpreadAssignment(entry)) style(entry.expression, depth + 1);
        else if (ts.isShorthandPropertyAssignment(entry)) assignment(entry.name.text, entry.name);
        else if (ts.isPropertyAssignment(entry)) {
          const k = ts.isComputedPropertyName(entry.name) ? value(entry.name.expression) : entry.name.text;
          if (k == null) ctx.error(entry.getStart(file), "无法静态检查样式属性名");
          else assignment(k, entry.initializer);
        }
      }
    } else if (ts.isStringLiteralLike(n)) css(n.text, n.getStart(file) + 1, ctx);
    else if (n.kind !== ts.SyntaxKind.NullKeyword && n.getText(file) !== "undefined")
      ctx.error(n.getStart(file), "请使用可静态检查的 style 对象");
  }
  const isStyle = (n) => ts.isPropertyAccessExpression(n) && n.name.text === "style";
  walk(file, (n) => {
    if (ts.isJsxAttribute(n) && n.name.getText(file) === "style" && n.initializer)
      style(ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (isStyle(n.left)) assignment("cssText", n.right);
      if (ts.isPropertyAccessExpression(n.left) && isStyle(n.left.expression))
        assignment(n.left.name.text, n.right);
      if (ts.isElementAccessExpression(n.left) && isStyle(n.left.expression)) {
        const key = value(n.left.argumentExpression);
        if (key != null) assignment(key, n.right);
      }
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.arguments.length >= 2) {
      const method = n.expression.name.text;
      if (method === "setAttribute" && value(n.arguments[0]) === "style")
        assignment("cssText", n.arguments[1]);
      if (method === "setProperty" && isStyle(n.expression.expression)) {
        const key = value(n.arguments[0]);
        if (key == null) ctx.error(n.getStart(file), "无法静态检查样式属性名");
        else assignment(key, n.arguments[1]);
      }
    }
  });
}

// Names are collected before checking references. Popup styles see only shared tokens
// and extension definitions, never variables from an unrelated dashboard stylesheet.
export function checkFiles(files) {
  const errors = [],
    references = [];
  const spacingScale = new Set([2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 36, 40, 48, 52, 56]);
  const overrides = [];
  const shared = new Set(),
    web = new Set(),
    popup = new Set();
  for (const [path, source] of Object.entries(files)) {
    const scope = path.startsWith("extension/") ? popup : web;
    const atoms = path === tokens;
    function error(pos, reason) {
      const before = source.slice(0, pos);
      errors.push(
        path + ":" + before.split("\n").length + ":" + (pos - before.lastIndexOf("\n")) + " " + reason,
      );
    }
    function declare(name) {
      (atoms ? shared : scope).add(name);
    }
    function property(name, input, pos) {
      const p = name.startsWith("--") ? name : name.toLowerCase();
      const v = input.replace(blanks, " ").trim();
      for (const m of v.matchAll(/\bvar\(\s*(--[\w-]+)/gi))
        references.push({ name: m[1], scope, pos, error });
      if (p.startsWith("--")) {
        declare(p);
        if (atoms) {
          if (p.startsWith("--space-")) {
            const step = Number(p.slice("--space-".length));
            if (!spacingScale.has(step) || v !== step + "px") error(pos, "间距刻度不符合 DESIGN.md " + p);
          }
          return;
        }
        overrides.push({ name: p, pos, error });
      }
      if (!measured(p)) return;
      const invalid = invalidMeasure(p, v);
      if (invalid) error(pos, p + " 含未令牌化的尺寸 " + invalid);
    }
    const ctx = { path, error, declare, property };
    if (path.endsWith(".css")) css(source, 0, ctx);
    else if (path.endsWith(".html")) html(source, ctx);
    else if (/\.tsx?$/.test(path)) script(source, ctx);
  }
  for (const { name, pos, error } of overrides)
    if (shared.has(name)) error(pos, "共享变量只能在 tokens.css 中定义 " + name);
  for (const { name, scope, pos, error } of references)
    if (!shared.has(name) && !scope.has(name)) error(pos, "未定义的变量 " + name);
  return [...new Set(errors)];
}

export function readSources(root) {
  const files = {};
  function read(file) {
    files[file] = readFileSync(join(root, file), "utf8");
  }
  function collect(folder) {
    for (const item of readdirSync(join(root, folder), { withFileTypes: true })) {
      const path = folder + "/" + item.name;
      if (item.isDirectory()) collect(path);
      else if (item.isFile() && /\.(css|tsx?|html)$/.test(path)) read(path);
    }
  }
  collect("web/src");
  for (const path of ["web/index.html", "extension/public/popup.css", "extension/public/popup.html", "extension/src/popup.ts"])
    read(path);
  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const files = readSources(root);
  const errors = checkFiles(files);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else console.log("设计令牌和断点检查通过，共检查 " + Object.keys(files).length + " 个文件");
}
