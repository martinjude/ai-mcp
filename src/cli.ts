import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { connection, writeInstallInfo } from "./bridge.js";
import { claudeStatus, linkClaude, unlinkClaude } from "./clients.js";
import { getEngine } from "./engine.js";
import { detectAssistants, runLaunch } from "./launch.js";
import { asciiJson, bundledPanelVersion, EXTENSION_ID, manifestVersion, packageRoot, panelDir, paths, SERVER_NAME, SERVER_VERSION, serverSpec, writeConfig } from "./paths.js";
import {
  applyPermissionMode, BRIEF_SECTIONS, defaultPermissionMode, type PermissionMode, ensureContext, ensureDocContext, isPermissionMode, PERMISSION_HELP, PERMISSION_MODES,
  type ProjectTarget, PROFILE_SECTIONS, readBrief, readPermissionMode, readProfile, renderSections, targetForDir, targetForDoc, writeBrief, writeProfile,
} from "./project-context.js";
import { allSkills, createUserSkill, readProjectSettings, setSkillEnabled, syncSkills } from "./skills.js";
import { BAD, DOT, OK } from "./term.js";

/** CEP runtimes to enable unsigned panels for. Illustrator 2020-2027 use CSXS 9-12; later ones are covered ahead of time. */
const CSXS_VERSIONS = [9, 10, 11, 12, 13, 14, 15, 16];

function extensionsDir(): string {
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "Adobe", "CEP", "extensions");
  return join(homedir(), "Library", "Application Support", "Adobe", "CEP", "extensions");
}

const installedPath = () => join(extensionsDir(), EXTENSION_ID);

interface Installed {
  mode: "link" | "copy";
  version: string | null;
  target: string | null;
  /** For links: the folder the link points to exists. */
  targetExists: boolean;
  pointsHere: boolean;
}

function installedInfo(): Installed | null {
  const p = installedPath();
  let st;
  try { st = lstatSync(p); } catch { return null; }
  const link = st.isSymbolicLink();
  let target: string | null = null, targetExists = !link;
  if (link) {
    try { target = realpathSync(p); targetExists = true; } catch { target = readlinkSync(p); targetExists = false; }
  }
  let version: string | null = null;
  try { version = manifestVersion(readFileSync(join(p, "CSXS", "manifest.xml"), "utf8")); } catch { /* broken */ }
  return { mode: link ? "link" : "copy", version, target, targetExists, pointsHere: !!target && targetExists && target === realpathSync(panelDir) };
}

/** Every Illustrator install found (names only; one panel install serves all of them). */
export function findIllustrators(): string[] {
  const out: string[] = [];
  const scan = (base: string) => {
    if (!existsSync(base)) return;
    for (const d of readdirSync(base)) if (/^Adobe Illustrator/i.test(d)) out.push(d);
  };
  if (process.platform === "darwin") scan("/Applications");
  else if (process.platform === "win32") for (const pf of [process.env["ProgramFiles"], process.env["ProgramW6432"]].filter(Boolean) as string[]) scan(join(pf, "Adobe"));
  return [...new Set(out)].sort();
}

