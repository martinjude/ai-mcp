import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { writeInstallInfo } from "./bridge.js";
import { CLAUDE_INSTALL_HINT, childEnv, claudeHasServer, claudeStatus, resolveBin } from "./clients.js";
import { getEngine } from "./engine.js";
import { hookScript, paths, readConfig, SERVER_NAME, SERVER_VERSION, serverSpec } from "./paths.js";
import { type ContextResult, defaultPermissionMode, ensureDocContext, isProjectDir, type PermissionMode, readPermissionMode, RISKY_TOOLS, WORKING_RULES } from "./project-context.js";
import "./skills.js";
import { BAD } from "./term.js";
import { allTools } from "./tools/index.js";

/*
 * `illustrator-mcp launch <claude|codex|opencode|custom>`: start an agent with Illustrator already
 * wired up (MCP server, permissions, activity hooks, project memory), in the folder of the document.
 *  - embedded: the panel's Agent tab runs it in a pseudo-terminal (pty-host.ts uses planLaunch())
 *  - --new-window: opens Terminal.app (or the configured terminal) and returns at once
 *  - otherwise: runs in place in the current terminal
 * Never calls the bridge (the panel may be waiting on us).
 */

export const ASSISTANTS = { claude: "Claude Code", codex: "Codex", opencode: "opencode", custom: "Custom command" } as const;
export type AssistantId = keyof typeof ASSISTANTS;

const INSTALL_HINTS: Record<AssistantId, string> = {
  claude: CLAUDE_INSTALL_HINT,
  codex: "npm install -g @openai/codex   (or brew install codex)",
  opencode: "brew install opencode   (or npm install -g opencode-ai)",
  custom: "",
};

export interface LaunchOptions {
  client: AssistantId;
  cwd?: string;
  /** Path of the active Illustrator document (its folder becomes the project). */
  doc?: string;
  mode?: PermissionMode;
  newWindow: boolean;
  dryRun: boolean;
  json: boolean;
  passthrough: string[];
}

/* ------------------------------------------------------------------ permissions */

/** Claude Code allow rules for a permission mode ("all": the whole server). */
export function allowedToolRules(mode: PermissionMode): string[] {
  if (mode === "all") return [`mcp__${SERVER_NAME}`];
  return allTools.filter((t) => !RISKY_TOOLS.includes(t.name)).map((t) => `mcp__${SERVER_NAME}__${t.name}`);
}

/** The project's permission mode (.claude/settings.json), else the default from config.json. */
export function permissionModeFor(o: { doc?: string; mode?: PermissionMode }, cwd: string): PermissionMode {
  if (o.mode) return o.mode;
  const dir = o.doc && existsSync(dirname(o.doc)) ? dirname(o.doc) : isProjectDir(cwd) ? cwd : null;
  return (dir && readPermissionMode(dir)) || defaultPermissionMode();
}

/** Claude Code flags for a permission mode. */
export function permissionArgs(mode: PermissionMode): string[] {
  if (mode === "yolo") return ["--permission-mode", "bypassPermissions"];
  if (mode === "ask") return [];
  return ["--allowedTools", allowedToolRules(mode).join(",")];
}

/* ------------------------------------------------------------------ activity hooks */

/**
 * Claude Code settings loaded by launched sessions (`--settings`): hooks that tell the panel whether
 * the agent is planning, working, waiting for the user or done, and give it the artist profile.
 */
export function hookSettings() {
  const q = (s: string) => `"${s.replace(/"/g, '\\"')}"`;
  const on = (event: string) => [{ hooks: [{ type: "command", command: `${q(process.execPath)} ${q(hookScript)} ${event}`, timeout: 10 }] }];
  return { hooks: Object.fromEntries(["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd"].map((e) => [e, on(e)])) };
}

function writeHookSettings() {
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(paths.claudeSettings, JSON.stringify(hookSettings(), null, 2) + "\n", "utf8");
}

/* ------------------------------------------------------------------ arguments */

export function parseLaunchArgs(argv: string[]): LaunchOptions {
  const dd = argv.indexOf("--");
  const own = dd >= 0 ? argv.slice(0, dd) : argv;
  const passthrough = dd >= 0 ? argv.slice(dd + 1) : [];
  const opts: LaunchOptions = { client: "claude", newWindow: false, dryRun: false, json: false, passthrough };
  for (let i = 0; i < own.length; i++) {
    const a = own[i];
    if (a === "--cwd") opts.cwd = own[++i];
    else if (a === "--doc" || a === "--ai") opts.doc = own[++i];
    else if (a === "--mode") opts.mode = own[++i] as PermissionMode;
    else if (a === "--new-window") opts.newWindow = true;
    else if (a === "--here") opts.newWindow = false;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--cols" || a === "--rows") i++; // pty-host options
    else if (a in ASSISTANTS) opts.client = a as AssistantId;
    else if (a.startsWith("-")) throw new Error(`Unknown option ${a}. Put options for the agent after "--".`);
    else throw new Error(`Unknown agent "${a}". Use: ${Object.keys(ASSISTANTS).join(", ")}.`);
  }
  return opts;
}

