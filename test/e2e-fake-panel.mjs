// End-to-end test of the MCP server + HTTP bridge, with a fake panel standing in for Illustrator.
// Runs in an isolated ILMCP_HOME, so it never touches a real Illustrator session.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = mkdtempSync(join(tmpdir(), "ilmcp-test-"));
let failures = 0;
const check = (cond, label) => { if (cond) console.log(`  ✓ ${label}`); else { failures++; console.error(`  ✗ ${label}`); } };
const text = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

/* ---------------- fake panel ---------------- */
const seen = [];
const TOKEN = "t0ken".repeat(8);
let server = null, beatTimer = null, port = null;
const writeJson = (file, obj) => { writeFileSync(file + ".tmp", JSON.stringify(obj)); renameSync(file + ".tmp", file); };
const beat = () => writeJson(join(home, "panel.json"), { protocol: 1, panelVersion: "0.1.0", illustratorVersion: "30.8.2", port, token: TOKEN, running: true, time: Date.now(), startedAt: Date.now(), processed: seen.length, errors: 0, busy: null, document: "Untitled-1" });

function engineReply(command, args) {
  if (command === "status") return { ok: true, result: { illustratorVersion: "30.8.2", openDocuments: [{ name: "Untitled-1", active: true }] } };
  if (command === "get_item") return { ok: false, error: { code: "ITEM_NOT_FOUND", message: "No item named or with id 'Titel'.", hint: "Did you mean: Title? Call list_items to see item ids and names." } };
  if (command === "capture") {
    const png = new PNG({ width: 400, height: 200 });
    for (let i = 0; i < png.data.length; i += 4) { png.data[i] = 255; png.data[i + 3] = (i / 4) % 400 < 200 ? 255 : 0; }
    writeFileSync(args.output_path, PNG.sync.write(png));
    return { ok: true, result: { path: args.output_path, target: "artboard 1 'Artboard 1'", box: { x: 0, y: 0, width: 400, height: 200 } } };
  }
  if (command === "import_svg") return { ok: true, result: { id: "77", type: "group", svgOnDisk: existsSync(args.path) ? readFileSync(args.path, "utf8") : null } };
  if (command === "update_text") return { ok: true, result: { id: "5", warnings: ["The text no longer fits in its box (overset)."] } };
  return { ok: true, result: { echo: command, args } };
}

function startFakePanel() {
  server = http.createServer((req, res) => {
    const reply = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.headers["x-ilmcp-token"] !== TOKEN) return reply(401, { ok: false, error: { code: "BAD_TOKEN", message: "bad token" } });
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const msg = JSON.parse(body);
      const m = msg.script.match(/ILMCPLib\.run\(("(?:[^"\\]|\\.)*"), ([\s\S]*)\);\n\}\)\(\);$/);
      const command = JSON.parse(m[1]), args = JSON.parse(m[2]);
      seen.push({ ...msg, args, parsedCommand: command });
      if (!existsSync(join(home, "engine", msg.engineVersion + ".jsx"))) return reply(200, { ok: true, raw: "ILMCP_LOAD_ERROR no engine file" });
      reply(200, { ok: true, raw: JSON.stringify(engineReply(command, args)) });
    });
  });
  return new Promise((res) => server.listen(0, "127.0.0.1", () => { port = server.address().port; beat(); beatTimer = setInterval(beat, 500); res(); }));
}

/* ---------------- client ---------------- */
const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, "dist", "index.js")], env: { ...process.env, ILMCP_HOME: home }, stderr: "inherit" });
const client = new Client({ name: "e2e-test", version: "1.0.0" });

