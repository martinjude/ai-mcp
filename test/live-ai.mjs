// Live test: runs every tool against a real Illustrator (panel open), in a new throwaway document
// that is closed without saving at the end. Usage: npm run test:live  [-- --keep]  (--keep leaves the doc open)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const keep = process.argv.includes("--keep");
const out = mkdtempSync(join(tmpdir(), "ilmcp-live-"));
const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, "dist", "index.js")], stderr: "inherit" });
const client = new Client({ name: "live-test", version: "1.0.0" });

let failures = 0, docName = null;
const text = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;

async function step(label, name, args, verify) {
  const t0 = Date.now();
  let r, data = null;
  try {
    r = await client.callTool({ name, arguments: args });
    const t = text(r).replace(/^(WARNING:.*\n)+\n?/, "");
    try { data = JSON.parse(t); } catch { data = t; }
    const res = r.isError ? false : verify ? verify(data, r) : true;
    if (res === false || typeof res === "string") throw new Error(typeof res === "string" ? res : r.isError ? text(r) : "check failed");
    console.log(`  ✓ ${label} (${Date.now() - t0} ms)`);
    return data;
  } catch (e) {
    failures++;
    console.error(`  ✗ ${label}: ${e.message}\n      ${r ? text(r).slice(0, 600).replace(/\n/g, "\n      ") : ""}`);
    return data;
  }
}

async function expectError(label, name, args, re) {
  const r = await client.callTool({ name, arguments: args }).catch((e) => ({ isError: true, content: [{ type: "text", text: String(e) }] }));
  if (r.isError && re.test(text(r))) console.log(`  ✓ ${label}`);
  else { failures++; console.error(`  ✗ ${label}: expected an error matching ${re}, got: ${text(r).slice(0, 400)}`); }
}