const isDir = (p?: string) => { try { return !!p && statSync(p).isDirectory(); } catch { return false; } };

export function workingDir(o: Pick<LaunchOptions, "cwd" | "doc">): string {
  if (isDir(o.cwd)) return o.cwd!;
  if (o.doc && /\.\w+$/.test(o.doc) && isDir(dirname(o.doc))) return dirname(o.doc);
  const w = readConfig().workingDir?.replace(/^~(?=$|[\\/])/, homedir());
  if (isDir(w)) return w!;
  try { mkdirSync(paths.workspace, { recursive: true }); return paths.workspace; } catch { return homedir(); }
}

/* ------------------------------------------------------------------ plans */

export interface Plan {
  client: AssistantId;
  label: string;
  cwd: string;
  /** Executable checked with `command -v` in new-window scripts (null for custom shell commands). */
  bin: string | null;
  /** Absolute path, when found. */
  binPath: string | null;
  args: string[];
  /** Extra environment variables. */
  env: Record<string, string>;
  /** Custom commands are a shell string instead of bin + args. */
  shell?: string;
  mode?: PermissionMode;
  installHint: string;
  notes: string[];
}

function shq(s: string) {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
function cmdq(s: string) {
  return /^[\w@%+=:,./\\-]+$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`;
}

/** opencode and Codex read AGENTS.md (not .claude/CLAUDE.md): point them to the project memory. */
function ensureAgentsMd(cwd: string, notes: string[]) {
  const f = join(cwd, "AGENTS.md");
  if (existsSync(f) || !existsSync(join(cwd, ".claude", "CLAUDE.md"))) return;
  try {
    writeFileSync(f, `# Agent instructions\n\nRead \`.claude/CLAUDE.md\` first: it holds the project brief, a snapshot of the Illustrator document\nand dated notes. Illustrator skills (techniques) are in \`.claude/skills/\` and through the \`get_skill\` tool.\n\n${WORKING_RULES}\n`, "utf8");
    notes.push(`Wrote ${f} (points the agent to .claude/CLAUDE.md).`);
  } catch { /* read-only folder */ }
}

function opencodeConfig(mode: PermissionMode) {
  const spec = serverSpec();
  const cfg: Record<string, unknown> = {
    $schema: "https://opencode.ai/config.json",
    mcp: { [SERVER_NAME]: { type: "local", command: [spec.command, ...spec.args], enabled: true } },
  };
  if (mode === "yolo") cfg.permission = { edit: "allow", bash: "allow", webfetch: "allow" };
  return cfg;
}

export function planFor(o: LaunchOptions, cwd: string): Plan {
  const notes: string[] = [];
  const mode = permissionModeFor(o, cwd);
  const base = { client: o.client, label: ASSISTANTS[o.client], cwd, env: {} as Record<string, string>, installHint: INSTALL_HINTS[o.client], notes, mode };
  if (o.client === "custom") {
    const tpl = readConfig().customCommand?.trim();
    if (!tpl) throw new Error(`No custom command set. Add "customCommand" in ${paths.config}, e.g. "aider --mcp {mcpConfig}".`);
    const spec = serverSpec();
    const q = process.platform === "win32" ? cmdq : shq;
    const sub: Record<string, string> = { node: spec.command, server: spec.args[0], mcpConfig: paths.mcpConfig, cwd };
    const shell = tpl.replace(/\{(node|server|mcpConfig|cwd)\}/g, (_, k) => q(sub[k])) + (o.passthrough.length ? " " + o.passthrough.map(shq).join(" ") : "");
    return { ...base, bin: null, binPath: null, args: [], shell };
  }
  if (o.client === "codex") {
    const spec = serverSpec();
    const args = [
      "-c", `mcp_servers.${SERVER_NAME}.command=${JSON.stringify(spec.command)}`,
      "-c", `mcp_servers.${SERVER_NAME}.args=${JSON.stringify(spec.args)}`,
      ...(mode === "yolo" ? ["--dangerously-bypass-approvals-and-sandbox"] : []),
      ...o.passthrough,
    ];
    if (!o.dryRun) ensureAgentsMd(cwd, notes);
    return { ...base, bin: "codex", binPath: resolveBin("codex"), args };
  }
  if (o.client === "opencode") {
    if (!o.dryRun) {
      mkdirSync(paths.root, { recursive: true });
      writeFileSync(paths.opencodeConfig, JSON.stringify(opencodeConfig(mode), null, 2) + "\n", "utf8");
      ensureAgentsMd(cwd, notes);
    }
    return { ...base, env: { OPENCODE_CONFIG: paths.opencodeConfig }, bin: "opencode", binPath: resolveBin("opencode"), args: [...o.passthrough] };
  }
  const st = claudeStatus(null);
  const args = [...o.passthrough];
  if (!claudeHasServer(st, cwd)) {
    // Not registered for this folder: load it for this session only (`illustrator-mcp link` makes it permanent).
    args.push("--mcp-config", paths.mcpConfig);
    notes.push(`Loaded the ${SERVER_NAME} server for this session; run \`illustrator-mcp link\` to register it everywhere.`);
  } else if (st.user && !st.user.current) {
    notes.push("Claude Code's registration points to another illustrator-mcp build; run `illustrator-mcp link` to update it.");
  }
  args.push(...permissionArgs(mode));
  // Activity hooks for the panel (planning / working / needs you / done), unless the user passes their own --settings.
  if (!o.passthrough.includes("--settings")) args.push("--settings", paths.claudeSettings);
  return { ...base, bin: "claude", binPath: resolveBin("claude"), args };
}