try {
  await client.connect(transport);
  console.log("MCP server");
  check(/Illustrator/.test(client.getInstructions() ?? ""), "sends instructions");
  const { tools } = await client.listTools();
  check(tools.length >= 25, `lists ${tools.length} tools`);
  const shape = tools.find((t) => t.name === "draw_shape");
  check(shape && shape.inputSchema.properties.fill && shape.inputSchema.required.includes("shape"), "draw_shape schema has fill + required shape");
  const resources = await client.listResources();
  check(resources.resources.some((r) => r.uri === "illustrator-mcp://guide"), "exposes the guide resource");

  console.log("\nWithout Illustrator");
  let r = await client.callTool({ name: "ai_status", arguments: {} });
  check(!r.isError && /"connected": false/.test(text(r)) && /Window > Extensions > Illustrator MCP/.test(text(r)), "ai_status explains how to connect");
  const t0 = Date.now();
  r = await client.callTool({ name: "list_items", arguments: {} });
  check(r.isError && /NOT_CONNECTED/.test(text(r)) && Date.now() - t0 < 1000, "tools fail fast with NOT_CONNECTED");

  console.log("\nWith the (fake) panel");
  await startFakePanel();
  r = await client.callTool({ name: "ai_status", arguments: {} });
  check(!r.isError && /"connected": true/.test(text(r)) && /y grows DOWN/.test(text(r)), "ai_status connected, states the coordinate conventions");
  const presence = readdirSync(join(home, "servers")).map((f) => JSON.parse(readFileSync(join(home, "servers", f), "utf8")));
  check(presence.some((p) => p.client === "e2e-test"), "server advertises the MCP client name to the panel");
  check(seen.length && seen[0].client === "e2e-test" && /^[0-9a-f]{12}$/.test(seen[0].engineVersion), "requests carry client name and engine version");

  r = await client.callTool({ name: "draw_shape", arguments: { shape: "rectangle", x: "40", width: 300, height: "10mm", opacity: "50", fill: "#2563EB" } });
  const ds = seen.find((q) => q.parsedCommand === "draw_shape");
  check(!r.isError && ds.args.x === 40 && ds.args.opacity === 50 && ds.args.height === "10mm", "lenient args: numeric strings coerced, unit strings kept");
  check(!("stroke" in ds.args), "undefined args are not sent");

  r = await client.callTool({ name: "draw_path", arguments: { points: "[[0,0],[100,50],[200,0]]", smooth: "true" } });
  const dp = seen.find((q) => q.parsedCommand === "draw_path");
  check(!r.isError && Array.isArray(dp.args.points) && dp.args.points.length === 3 && dp.args.smooth === true, "points given as a JSON string are parsed");

  r = await client.callTool({ name: "set_style", arguments: { items: '["12","13"]', fill: '{"type":"linear","angle":90,"stops":["#f00","#00f"]}' } });
  const ss = seen.find((q) => q.parsedCommand === "set_style");
  check(!r.isError && Array.isArray(ss.args.items) && ss.args.fill.stops.length === 2, "items array and gradient object given as JSON strings");

  r = await client.callTool({ name: "transform", arguments: { items: "Logo", anchor: "Top Center", x: 960, y: 40 } });
  const tr = seen.find((q) => q.parsedCommand === "transform");
  check(!r.isError && tr.args.anchor === "top_center", "anchor aliases normalized ('Top Center' -> top_center)");

  r = await client.callTool({ name: "add_text", arguments: { text: "Café — ünïcode ✓\nline 2", x: 10, y: 10 } });
  const at = seen.find((q) => q.parsedCommand === "add_text");
  check(!r.isError && at.args.text === "Café — ünïcode ✓\nline 2" && !/[^\x00-\x7f]/.test(at.script), "unicode text reaches the engine; the script itself is pure ASCII");

  r = await client.callTool({ name: "update_text", arguments: { item: "Body", text: "x" } });
  check(!r.isError && text(r).startsWith("WARNING: The text no longer fits"), "engine warnings are surfaced first");

  r = await client.callTool({ name: "get_item", arguments: { items: "Titel" } });
  check(r.isError && /ITEM_NOT_FOUND/.test(text(r)) && /Did you mean: Title/.test(text(r)), "engine errors keep code + hint");

  r = await client.callTool({ name: "add_svg", arguments: { svg: "<svg viewBox='0 0 10 10'><circle cx='5' cy='5' r='4'/></svg>", center: [100, 100] } });
  const svgOut = JSON.parse(text(r));
  check(!r.isError && /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svgOut.svgOnDisk ?? ""), "add_svg writes a temp file and adds a missing xmlns");
  check(readdirSync(join(home, "captures")).filter((f) => f.endsWith(".svg")).length === 0, "temp SVG is cleaned up");

  r = await client.callTool({ name: "capture_view", arguments: { max_size: 200 } });
  const img = r.content.find((c) => c.type === "image");
  const decoded = img && PNG.sync.read(Buffer.from(img.data, "base64"));
  check(!r.isError && decoded && decoded.width === 200 && decoded.height === 100, "capture_view returns a downscaled image");
  check(decoded && decoded.data[(50 * 200 + 150) * 4 + 1] === 255 && decoded.data[(50 * 200 + 150) * 4 + 3] === 255, "transparent areas are flattened onto white");
  check(readdirSync(join(home, "captures")).length === 0, "capture files are cleaned up");

  // panel restarted with a new token -> the server must pick it up from panel.json
  writeJson(join(home, "panel.json"), { ...JSON.parse(readFileSync(join(home, "panel.json"), "utf8")), running: false, time: Date.now() });
  clearInterval(beatTimer);
  r = await client.callTool({ name: "list_items", arguments: {} });
  check(r.isError && /stopped/.test(text(r)) && /Start/.test(text(r)), "a stopped panel is reported with a fix");
} catch (e) {
  failures++;
  console.error(e);
} finally {
  clearInterval(beatTimer);
  server?.close();
  await client.close().catch(() => {});
  rmSync(home, { recursive: true, force: true });
}

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("\nAll end-to-end checks passed.");
