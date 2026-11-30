import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Activity, describeCall } from "./activity.js";
import { getEngine, type Engine } from "./engine.js";
import { bundledPanelVersion, paths, PROTOCOL, SERVER_NAME, SERVER_VERSION, serverScript, serverSpec } from "./paths.js";

/** What the Illustrator panel writes to panel.json about once per second. */
export interface PanelInfo {
  protocol: number;
  panelVersion: string;
  illustratorVersion: string;
  port: number | null;
  token: string | null;
  running: boolean;
  closed?: boolean;
  error?: string | null;
  time: number;
  startedAt: number | null;
  processed: number;
  errors: number;
  busy: { command: string; since: number } | null;
  document: string | null;
  /** Full path of the active document (null when unsaved or none). */
  documentPath?: string | null;
}

export type ConnectionState = "connected" | "busy" | "stopped" | "panel_error" | "not_responding" | "never_started";

export interface Connection {
  state: ConnectionState;
  panel: PanelInfo | null;
  heartbeatAgeMs: number | null;
  message: string;
  fix?: string;
}

export class BridgeError extends Error {
  constructor(
    public code: string,
    message: string,
    public hint?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

const FRESH_MS = 5000;
export const OPEN_PANEL = "In Illustrator, open Window > Extensions > Illustrator MCP (if it is missing, run `illustrator-mcp install` in a terminal, then restart Illustrator).";

export function readPanel(): PanelInfo | null {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return JSON.parse(readFileSync(paths.panelInfo, "utf8").replace(/^﻿/, "")) as PanelInfo;
    } catch (e: any) {
      if (e?.code === "ENOENT") return null;
      // the panel replaces the file atomically; a partial read is transient
    }
  }
  return null;
}

export function connection(): Connection {
  const panel = readPanel();
  if (!panel) {
    return {
      state: "never_started",
      panel: null,
      heartbeatAgeMs: null,
      message: "The Illustrator MCP panel has never run on this machine.",
      fix: `Start Illustrator, then: ${OPEN_PANEL}`,
    };
  }
  const age = Date.now() - panel.time;
  if (panel.closed || age > FRESH_MS) {
    return {
      state: "not_responding",
      panel,
      heartbeatAgeMs: age,
      message: panel.closed ? "The Illustrator MCP panel was closed." : `The Illustrator MCP panel has not responded for ${Math.round(age / 1000)}s (Illustrator closed, or the panel is not open).`,
      fix: `Make sure Illustrator is running. ${OPEN_PANEL}`,
    };
  }
  if (panel.error) {
    return { state: "panel_error", panel, heartbeatAgeMs: age, message: `The Illustrator MCP panel reports an error: ${panel.error}`, fix: "Click Start in the Illustrator MCP panel to retry; see the panel log for details." };
  }
  if (!panel.running || !panel.port || !panel.token) {
    return { state: "stopped", panel, heartbeatAgeMs: age, message: "The Illustrator MCP panel is open but the bridge is stopped.", fix: 'Click "Start" in the Illustrator MCP panel.' };
  }
  if (panel.busy) {
    return { state: "busy", panel, heartbeatAgeMs: age, message: `Illustrator is busy running "${panel.busy.command}" (${Math.round((Date.now() - panel.busy.since) / 1000)}s).` };
  }
  return { state: "connected", panel, heartbeatAgeMs: age, message: `Connected to Illustrator ${panel.illustratorVersion}.` };
}