function debugModeStatus(): Record<number, boolean | null> {
  const out: Record<number, boolean | null> = {};
  for (const v of CSXS_VERSIONS) {
    try {
      const value = process.platform === "win32"
        ? execFileSync("reg", ["query", `HKCU\\Software\\Adobe\\CSXS.${v}`, "/v", "PlayerDebugMode"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
        : execFileSync("defaults", ["read", `com.adobe.CSXS.${v}`, "PlayerDebugMode"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      out[v] = /\b1\s*$/.test(value.trim());
    } catch {
      out[v] = false;
    }
  }
  return out;
}

function enableDebugMode(): string[] {
  const failed: string[] = [];
  for (const v of CSXS_VERSIONS) {
    try {
      if (process.platform === "win32") execFileSync("reg", ["add", `HKCU\\Software\\Adobe\\CSXS.${v}`, "/v", "PlayerDebugMode", "/t", "REG_SZ", "/d", "1", "/f"], { stdio: "ignore" });
      else execFileSync("defaults", ["write", `com.adobe.CSXS.${v}`, "PlayerDebugMode", "1"], { stdio: "ignore" });
    } catch {
      failed.push(`CSXS.${v}`);
    }
  }
  return failed;
}

/** node-pty ships its macOS helper without the execute bit; the embedded terminal needs it. */
export function fixPtyHelper(): boolean {
  const base = join(packageRoot, "node_modules", "node-pty", "prebuilds");
  let ok = true;
  try {
    for (const d of readdirSync(base)) {
      const helper = join(base, d, "spawn-helper");
      if (existsSync(helper)) try { chmodSync(helper, 0o755); } catch { ok = false; }
    }
  } catch { /* not installed (Windows/other) */ }
  return ok;
}

export function clientConfig(): string {
  const spec = serverSpec();
  return [
    "Claude Code (all folders):",
    `  illustrator-mcp link        (or: claude mcp add --scope user ${SERVER_NAME} -- "${spec.command}" "${spec.args[0]}")`,
    "",
    "Claude Desktop (Settings > Developer > Edit Config, claude_desktop_config.json):",
    JSON.stringify({ mcpServers: { [SERVER_NAME]: spec } }, null, 2).split("\n").map((l) => "  " + l).join("\n"),
    "",
    "Other MCP clients: stdio server, command above (also in " + paths.mcpConfig + ").",
    "Optional env vars: ILMCP_DISABLE=scripting,document (hide tool groups), ILMCP_READONLY=1 (inspection tools only).",
  ].join("\n");
}

const line = (ok: boolean | null, label: string, detail: string) => console.log(`  ${ok === null ? DOT : ok ? OK : BAD} ${label}: ${detail}`);

function cmdInstall(args: string[]) {
  const copy = args.includes("--copy");
  const bundled = bundledPanelVersion();
  const dest = installedPath();
  const before = installedInfo();
  writeInstallInfo();
  getEngine();
  console.log(`illustrator-mcp ${SERVER_VERSION} - installing the Illustrator MCP panel (v${bundled})\n`);

  mkdirSync(extensionsDir(), { recursive: true });
  if (before) {
    if (before.mode === "copy") {
      const mf = join(dest, "CSXS", "manifest.xml");
      if (!existsSync(mf) || !readFileSync(mf, "utf8").includes(EXTENSION_ID)) {
        console.log(`  ${BAD} ${dest} exists and is not this extension; remove it first.`);
        process.exitCode = 1;
        return;
      }
    }
    rmSync(dest, { recursive: true, force: true });
  }
  if (copy) {
    cpSync(panelDir, dest, { recursive: true });
    console.log(`  ${OK} Panel copied to ${dest}`);
    console.log("    (re-run install after updating this server to update the panel)");
  } else {
    symlinkSync(panelDir, dest, process.platform === "win32" ? "junction" : "dir");
    console.log(`  ${OK} Panel linked: ${dest} -> ${panelDir}`);
    console.log("    (updates to this folder reach Illustrator automatically; reopen the panel to load them)");
  }
  if (before?.mode === "link" && !before.targetExists) console.log(`    repaired: it pointed to ${before.target}, which no longer exists (folder renamed?)`);
  else if (before?.version && before.version !== bundled) console.log(`    updated from v${before.version}`);

  const failed = enableDebugMode();
  console.log(failed.length ? `  ${BAD} Could not enable unsigned panels for ${failed.join(", ")}` : `  ${OK} Unsigned panels enabled (PlayerDebugMode=1 for CSXS ${CSXS_VERSIONS[0]}-${CSXS_VERSIONS[CSXS_VERSIONS.length - 1]})`);
  console.log(fixPtyHelper() ? `  ${OK} Embedded terminal ready` : `  ${BAD} Could not make node-pty's spawn-helper executable (the Agent tab falls back to python3)`);

  const ais = findIllustrators();
  console.log(ais.length ? `  ${OK} Works with: ${ais.join(", ")} (and future versions)` : `  ${DOT} No Illustrator installation found in the default location (the panel still installs for any version).`);

  if (!args.includes("--no-link")) {
    console.log("");
    linkClaude({ log: (s) => console.log("  " + s) });
  }

  console.log("\nNext:");
  console.log(before ? "  1. In Illustrator, close and reopen Window > Extensions > Illustrator MCP." : "  1. Restart Illustrator (it only looks for new panels at launch).");
  console.log("  2. Open Window > Extensions > Illustrator MCP and dock it anywhere.");
  console.log("  3. Start an agent from the panel's Agent tab (Claude Code, Codex or opencode).");
}

function cmdUninstall() {
  const info = installedInfo();
  if (!info) { console.log("The Illustrator MCP panel is not installed."); return; }
  rmSync(installedPath(), { recursive: true, force: true });
  console.log(`Removed ${installedPath()}. Restart Illustrator to unload it.`);
}

function cmdDoctor() {
  const bundled = bundledPanelVersion();
  const engine = getEngine();
  const conn = connection();
  console.log(`illustrator-mcp ${SERVER_VERSION} doctor\n`);
  line(true, "Node", `${process.version} (${process.execPath})`);
  line(true, "Server", packageRoot);
  line(true, "Shared folder", paths.root);
  line(true, "Engine", `${engine.version} (hot-loaded by Illustrator on the next call)`);
  const ais = findIllustrators();
  line(ais.length > 0 ? true : null, "Illustrator", ais.length ? ais.join(", ") : "none found in the default location");
  const info = installedInfo();
  if (!info) line(false, "Panel", "not installed (run `illustrator-mcp install`)");
  else if (info.mode === "link") {
    line(info.pointsHere, "Panel", info.pointsHere ? `linked to this server (v${info.version})`
      : !info.targetExists ? `linked to ${info.target}, which no longer exists (renamed folder?). Run \`node ${join(packageRoot, "dist", "index.js")} install\``
      : `linked to another folder: ${info.target} (run \`illustrator-mcp install\` to point it here)`);
  } else line(info.version === bundled, "Panel", info.version === bundled ? `copied, v${info.version}` : `copied, v${info.version}; this server ships v${bundled} (run \`illustrator-mcp install\`)`);
  const dbg = debugModeStatus();
  const on = CSXS_VERSIONS.filter((v) => dbg[v]);
  line(on.length === CSXS_VERSIONS.length, "Unsigned panels (PlayerDebugMode)", on.length === CSXS_VERSIONS.length ? "enabled" : `enabled for CSXS ${on.join(", ") || "none"}; run \`illustrator-mcp install\``);
  try {
    const inst = JSON.parse(readFileSync(paths.installInfo, "utf8"));
    line(inst.serverPath === serverSpec().args[0], "install.json", inst.serverPath === serverSpec().args[0] ? "points to this server" : `points to ${inst.serverPath} (run \`illustrator-mcp install\`)`);
  } catch { line(false, "install.json", "missing (run `illustrator-mcp install`)"); }
  const st = claudeStatus();
  if (!st.bin) line(null, "Claude Code", "not installed");
  else if (!st.user) line(false, "Claude Code", `not registered for all folders (run \`illustrator-mcp link\`)${st.locals.length ? `; ${st.locals.length} per-folder registration(s)` : ""}`);
  else line(st.user.current && st.user.nodeExists, "Claude Code", st.user.current ? "registered for all folders" : `registered, but points to ${st.user.entry.args?.[0]} (run \`illustrator-mcp link\`)`);
  const stale = st.locals.filter((l) => l.ours && l.entry.args?.[0] !== serverSpec().args[0] && existsSync(l.dir));
  if (stale.length) line(false, "Stale registrations", `${stale.length} folder(s) still point to an old build (run \`illustrator-mcp link\` to clean them up)`);
  for (const a of detectAssistants().filter((x) => x.id !== "custom")) line(a.path ? true : null, a.label, a.path ?? `not installed (${a.installHint})`);
  let pty = "missing";
  try { execFileSync(process.execPath, ["-e", "require('node-pty')"], { cwd: packageRoot, stdio: "pipe" }); pty = "node-pty"; } catch { pty = existsSync("/usr/bin/python3") ? "python3 fallback" : "missing"; }
  line(pty !== "missing", "Embedded terminal", pty);
  line(conn.state === "connected" || conn.state === "busy", "Bridge", `${conn.state} - ${conn.message}${conn.fix ? `\n      fix: ${conn.fix}` : ""}`);
  if (conn.panel) line(null, "Panel status", `v${conn.panel.panelVersion} in Illustrator ${conn.panel.illustratorVersion}, port ${conn.panel.port}, document "${conn.panel.document ?? "-"}", ${conn.panel.processed} commands handled`);
}

/* ------------------------------------------------------------------ helpers for the panel commands */

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const NO_PROJECT = "No project folder: pass --doc <file.ai> (saved) or --dir <folder>.";

function projectTarget(args: string[]): ProjectTarget | null {
  const doc = flag(args, "--doc") ?? flag(args, "--ai");
  if (doc) return targetForDoc(resolve(doc));
  const dir = flag(args, "--dir");
  return dir ? targetForDir(dir) : null;
}

/** key=value pairs from --set, and a JSON object from --set-file. */
function patchFrom(args: string[]): Record<string, string> {
  const patch: Record<string, string> = {};
  const file = flag(args, "--set-file");
  if (file) Object.assign(patch, JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")));
  args.forEach((a, i) => {
    if (a !== "--set") return;
    const m = String(args[i + 1] ?? "").match(/^([\w ]+)=([\s\S]*)$/);
    if (!m) throw new Error("--set needs key=value");
    patch[m[1]] = m[2];
  });
  return patch;
}

function fail(msg: string, code = 1) {
  console.error(`${BAD} ${msg}`);
  process.exitCode = code;
}

function cmdPermissions(args: string[]) {
  const mode = args.find((a): a is PermissionMode => !a.startsWith("-") && isPermissionMode(a));
  const bad = args.find((a, i) => !a.startsWith("-") && !isPermissionMode(a) && !["--doc", "--ai", "--dir"].includes(args[i - 1]));
  if (bad) return fail(`Unknown mode "${bad}". Modes: ${PERMISSION_MODES.join(", ")}.`, 2);
  if (args.includes("--default")) {
    if (mode) writeConfig({ permissions: mode });
    const m = defaultPermissionMode();
    return console.log(args.includes("--json") ? asciiJson({ mode: m, default: true }) : `Default mode: ${m} - ${PERMISSION_HELP[m]}`);
  }
  const t = projectTarget(args);
  if (!t) return fail(NO_PROJECT, 2);
  if (mode) {
    ensureContext(t);
    applyPermissionMode(t.dir, mode);
  }
  const cur = readPermissionMode(t.dir) ?? defaultPermissionMode();
  console.log(args.includes("--json") ? asciiJson({ mode: cur, dir: t.dir }) : `${mode ? OK + " " : ""}${t.dir}: ${cur} - ${PERMISSION_HELP[cur]}`);
}

function cmdBrief(args: string[]) {
  const t = projectTarget(args);
  if (!t) return fail(NO_PROJECT, 2);
  try {
    const patch = patchFrom(args);
    if (Object.keys(patch).length) writeBrief(t, patch, args.includes("--replace"));
    else ensureContext(t);
  } catch (e: any) {
    return fail(e?.message ?? String(e));
  }
  const b = readBrief(t.dir);
  if (args.includes("--json")) console.log(asciiJson({ dir: t.dir, file: join(t.dir, ".claude", "CLAUDE.md"), brief: b, sections: BRIEF_SECTIONS }));
  else console.log(renderSections(b, BRIEF_SECTIONS) || "(empty brief)");
}

function cmdProfile(args: string[]) {
  try {
    const patch = patchFrom(args);
    if (Object.keys(patch).length) writeProfile(patch, args.includes("--replace"));
  } catch (e: any) {
    return fail(e?.message ?? String(e));
  }
  const p = readProfile();
  if (args.includes("--json")) console.log(asciiJson({ file: paths.profile, profile: p, sections: PROFILE_SECTIONS }));
  else console.log(renderSections(p, PROFILE_SECTIONS) || `(empty profile: ${paths.profile})`);
}

function cmdSkills(args: string[]) {
  const [op = "list", name] = args.filter((a, i) => !a.startsWith("-") && !["--doc", "--ai", "--dir", "--description"].includes(args[i - 1]));
  const t = projectTarget(args);
  try {
    if (op === "new") {
      if (!name) return fail("skills new <name> [--description text]", 2);
      const file = createUserSkill(name, flag(args, "--description"));
      if (t) syncSkills(t.dir, []);
      return console.log(args.includes("--json") ? asciiJson({ file }) : `${OK} ${file}`);
    }
    if (op === "enable" || op === "disable") {
      if (!t) return fail(NO_PROJECT, 2);
      if (!name) return fail(`skills ${op} <name>`, 2);
      setSkillEnabled(t.dir, name, op === "enable");
    } else if (op === "sync") {
      if (!t) return fail(NO_PROJECT, 2);
      ensureContext(t);
      syncSkills(t.dir, []);
    } else if (op !== "list") return fail(`Unknown skills command "${op}" (list, enable, disable, new, sync).`, 2);
  } catch (e: any) {
    return fail(e?.message ?? String(e));
  }
  const off = new Set(t ? readProjectSettings(t.dir).disabledSkills ?? [] : []);
  const list = allSkills().map((s) => ({ name: s.name, description: s.description, source: s.source, file: s.file, enabled: !off.has(s.name) }));
  if (args.includes("--json")) console.log(asciiJson({ userSkills: paths.userSkills, project: t?.dir ?? null, skills: list }));
  else for (const s of list) console.log(`  ${s.enabled ? OK : DOT} ${s.name} (${s.source}) - ${s.description}`);
}

async function cmdComments(args: string[]) {
  const c = await import("./tools/comments.js");
  const json = args.includes("--json");
  const [op = "list", ref] = args.filter((a, i) => !a.startsWith("-") && !["--text", "--status"].includes(args[i - 1]));
  const text = flag(args, "--text");
  try {
    let r: unknown;
    switch (op) {
      case "list": r = await c.listComments((flag(args, "--status") as any) ?? "all"); break;
      case "add": r = await c.addComment(text ?? ""); break;
      case "reply": r = await c.changeComment(ref, { reply: text, author: "user" }); break;
      case "edit": r = await c.changeComment(ref, { text }); break;
      case "resolve": r = await c.changeComment(ref, { status: "resolved", reply: text, author: "user" }); break;
      case "reopen": r = await c.changeComment(ref, { status: "open", reply: text, author: "user" }); break;
      case "delete": r = await c.changeComment(ref, { remove: true }); break;
      case "focus": r = await c.focusComment(ref); break;
      case "pins": r = await c.setPinsVisible(!/^(0|false|off|hide|no)$/i.test(String(ref ?? "on"))); break;
      case "sync": { const doc = await c.currentDoc(); const s = await c.syncPins(doc); r = { document: doc, pins: s.pins }; break; }
      default: return fail(`Unknown comments command "${op}" (list, add, reply, edit, resolve, reopen, delete, focus, pins, sync).`, 2);
    }
    console.log(json ? asciiJson({ ok: true, result: r }) : JSON.stringify(r, null, 2));
  } catch (e: any) {
    if (json) console.log(asciiJson({ ok: false, error: { code: e?.code ?? "ERROR", message: e?.message ?? String(e), hint: e?.hint } }));
    else fail(`${e?.message ?? e}${e?.hint ? `\n  ${e.hint}` : ""}`);
    process.exitCode = 1;
  }
}

async function cmdTools(args: string[]) {
  const { allTools } = await import("./tools/index.js");
  const list = allTools.map((t) => ({ name: t.name, title: t.title, category: t.category, readOnly: !!t.readOnly, description: t.description }));
  if (args.includes("--json")) console.log(asciiJson(list));
  else for (const t of list) console.log(`  ${t.name.padEnd(18)} ${t.title}`);
}

/** Everything the panel shows for a document, in one call. */
function cmdInfo(args: string[]) {
  const doc = flag(args, "--doc");
  const t = doc ? targetForDoc(resolve(doc)) : null;
  if (t) ensureDocContext(resolve(doc!));
  const off = new Set(t ? readProjectSettings(t.dir).disabledSkills ?? [] : []);
  const st = claudeStatus(null);
  console.log(asciiJson({
    serverVersion: SERVER_VERSION,
    project: t ? { dir: t.dir, title: t.title, memoryFile: join(t.dir, ".claude", "CLAUDE.md") } : null,
    permissions: { mode: (t && readPermissionMode(t.dir)) || defaultPermissionMode(), modes: PERMISSION_MODES, help: PERMISSION_HELP },
    assistants: detectAssistants(),
    claudeLinked: !!st.user && st.user.current,
    skills: allSkills().map((s) => ({ name: s.name, description: s.description, source: s.source, enabled: !off.has(s.name) })),
    paths: { profile: paths.profile, userSkills: paths.userSkills, shared: paths.root },
  }));
}

export const HELP = `illustrator-mcp ${SERVER_VERSION} - MCP server for Adobe Illustrator

Usage:
  illustrator-mcp              run the MCP server over stdio (what MCP clients launch)
  illustrator-mcp install      install the panel (every Illustrator version), register with Claude Code
                               --copy  copy the panel instead of linking it;  --no-link  skip Claude Code
  illustrator-mcp claude [...] start Claude Code here with Illustrator connected (args go to claude)
  illustrator-mcp launch <claude|codex|opencode|custom> [--doc FILE.ai] [--cwd DIR] [--mode M]
                               [--new-window] [--dry-run] [--json] [-- agent args]
  illustrator-mcp permissions [ask|standard|all|yolo] [--doc FILE | --dir DIR | --default]
  illustrator-mcp brief   [--doc FILE | --dir DIR] [--set section=text ...] [--set-file f.json] [--json]
  illustrator-mcp profile [--set section=text ...] [--set-file f.json] [--replace] [--json]
  illustrator-mcp comments <list|add|reply|edit|resolve|reopen|delete|focus|pins|sync> [n] [--text T] [--json]
  illustrator-mcp skills <list|enable|disable|new|sync> [name] [--doc FILE | --dir DIR] [--json]
  illustrator-mcp tools [--json]   list the MCP tools
  illustrator-mcp link | unlink    register / unregister with Claude Code for every folder
  illustrator-mcp uninstall        remove the panel
  illustrator-mcp doctor           diagnose the installation and the live connection
  illustrator-mcp config           print client configuration snippets`;

export async function runCli(argv: string[]): Promise<boolean> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "install": cmdInstall(rest); return true;
    case "uninstall": cmdUninstall(); return true;
    case "doctor": cmdDoctor(); return true;
    case "config": console.log(clientConfig()); return true;
    case "link": process.exitCode = linkClaude({ dryRun: rest.includes("--dry-run") }) ? 0 : 1; return true;
    case "unlink": process.exitCode = unlinkClaude() ? 0 : 1; return true;
    case "launch": process.exitCode = await runLaunch(rest); return true;
    case "claude": process.exitCode = await runLaunch(["claude", "--here", "--", ...rest]); return true;
    case "permissions": cmdPermissions(rest); return true;
    case "brief": cmdBrief(rest); return true;
    case "profile": cmdProfile(rest); return true;
    case "skills": cmdSkills(rest); return true;
    case "comments": await cmdComments(rest); return true;
    case "tools": await cmdTools(rest); return true;
    case "info": cmdInfo(rest); return true;
    case "serve": return false;
    case "--version":
    case "-v":
      console.log(SERVER_VERSION);
      return true;
    case "--help":
    case "-h":
    case "help":
      console.log(HELP);
      return true;
    default:
      return false;
  }
}