/** Everything a launch needs, without starting anything: used by `launch` and the panel's terminal. */
export function planLaunch(o: LaunchOptions): { plan: Plan; ctx: ContextResult | null } {
  const cwd = workingDir(o);
  if (!o.dryRun) {
    writeInstallInfo();
    getEngine();
    if (o.client === "claude") try { writeHookSettings(); } catch { /* still works without activity hooks */ }
  }
  const ctx = o.doc && !o.dryRun ? ensureDocContext(o.doc) : null;
  return { plan: planFor(o, cwd), ctx };
}

/* ------------------------------------------------------------------ new terminal window */

function posixScript(p: Plan): string {
  const lines = ["#!/bin/sh", `# Generated by illustrator-mcp ${SERVER_VERSION}: starts ${p.label} for Illustrator. Safe to delete.`, `cd ${shq(p.cwd)} || exit 1`];
  for (const [k, v] of Object.entries(p.env)) lines.push(`export ${k}=${shq(v)}`);
  if (p.shell) {
    lines.push(`echo "Starting: ${p.label}"`, `exec /bin/sh -c ${shq(p.shell)}`);
  } else {
    const bin = p.bin!;
    lines.push(
      `BIN="$(command -v ${bin} 2>/dev/null)"`,
      p.binPath ? `[ -n "$BIN" ] || BIN=${shq(p.binPath)}` : ":",
      `if [ -z "$BIN" ] || [ ! -x "$BIN" ]; then`,
      `  echo ${shq(`${p.label} (${bin}) is not installed or not on your PATH.`)}`,
      `  echo ${shq(`Install it:  ${p.installHint}`)}`,
      `  printf "Press Return to close. "; read -r _; exit 1`,
      `fi`,
      `exec "$BIN" ${p.args.map(shq).join(" ")}`,
    );
  }
  return lines.join("\n") + "\n";
}