/** JSON as an ExtendScript (ES3) literal: escape everything non-ASCII, incl. U+2028/2029. */
export function jsLiteral(v: unknown): string {
  return JSON.stringify(v ?? null).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

/** The ExtendScript the panel evaluates: (re)load the engine if needed, then run one command. */
export function buildScript(engine: Engine, command: string, args: Record<string, unknown>): string {
  return [
    "(function () {",
    "  try {",
    `    if (!$.global.ILMCPLib || $.global.ILMCPLib.version !== ${jsLiteral(engine.version)}) $.evalFile(new File(${jsLiteral(engine.file)}));`,
    '  } catch (e) { return "ILMCP_LOAD_ERROR " + e.message + " (line " + e.line + ")"; }',
    '  if (!$.global.ILMCPLib) return "ILMCP_LOAD_ERROR the engine did not load";',
    `  return $.global.ILMCPLib.run(${jsLiteral(command)}, ${jsLiteral(args)});`,
    "})();",
  ].join("\n");
}

let clientName = "MCP client";
let seq = 0;
let current: (Activity & { since: number }) | null = null;
let lastCall: (Activity & { ok: boolean; ms: number; time: number; error?: string }) | null = null;
let calls = 0;
/** Only MCP servers advertise themselves to the panel (not CLI commands that also call Illustrator). */
let presenceOn = false;

export interface CallOptions {
  timeoutMs?: number;
}

/** Send one command to Illustrator and wait for its result. */
export async function call<T = any>(command: string, args: Record<string, unknown> = {}, opts: CallOptions = {}): Promise<T> {
  const conn = connection();
  if (conn.state !== "connected" && conn.state !== "busy") throw new BridgeError("NOT_CONNECTED", conn.message, conn.fix);
  const panel = conn.panel!;
  if (panel.protocol < PROTOCOL) {
    throw new BridgeError("PANEL_OUTDATED", `The Illustrator MCP panel (v${panel.panelVersion}) is too old for this server.`, "Run `illustrator-mcp install`, then close and reopen the panel in Illustrator.");
  }
  const engine = getEngine();
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const id = `${process.pid}-${++seq}`;
  const act = describeCall(command, args);
  const body = JSON.stringify({ id, protocol: PROTOCOL, command, label: act.label, kind: act.kind, client: clientName, engineVersion: engine.version, timeoutMs, script: buildScript(engine, command, args) });
  const started = Date.now();
  current = { ...act, since: started };
  calls++;
  if (presenceOn) writeServerHeartbeat();
  try {
    const result = await send<T>(command, panel, body, timeoutMs);
    lastCall = { ...act, ok: true, ms: Date.now() - started, time: Date.now() };
    return result;
  } catch (e: any) {
    lastCall = { ...act, ok: false, ms: Date.now() - started, time: Date.now(), error: e?.code ?? "ERROR" };
    throw e;
  } finally {
    current = null;
    if (presenceOn) writeServerHeartbeat();
  }
}

async function send<T>(command: string, panel: PanelInfo, body: string, timeoutMs: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${panel.port}/eval`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-ilmcp-token": panel.token! },
      body,
      signal: AbortSignal.timeout(timeoutMs + 3000),
    });
  } catch (e: any) {
    if (e?.name === "TimeoutError" || e?.name === "AbortError") {
      throw new BridgeError("TIMEOUT", `Illustrator did not answer "${command}" within ${Math.round(timeoutMs / 1000)}s.`, "Illustrator may be showing a dialog or still working (large document). Check Illustrator before retrying; the panel log shows what is running.");
    }
    throw new BridgeError("NOT_CONNECTED", `Could not reach the Illustrator MCP panel on port ${panel.port}: ${e?.cause?.code ?? e?.message ?? e}.`, `Click Stop then Start in the panel, or reopen it. ${OPEN_PANEL}`);
  }
  const reply = (await res.json().catch(() => null)) as { ok: boolean; raw?: string; error?: { code: string; message: string; hint?: string } } | null;
  if (!reply) throw new BridgeError("BAD_REPLY", `The panel answered HTTP ${res.status} without a readable body.`);
  if (!reply.ok) {
    const e = reply.error ?? { code: "PANEL_ERROR", message: `HTTP ${res.status}` };
    throw new BridgeError(e.code, e.message, e.hint);
  }
  return parseEngineReply<T>(reply.raw ?? "", command);
}

export function parseEngineReply<T>(raw: string, command: string): T {
  if (raw.startsWith("ILMCP_LOAD_ERROR")) {
    throw new BridgeError("ENGINE_LOAD_FAILED", `Illustrator could not load the MCP engine: ${raw.slice(17)}`, "If you edited jsx/lib, run `npm run check:jsx`. Otherwise reinstall with `illustrator-mcp install`.");
  }
  if (raw === "EvalScript error." || raw === "") {
    throw new BridgeError("SCRIPT_ERROR", `Illustrator failed to run "${command}" (ExtendScript reported "${raw || "no result"}").`, "Illustrator may be in a modal state (a dialog, text editing or isolation mode). Ask the user to press Esc in Illustrator, then retry.");
  }
  let parsed: { ok: boolean; result?: T; error?: { code: string; message: string; hint?: string; details?: unknown; line?: number } };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BridgeError("BAD_REPLY", `Unexpected reply from Illustrator: ${raw.slice(0, 300)}`);
  }
  if (parsed.ok) return parsed.result as T;
  const e = parsed.error ?? { code: "UNKNOWN", message: "Illustrator returned an error without details." };
  throw new BridgeError(e.code, e.message + (e.line ? ` (engine line ${e.line})` : ""), e.hint, e.details);
}

/* ------------------------------------------------------------------ server presence */

function ensureDirs() {
  for (const d of [paths.root, paths.servers, paths.engine, paths.captures, paths.sessions]) mkdirSync(d, { recursive: true });
}

function writeAtomic(file: string, data: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data, "utf8");
  renameSync(tmp, file);
}

const serverFile = () => join(paths.servers, `${process.pid}.json`);

function writeServerHeartbeat() {
  try {
    ensureDirs();
    writeAtomic(serverFile(), JSON.stringify({ pid: process.pid, client: clientName, serverVersion: SERVER_VERSION, engineVersion: getEngine().version, activity: current, lastCall, calls, time: Date.now() }));
  } catch {
    /* non-fatal */
  }
}

export function setClientName(name: string) {
  clientName = name;
  writeServerHeartbeat();
}

/** Advertise this server to the panel (it shows "Connected: <client>") and clean stale files. */
export function startPresence() {
  presenceOn = true;
  ensureDirs();
  writeInstallInfo();
  cleanupStale();
  writeServerHeartbeat();
  const timer = setInterval(writeServerHeartbeat, 3000);
  timer.unref();
  const bye = () => {
    try { unlinkSync(serverFile()); } catch { /* gone */ }
  };
  process.on("exit", bye);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => { bye(); process.exit(0); });
}

/** Features of this server the panel can rely on (it checks before using them). */
export const FEATURES = ["launch", "pty", "link", "permissions", "brief", "profile", "comments", "skills", "tools"];

/**
 * Lets the panel find node + this server (to run the CLI, the terminal and "Copy setup"), and
 * writes mcp.json for `claude --mcp-config` and other clients.
 */
export function writeInstallInfo() {
  try {
    mkdirSync(paths.root, { recursive: true });
    writeFileSync(
      paths.installInfo,
      JSON.stringify({ serverPath: serverScript, nodePath: process.execPath, serverVersion: SERVER_VERSION, panelVersion: bundledPanelVersion(), features: FEATURES, time: Date.now() }, null, 2),
    );
    writeFileSync(paths.mcpConfig, JSON.stringify({ mcpServers: { [SERVER_NAME]: serverSpec() } }, null, 2) + "\n");
  } catch {
    /* non-fatal */
  }
}

function cleanupStale() {
  try {
    for (const f of readdirSync(paths.captures)) {
      const p = join(paths.captures, f);
      if (statSync(p).mtimeMs < Date.now() - 10 * 60 * 1000) unlinkSync(p);
    }
  } catch {
    /* best effort */
  }
  try {
    for (const f of readdirSync(paths.servers)) {
      const p = join(paths.servers, f);
      if (statSync(p).mtimeMs < Date.now() - 60_000) unlinkSync(p);
    }
  } catch {
    /* best effort */
  }
}