try {
  await client.connect(transport);
  const st = await step("ai_status connected", "ai_status", {}, (d) => d.connected === true || `not connected: ${d.message} ${d.fix ?? ""}`);
  if (!st?.connected) throw new Error("Open the Illustrator MCP panel first.");

  console.log("\nDocument");
  const doc = await step("create_document 800x600 + background", "create_document", { width: 800, height: 600, background: "#F1F5F9", artboard_names: ["Main"] }, (d) => d.artboards[0].width === 800 && d.artboards[0].name === "Main");
  docName = doc?.document;
  await step("get_document", "get_document", {}, (d) => d.artboards.length === 1 && d.layers.length >= 1);

  console.log("\nShapes & coordinates (top-left origin, y down)");
  const rect = await step("rectangle at x40 y40 200x100", "draw_shape", { shape: "rectangle", x: 40, y: 40, width: 200, height: 100, fill: "#2563EB", name: "Rect" },
    (d) => near(d.bounds.x, 40) && near(d.bounds.y, 40) && near(d.bounds.width, 200) && near(d.bounds.height, 100) && d.fill === "#2563EB" || JSON.stringify(d.bounds));
  await step("circle centered [400,300] r50", "draw_shape", { shape: "circle", center: [400, 300], radius: 50, fill: "tomato", name: "Circle" },
    (d) => near(d.bounds.x, 350) && near(d.bounds.y, 250) && near(d.bounds.width, 100) || JSON.stringify(d.bounds));
  await step("star bounds top-left at [600,40]", "draw_shape", { shape: "star", x: 600, y: 40, radius: 60, fill: "gold", stroke: "#000", stroke_width: 2, name: "Star" },
    (d) => near(d.bounds.x, 599, 3) && near(d.bounds.y, 39, 3) || JSON.stringify(d.bounds));
  await step("rounded rectangle from units (mm)", "draw_shape", { shape: "rounded_rectangle", x: "10mm", y: 200, width: "50mm", height: 60, corner_radius: 12, fill: "#10B981", name: "Pill" },
    (d) => near(d.bounds.x, 28.35, 1) && near(d.bounds.width, 141.73, 1) || JSON.stringify(d.bounds));
  await step("line with stroke only", "draw_shape", { shape: "line", from: [50, 560], to: [750, 560], stroke: "#334155", stroke_width: 4, stroke_cap: "round", stroke_dash: "dashed", name: "Rule" },
    (d) => d.stroke === "#334155" && d.fill === "none" && near(d.bounds.width, 704, 2));
  await step("triangle + rotation", "draw_shape", { shape: "triangle", center: [120, 420], width: 100, height: 80, rotation: 15, fill: "purple", name: "Tri" });

  console.log("\nPaths");
  await step("smooth path through points", "draw_path", { points: [[50, 480], [200, 430], [350, 480], [500, 530]], smooth: true, stroke: "#0EA5E9", stroke_width: 6, name: "Wave" }, (d) => d.type === "path" && d.closed === false);
  await step("SVG path data with arc + hole -> compound", "draw_path", { svg_path: "M0 0 H100 V100 H0 Z M30 30 A20 20 0 1 0 70 70 A20 20 0 1 0 30 30 Z", offset_x: 650, offset_y: 400, scale: 1, fill: "#F97316", name: "Holed" },
    (d) => d.type === "compound_path" && near(d.bounds.x, 650) && near(d.bounds.y, 400) && near(d.bounds.width, 100) || JSON.stringify(d));
  await step("bezier handles {x, y, in, out}", "draw_path", { points: [{ x: 300, y: 150 }, { x: 400, y: 100, in: [360, 100], out: [440, 100] }, { x: 500, y: 150 }], stroke: "black", name: "Arch" });

  console.log("\nText");
  const title = await step("point text anchored top_center at [400,20]", "add_text", { text: "Hello Illustrator", x: 400, y: 20, anchor: "top_center", font: "Arial Bold", size: 40, color: "#0F172A", name: "Title" },
    (d) => near(d.bounds.x + d.bounds.width / 2, 400, 2) && near(d.bounds.y, 20, 2) || JSON.stringify(d.bounds));
  await step("area text with box_width", "add_text", { text: "A paragraph of text that wraps inside a box.\nSecond paragraph.", x: 40, y: 300, box_width: 220, size: 14, leading: 18, name: "Body" }, (d) => d.textKind === "area");
  await expectError("unknown font gives suggestions", "add_text", { text: "ZZQ", font: "Arail Bold" }, /FONT_NOT_FOUND[\s\S]*Arial/);
  await step("a failed command leaves nothing behind", "list_items", { type: "text", search: "ZZQ", recursive: true }, (d) => d.total === 0 || `${d.total} leftover item(s)`);
  await step("update_text find/replace + ranges", "update_text", { item: "Title", find: "Hello", replace: "Hi", ranges: [{ match: "Illustrator", color: "#E11D48" }] },
    (d) => /Hi Illustrator/.test(d.text) || d.text);
  await step("list_resources fonts 'arial'", "list_resources", { kind: "fonts", search: "arial", limit: 5 }, (d) => d.fonts.length > 0);

  console.log("\nStyle");
  await step("CSS linear gradient fill", "set_style", { items: ["Rect"], fill: "linear-gradient(180deg, #60A5FA, #1E3A8A)", stroke: "none" });
  const g = await step("get_item shows gradient + points", "get_item", { items: "Rect" }, (d) => typeof d.items[0].fill === "object" && d.items[0].fill.stops.length === 2 && d.items[0].points.length === 4 || JSON.stringify(d.items[0].fill));
  await step("opacity + blend mode", "set_style", { items: "Circle", opacity: 70, blend_mode: "multiply" }, (d) => d.items[0].opacity === 70 && d.items[0].blendMode === "multiply");
  await step("swatch create + use by name", "manage_swatches", { action: "create", name: "Brand Blue", color: "#1D4ED8" });
  await step("fill with swatch name", "set_style", { items: "Pill", fill: "Brand Blue" });
  await step("drop shadow effect", "apply_effect", { items: "Pill", effect: "drop_shadow", x_offset: 4, y_offset: 4, blur: 6, opacity: 40 });
  await step("round corners effect", "apply_effect", { items: "Tri", effect: "round_corners", radius: 8 });

  console.log("\nTransform & layout");
  await step("resize width 300 keeps proportions", "transform", { items: "Rect", width: 300 }, (d) => near(d.items[0].bounds.width, 300, 2) && near(d.items[0].bounds.height, 150, 2) || JSON.stringify(d.items[0].bounds));
  await step("move center to [400,300]", "transform", { items: "Rect", center: [400, 300] }, (d) => { const b = d.items[0].bounds; return near(b.x + b.width / 2, 400) && near(b.y + b.height / 2, 300) || JSON.stringify(b); });
  await step("rotate 30 clockwise keeps center", "transform", { items: "Rect", rotate: 30 }, (d) => { const b = d.items[0].bounds; return near(b.x + b.width / 2, 400, 2) && near(b.y + b.height / 2, 300, 2) || JSON.stringify(b); });
  await step("move by dx/dy", "transform", { items: "Circle", dx: 10, dy: -10 }, (d) => near(d.items[0].bounds.x, 360) && near(d.items[0].bounds.y, 240) || JSON.stringify(d.items[0].bounds));
  const dots = await step("duplicate x3 with offset", "item_operation", { operation: "duplicate", items: "Circle", offset: [0, 0], count: 3, name: "Dot" }, (d) => d.items.length === 3);
  await step("distribute horizontally, 20pt gaps", "align_distribute", { items: ["Dot 1", "Dot 2", "Dot 3"], distribute: "horizontal", spacing: 20 },
    (d) => { const xs = d.items.map((i) => i.bounds.x).sort((a, b) => a - b); return near(xs[1] - xs[0], 120) && near(xs[2] - xs[1], 120) || JSON.stringify(xs); });
  await step("align top", "align_distribute", { items: ["Dot 1", "Dot 2", "Dot 3"], align: "top" }, (d) => new Set(d.items.map((i) => Math.round(i.bounds.y))).size === 1);
  await step("center a single item on the artboard", "align_distribute", { items: "Star", align: "center" }, (d) => { const b = d.items[0].bounds; return near(b.x + b.width / 2, 400, 1) && near(b.y + b.height / 2, 300, 1) || JSON.stringify(b); });
  const grp = await step("group", "item_operation", { operation: "group", items: ["Dot 1", "Dot 2", "Dot 3"], name: "Dots" }, (d) => d.type === "group" && d.children === 3);
  await step("ungroup", "item_operation", { operation: "ungroup", items: "Dots" }, (d) => d.items.length === 3);
  await step("bring_to_front / send_to_back", "item_operation", { operation: "send_to_back", items: "Star" });
  await step("lock + unlock", "item_operation", { operation: "lock", items: "Star" });
  await expectError("locked items are refused with a hint", "transform", { items: "Star", dx: 5 }, /ITEM_LOCKED[\s\S]*unlock/);
  await step("unlock", "item_operation", { operation: "unlock", items: "Star" });

  console.log("\nCombine");
  await step("circle A", "draw_shape", { shape: "circle", center: [150, 150], radius: 40, fill: "#22C55E", name: "A" });
  await step("circle B", "draw_shape", { shape: "circle", center: [190, 150], radius: 40, fill: "#22C55E", name: "B" });
  await step("pathfinder unite", "pathfinder", { operation: "unite", items: ["A", "B"], name: "AB" }, (d) => d.items.length === 1 && near(d.items[0].bounds.width, 120, 2) || JSON.stringify(d.items.map((i) => [i.type, i.bounds])));
  await step("hole for minus_front", "draw_shape", { shape: "circle", center: [170, 150], radius: 15, fill: "black", name: "Hole" });
  await step("pathfinder minus_front", "pathfinder", { operation: "minus_front", items: ["AB", "Hole"] }, (d) => d.items.length === 1 && /compound_path|group/.test(d.items[0].type) || JSON.stringify(d.items.map((i) => i.type)));
  await step("mask shape", "draw_shape", { shape: "ellipse", x: 600, y: 200, width: 150, height: 90, fill: "white", name: "Mask" });
  await step("clipping mask (top item clips)", "item_operation", { operation: "clipping_mask", items: ["Mask", "Holed"], name: "Clipped" }, (d) => d.items[0].type === "clip_group");
  await step("outline text", "item_operation", { operation: "outline_text", items: "Body" }, (d) => d.items[0].type === "group");

  console.log("\nSVG import");
  await step("add_svg markup, fit width 120", "add_svg", { svg: "<svg viewBox='0 0 24 24'><path d='M12 21s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 5.65-7 10-7 10z' fill='#E11D48'/><circle cx='12' cy='5' r='2' fill='#111'/></svg>", center: [700, 100], width: 120, name: "Heart" },
    (d) => near(d.bounds.width, 120, 3) && near(d.bounds.x + d.bounds.width / 2, 700, 3) || JSON.stringify(d.bounds));

  console.log("\nStructure");
  await step("create layer", "manage_layers", { action: "create", name: "Text", position: "top" });
  await step("move item to layer", "item_operation", { operation: "move_to_layer", items: "Title", layer: "Text" }, (d) => d.items[0].layer === "Text");
  await step("add artboard", "manage_artboards", { action: "add", name: "Second", width: 400, height: 400, activate: false }, (d) => d.index === 2 && d.x === 840);
  await step("list artboards", "manage_artboards", { action: "list" }, (d) => d.artboards.length === 2);
  await step("list_items top-level", "list_items", { limit: 100 }, (d) => d.items.length > 5 && d.items.every((i) => i.id));
  await step("list_items filtered by type text", "list_items", { type: "text", recursive: true }, (d) => d.items.every((i) => i.type === "text"));
  await step("select_items by type", "select_items", { type: "shape" }, (d) => d.selected > 0);
  await step("menu_command deselectall", "menu_command", { command: "deselectall" }, (d) => d.selection.length === 0);
  await expectError("NOTHING_SELECTED error is helpful", "set_style", { fill: "red" }, /NOTHING_SELECTED[\s\S]*list_items/);
  await expectError("unknown item suggests names", "get_item", { items: "Titel" }, /ITEM_NOT_FOUND[\s\S]*Title/);

  console.log("\nLook & export");
  await step("capture_view artboard", "capture_view", { max_size: 512 }, (d, r) => r.content.some((c) => c.type === "image"));
  await step("capture_view items", "capture_view", { target: "items", items: ["Heart"] }, (d, r) => r.content.some((c) => c.type === "image"));
  await step("export png @2x", "export", { format: "png", path: join(out, "main.png"), scale: 2 }, (d) => existsSync(d.files[0].file) && statSync(d.files[0].file).size > 1000);
  await step("export svg", "export", { format: "svg", path: join(out, "main.svg") }, (d) => existsSync(d.files[0].file));
  await step("export pdf all artboards to a folder", "export", { format: "pdf", path: out + "/pdf/", artboards: "all" }, (d) => d.files.length === 2 && d.files.every((f) => existsSync(f.file)));
  await step("export jpg", "export", { format: "jpg", path: join(out, "main.jpg"), width: 400 }, (d) => existsSync(d.files[0].file));

  console.log("\nComments & memory");
  const cli = (...a) => new Promise((res) => execFile(process.execPath, [join(root, "dist", "index.js"), ...a], { encoding: "utf8" }, (e, stdout) => { try { res(JSON.parse(stdout)); } catch { res({ ok: false, error: { message: stdout || String(e) } }); } }));
  const pinLayer = "var L=null;for(var i=0;i<doc.layers.length;i++)if(doc.layers[i].name==='ILMCP Comments')L=doc.layers[i];";
  await step("select Rect", "select_items", { items: ["Rect"] });
  const added = await cli("comments", "add", "--text", "Live test: make it pop", "--json");
  if (added.ok && added.result.comment.item?.name === "Rect") console.log("  ✓ comments add pins a comment on the selected item");
  else { failures++; console.error("  ✗ comments add:", JSON.stringify(added).slice(0, 400)); }
  const n = added.ok ? added.result.comment.n : 1;
  await step("pin layer: locked, non-printing, one pin", "run_extendscript", { code: pinLayer + "return L ? [L.locked, L.printable, L.pageItems.length, L.pageItems[0].name] : null;" },
    (d) => (d.result && d.result[0] === true && d.result[1] === false && d.result[2] === 1 && /^#\d+: Live test/.test(d.result[3])) || JSON.stringify(d.result));
  await step("list_items ignores pins", "list_items", { search: "Live test" }, (d) => d.total === 0 || JSON.stringify(d.items));
  await step("get_document hides the pin layer", "get_document", {}, (d) => !d.layers.some((l) => l.name === "ILMCP Comments"));
  await step("move Rect 50pt right", "transform", { items: ["Rect"], dx: 50 });
  const synced = await cli("comments", "sync", "--json");
  if (!synced.ok) { failures++; console.error("  ✗ comments sync:", JSON.stringify(synced).slice(0, 300)); }
  await step("list_comments follows the moved item", "list_comments", {}, (d) => {
    const c = d.comments.find((x) => x.n === n);
    return (c && c.item.found && near(c.point.x, c.item.box.x + c.item.box.width)) || JSON.stringify(c);
  });
  await step("capture_view with pins (hidden during capture)", "capture_view", { max_size: 256 }, (d, r) => r.content.some((c) => c.type === "image"));
  await step("pins visible again after capture", "run_extendscript", { code: pinLayer + "return L ? L.visible : null;" }, (d) => d.result === true || JSON.stringify(d.result));
  await step("project_memory read (snapshot of an unsaved doc)", "project_memory", { operation: "read" }, (d) => !!d.document && d.brief === null);
  await step("resolve_comment removes the pin layer", "resolve_comment", { comment: n, summary: "live test done" }, (d) => d.comment.status === "resolved" && d.pins === 0);
  await step("no pin layer left", "run_extendscript", { code: pinLayer + "return L === null;" }, (d) => d.result === true);
  await cli("comments", "delete", String(n), "--json");

  console.log("\nUndo & scripting");
  const before = await step("count items", "run_extendscript", { code: "doc.pageItems.length" });
  await step("draw then undo", "draw_shape", { shape: "rectangle", x: 0, y: 0, width: 10, height: 10, name: "Temp" });
  await step("undo 1 step", "undo", {});
  await step("undo removed the item", "run_extendscript", { code: "doc.pageItems.length" }, (d) => d.result === before?.result || `before ${before?.result}, after ${d.result} (one tool call made several undo steps)`);
  await step("run_extendscript with return + log", "run_extendscript", { code: "log('hi', [1,2]); return toArtboard([doc.artboards[0].artboardRect[0], doc.artboards[0].artboardRect[1]]);" }, (d) => d.result[0] === 0 && d.result[1] === 0 && d.logs[0] === "hi [1,2]");
  await step("get_document final", "get_document", {});
  await expectError("refuses to close with unsaved changes", "document_file", { action: "close" }, /UNSAVED_CHANGES/);
} catch (e) {
  failures++;
  console.error(e.message);
} finally {
  if (docName && !keep) {
    const r = await client.callTool({ name: "document_file", arguments: { action: "close", document: docName, discard_changes: true } }).catch(() => null);
    console.log(r && !r.isError ? `\nClosed test document "${docName}" without saving.` : `\nCould not close "${docName}": ${r ? text(r) : "no reply"}`);
  }
  console.log(`Exports kept in ${out}`);
  await client.close().catch(() => {});
}
if (failures) { console.error(`\n${failures} live check(s) failed`); process.exit(1); }
console.log("\nAll live checks passed.");
rmSync(out, { recursive: true, force: true });