function windowsScript(p: Plan): string {
  const lines = ["@echo off", `rem Generated by illustrator-mcp ${SERVER_VERSION}: starts ${p.label} for Illustrator. Safe to delete.`, `cd /d ${cmdq(p.cwd)}`];
  for (const [k, v] of Object.entries(p.env)) lines.push(`set "${k}=${v}"`);
  if (p.shell) lines.push(p.shell);
  else {
    lines.push(
      `where ${p.bin} >nul 2>nul || (echo ${p.label} is not installed or not on PATH. & echo Install it: ${p.installHint} & pause & exit /b 1)`,
      `${p.bin} ${p.args.map(cmdq).join(" ")}`,
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/** Open `script` in a new terminal window and return without waiting for it. */
function openTerminal(script: string): string {
  const cfg = readConfig();
  if (cfg.terminalCommand) {
    const cmd = cfg.terminalCommand.replace(/\{script\}/g, process.platform === "win32" ? cmdq(script) : shq(script));
    spawn(cmd, { shell: true, detached: true, stdio: "ignore", env: childEnv() }).unref();
    return "custom terminal";
  }
  if (process.platform === "darwin") {
    const app = cfg.terminal || "Terminal";
    const r = spawnSync("/usr/bin/open", ["-a", app, script], { encoding: "utf8", timeout: 15_000 });
    if (r.status !== 0) throw new Error(`Could not open ${app}: ${(r.stderr || r.error?.message || "").trim()}. Set "terminal" in ${paths.config}.`);
    return app;
  }
  if (process.platform === "win32") {
    spawn("cmd.exe", ["/c", "start", '"Illustrator MCP"', "cmd.exe", "/k", cmdq(script)], { detached: true, stdio: "ignore", windowsVerbatimArguments: true }).unref();
    return "Command Prompt";
  }
  for (const [bin, args] of [["x-terminal-emulator", ["-e", script]], ["gnome-terminal", ["--", script]], ["konsole", ["-e", script]], ["xterm", ["-e", script]]] as const) {
    if (resolveBin(bin)) { spawn(bin, [...args], { detached: true, stdio: "ignore" }).unref(); return bin; }
  }
  throw new Error(`No terminal found. Set "terminalCommand" in ${paths.config}, e.g. "alacritty -e {script}".`);
}

/** Which agents are installed (for the panel's picker). */
export function detectAssistants(): { id: AssistantId; label: string; path: string | null; installHint: string }[] {
  return (Object.keys(ASSISTANTS) as AssistantId[]).map((id) => ({
    id,
    label: ASSISTANTS[id],
    path: id === "custom" ? (readConfig().customCommand ? "custom" : null) : resolveBin(id),
    installHint: INSTALL_HINTS[id],
  }));
}

/** Runs `illustrator-mcp launch …`; returns the process exit code. */
export async function runLaunch(argv: string[]): Promise<number> {
  let o: LaunchOptions;
  try { o = parseLaunchArgs(argv); } catch (e: any) { console.error(`${BAD} ${e.message}`); return 2; }
  if (!argv.includes("--here") && !argv.includes("--new-window") && !process.stdout.isTTY && !o.json) o.newWindow = true;

  let plan: Plan, ctx: ContextResult | null;
  try { ({ plan, ctx } = planLaunch(o)); } catch (e: any) { console.error(`${BAD} ${e.message}`); return 1; }

  if (o.json) {
    console.log(JSON.stringify({ plan, context: ctx }, null, 2));
    return 0;
  }
  if (o.newWindow) {
    const win = process.platform === "win32";
    const script = join(paths.launch, `${o.client}${win ? ".cmd" : ".command"}`);
    const body = win ? windowsScript(plan) : posixScript(plan);
    if (o.dryRun) {
      console.log(`# would write ${script} and open it in a new terminal window\n${body}`);
      return 0;
    }
    try {
      mkdirSync(paths.launch, { recursive: true });
      writeFileSync(script, body, "utf8");
      if (!win) chmodSync(script, 0o755);
      const where = openTerminal(script);
      console.log(`Opened ${plan.label} in ${where} (folder: ${plan.cwd}${plan.mode ? `, permissions: ${plan.mode}` : ""}).`);
    } catch (e: any) {
      console.log(`${BAD} ${e.message}`);
      return 1;
    }
    for (const n of plan.notes) console.log(`  ${n}`);
    if (ctx?.written.length) console.log(`  Project memory: ${ctx.dir}/.claude`);
    for (const w of ctx?.warnings ?? []) console.log(`  ! ${w}`);
    return 0;
  }
  if (o.dryRun) {
    const env = Object.entries(plan.env).map(([k, v]) => `${k}=${shq(v)} `).join("");
    console.log(plan.shell ? `(in ${plan.cwd}) ${env}${plan.shell}` : `(in ${plan.cwd}) ${env}${[plan.binPath ?? plan.bin!, ...plan.args].map(shq).join(" ")}`);
    return 0;
  }
  if (!plan.shell && !plan.binPath) {
    console.error(`${BAD} ${plan.label} (\`${plan.bin}\`) was not found. Install it: ${plan.installHint}`);
    return 1;
  }
  for (const n of plan.notes) console.error(`illustrator-mcp: ${n}`);
  const env = { ...childEnv(), ...plan.env };
  const child = plan.shell
    ? spawn(plan.shell, { cwd: plan.cwd, stdio: "inherit", shell: true, env })
    : spawn(plan.binPath!, plan.args, { cwd: plan.cwd, stdio: "inherit", env, shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(plan.binPath!) });
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => {});
  return await new Promise<number>((res) => {
    child.on("exit", (code, signal) => res(code ?? (signal ? 1 : 0)));
    child.on("error", (e) => { console.error(`${BAD} ${e.message}`); res(1); });
  });
}
