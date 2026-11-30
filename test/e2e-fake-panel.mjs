// End-to-end test of the MCP server + HTTP bridge, with a fake panel standing in for Illustrator.
// Runs in an isolated ILMCP_HOME, so it never touches a real Illustrator session.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

/* a saved document in a project folder (for memory, comments, skills) */
const project = join(home, "Client Work");
mkdirSync(project, { recursive: true });
const docPath = join(project, "Poster.ai");
writeFileSync(docPath, "");
let savedDoc = false;
const docRef = () => (savedDoc ? { name: "Poster.ai", path: docPath } : { name: "Untitled-1", path: null });
const locate = (list) => (list ?? []).map((c) => ({ id: c.id, found: "item", artboard: { index: 1, name: "Poster" }, point: { x: 320, y: 40 }, item: { id: "123", name: "Title", type: "text" }, box: { x: 100, y: 40, width: 220, height: 60 } }));

function engineReply(command, args) {
  if (command === "status") return { ok: true, result: { illustratorVersion: "30.8.2", openDocuments: [{ ...docRef(), active: true }] } };
  if (command === "doc_snapshot") return { ok: true, result: { illustratorVersion: "30.8.2", document: { ...docRef(), colorMode: "RGB" }, artboards: [{ index: 1, name: "Poster", width: 1080, height: 1350 }], layers: [{ name: "Art", items: 3 }], fonts: ["Inter Bold"], colors: ["#111111", "#FF5A00"], swatches: [], images: { linked: 0, embedded: 0, missing: [], files: [] }, counts: { items: 3 } } };
  if (command === "comment_target") return { ok: true, result: { document: docRef(), artboard: { index: 1, name: "Poster" }, point: { x: 320, y: 40 }, box: { x: 100, y: 40, width: 220, height: 60 }, item: { id: "123", name: "Title", type: "text" }, label: "Title", selection: 1 } };
  if (command === "comment_locate") return { ok: true, result: { document: docRef(), located: locate(args.comments) } };
  if (command === "comment_pins") return { ok: true, result: { document: docRef(), pins: (args.comments ?? []).length, located: locate(args.comments), visible: args.visible } };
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

  console.log("\nMemory, comments, skills");
  savedDoc = true;
  r = await client.callTool({ name: "project_memory", arguments: { operation: "set_brief", brief: { work: "Gig poster, A2", fonts: "Druk Wide, Inter" } } });
  const md = existsSync(join(project, ".claude", "CLAUDE.md")) ? readFileSync(join(project, ".claude", "CLAUDE.md"), "utf8") : "";
  check(!r.isError && /### Type of work\nGig poster, A2/.test(md) && /### Typography\nDruk Wide, Inter/.test(md), "set_brief writes the brief (loose section names like 'fonts' map to Typography)");
  check(/1080x1350/.test(md) && /Inter Bold/.test(md), "CLAUDE.md gets a document snapshot");
  check(/Plan mode is for direction/.test(md), "CLAUDE.md carries the plan-mode rule");
  const settings = JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8"));
  check(settings.permissions.allow.includes("mcp__illustrator") && !settings.permissions.ask, "new projects allow every Illustrator tool by default");
  check(existsSync(join(project, ".claude", "skills", "ae-handoff", "SKILL.md")) && existsSync(join(project, ".claude", "skills", "illustrator", "SKILL.md")), "skills are copied into .claude/skills");
  r = await client.callTool({ name: "project_memory", arguments: { operation: "add_note", text: "Client wants the date in orange" } });
  check(!r.isError && /- \d{4}-\d\d-\d\d: Client wants the date in orange/.test(readFileSync(join(project, ".claude", "CLAUDE.md"), "utf8")), "add_note appends a dated note");
  r = await client.callTool({ name: "project_memory", arguments: { operation: "update_profile", section: "dislikes", text: "drop shadows" } });
  check(!r.isError && /### Dislikes\n- drop shadows/.test(readFileSync(join(home, "profile.md"), "utf8")), "update_profile saves to the global artist profile");

  // async: the fake panel answers the CLI's Illustrator calls from this same process
  const cli = (...a) => new Promise((res) => execFile(process.execPath, [join(root, "dist", "index.js"), ...a], { env: { ...process.env, ILMCP_HOME: home }, encoding: "utf8" }, (e, stdout, stderr) => res({ stdout, stderr })));
  let c = await cli("comments", "add", "--text", "Make the title bigger", "--json");
  let cj = JSON.parse(c.stdout || "{}");
  if (!cj.ok) console.error(c.stdout, c.stderr);
  check(cj.ok && cj.result.comment.n === 1 && cj.result.comment.item.id === "123", "CLI: comments add pins a comment on the selection");
  check(existsSync(join(project, ".claude", "comments.json")), "comments are stored in .claude/comments.json next to the document");
  check(seen.some((q) => q.parsedCommand === "comment_pins" && q.args.comments.length === 1), "pins are drawn for open comments");
  r = await client.callTool({ name: "ai_status", arguments: {} });
  check(/Make the title bigger/.test(text(r)) && /Gig poster/.test(text(r)) && /drop shadows/.test(text(r)), "ai_status returns the brief, the profile and open comments");
  r = await client.callTool({ name: "list_comments", arguments: {} });
  const lc = JSON.parse(text(r));
  check(!r.isError && lc.open === 1 && lc.comments[0].item.box.width === 220, "list_comments returns targets with current bounds");
  r = await client.callTool({ name: "resolve_comment", arguments: { comment: "#1", summary: "Set the title in 120pt Druk Wide" } });
  const store = JSON.parse(readFileSync(join(project, ".claude", "comments.json"), "utf8")).documents["Poster.ai"];
  check(!r.isError && store.comments[0].status === "resolved" && store.comments[0].replies[0].author === "agent", "resolve_comment closes it with the agent's summary");
  check(seen.filter((q) => q.parsedCommand === "comment_pins").pop().args.comments.length === 0, "resolved comments lose their pin");
  r = await client.callTool({ name: "get_skill", arguments: {} });
  check(!r.isError && /ae-handoff/.test(text(r)) && /halftone/.test(text(r)), "get_skill lists the bundled skills");
  r = await client.callTool({ name: "get_skill", arguments: { name: "halftone" } });
  check(!r.isError && /Vector halftone/.test(text(r)), "get_skill returns a recipe");
  c = await cli("info", "--doc", docPath);
  cj = JSON.parse(c.stdout || "{}");
  check(cj.project?.dir === project && cj.permissions?.mode === "all" && cj.skills?.length >= 8, "CLI: info describes the project for the panel");

  console.log("\nLaunching agents");
  c = await cli("launch", "claude", "--doc", docPath, "--dry-run", "--here");
  check(/--allowedTools mcp__illustrator /.test(c.stdout) && /--settings/.test(c.stdout) && c.stdout.includes(project), "claude: all Illustrator tools allowed, activity hooks, in the document's folder");
  c = await cli("launch", "claude", "--doc", docPath, "--mode", "standard", "--dry-run", "--here");
  check(/mcp__illustrator__draw_shape/.test(c.stdout) && !/run_extendscript/.test(c.stdout), "standard mode keeps asking for scripts");
  c = await cli("launch", "claude", "--mode", "yolo", "--dry-run", "--here");
  check(/--permission-mode bypassPermissions/.test(c.stdout), "yolo mode bypasses permissions");
  c = await cli("launch", "opencode", "--doc", docPath, "--dry-run", "--here");
  check(/OPENCODE_CONFIG=/.test(c.stdout), "opencode gets its MCP config through OPENCODE_CONFIG");
  c = await cli("launch", "codex", "--dry-run", "--here");
  check(/mcp_servers\.illustrator\.command=/.test(c.stdout), "codex gets the server through -c mcp_servers");

  const hook = (event, input) => spawnSync(process.execPath, [join(root, "dist", "hook.js"), event], { input: JSON.stringify(input), env: { ...process.env, ILMCP_HOME: home }, encoding: "utf8" });
  let h = hook("SessionStart", { session_id: "s1", cwd: project });
  check(/artist profile/.test(h.stdout) && /drop shadows/.test(h.stdout), "SessionStart hook gives Claude the artist profile");
  hook("UserPromptSubmit", { session_id: "s1", permission_mode: "plan" });
  const sess = () => JSON.parse(readFileSync(join(home, "sessions", "s1.json"), "utf8"));
  check(sess().state === "planning", "hook: a prompt in plan mode -> planning");
  h = hook("UserPromptSubmit", { session_id: "s1", permission_mode: "default" });
  check(sess().state === "working" && h.stdout === "", "hook: a normal prompt -> working (and prints nothing)");
  hook("Stop", { session_id: "s1" });
  check(sess().state === "idle" && sess().finishedAt, "hook: stop -> idle, finished");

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
