// Static checks for the ExtendScript sources (ES3 engine inside Illustrator).
// - parses every file (and the assembled engine) as ECMAScript 3
// - flags APIs that don't exist in ExtendScript
// - requires ASCII-only source (ExtendScript may read files with the system encoding)
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as acorn from "acorn";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const libDir = join(root, "jsx", "lib");

const FORBIDDEN = [
  [/\bJSON\./, "JSON is not available in ExtendScript"],
  [/\.(forEach|map|filter|reduce|some|every|find|findIndex|includes)\(/, "Array ES5+ methods are not available"],
  [/\bObject\.(keys|assign|create|entries|values|freeze|defineProperty)\b/, "Object ES5+ statics are not available"],
  [/\.trim\(\)/, "String#trim is not available (use L.trim)"],
  [/\bArray\.isArray\b/, "Array.isArray is not available"],
  [/\bDate\.now\b/, "Date.now is not available"],
];

let failures = 0;
const fail = (file, msg) => { failures++; console.error(`✗ ${file}: ${msg}`); };

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\"'])\/\/.*$/gm, "$1");
}

function walk(node, fn) {
  if (!node || typeof node.type !== "string") return;
  fn(node);
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (Array.isArray(v)) v.forEach((c) => walk(c, fn));
    else if (v && typeof v.type === "string") walk(v, fn);
  }
}

function check(file, src, wrap) {
  const code = wrap ? `(function (L) {\n${src}\n})({});` : src;
  try {
    const ast = acorn.parse(code, { ecmaVersion: 3, allowReserved: false, sourceType: "script", preserveParens: true, locations: true });
    walk(ast, (n) => {
      // ExtendScript mis-evaluates `a ? b : c ? d : e`; the inner conditional must be parenthesized.
      if (n.type === "ConditionalExpression" && (n.alternate.type === "ConditionalExpression" || n.consequent.type === "ConditionalExpression")) {
        fail(file, `line ${n.loc.start.line - (wrap ? 1 : 0)}: nested ?: without parentheses (ExtendScript evaluates it wrongly)`);
      }
    });
  } catch (e) {
    const line = e.loc ? e.loc.line - (wrap ? 1 : 0) : "?";
    fail(file, `ES3 parse error at line ${line}: ${e.message}`);
  }
  const lines = stripComments(src).split("\n");
  lines.forEach((l, i) => {
    for (const [re, why] of FORBIDDEN) if (re.test(l)) fail(file, `line ${i + 1}: ${why}\n    ${l.trim()}`);
  });
  src.split("\n").forEach((l, i) => {
    if (/[^\x00-\x7F]/.test(l)) fail(file, `line ${i + 1}: non-ASCII character (use \\uXXXX escapes)`);
  });
}

const libFiles = readdirSync(libDir).filter((f) => f.endsWith(".jsx")).sort();
for (const f of libFiles) check(`lib/${f}`, readFileSync(join(libDir, f), "utf8"), true);

// Every tool backed by the engine must map to a registered command (needs `npm run build` first).
const engineSrc = libFiles.map((f) => readFileSync(join(libDir, f), "utf8")).join("\n");
const registered = new Set([...engineSrc.matchAll(/L\.register\("([a-z_]+)"/g)].map((m) => m[1]));
const distTools = join(root, "dist", "tools");
if (existsSync(distTools)) {
  const used = new Set(["status"]); // called by ai_status
  for (const f of readdirSync(distTools).filter((f) => f.endsWith(".js") && f !== "registry.js")) {
    const mod = await import(pathToFileURL(join(distTools, f)).href);
    for (const defs of Object.values(mod)) {
      if (!Array.isArray(defs)) continue;
      for (const d of defs) {
        if (!d || typeof d.name !== "string" || d.handler) continue;
        const cmd = d.command ?? d.name;
        used.add(cmd);
        if (!registered.has(cmd)) fail(`dist/tools/${f}`, `tool "${d.name}" calls unknown engine command "${cmd}"`);
      }
    }
  }
  for (const f of readdirSync(join(root, "src", "tools"))) {
    for (const m of readFileSync(join(root, "src", "tools", f), "utf8").matchAll(/call(?:<[^>]*>)?\("([a-z_]+)"/g)) used.add(m[1]);
  }
  for (const c of registered) if (!used.has(c)) fail("jsx/lib", `engine command "${c}" is not exposed by any tool`);
} else {
  console.warn("(dist/ missing: skipped tool/command cross-check; run npm run build)");
}

if (failures) {
  console.error(`\n${failures} problem(s) found.`);
  process.exit(1);
}
console.log(`✓ ExtendScript OK (${libFiles.length} engine files, ${registered.size} commands)`);
