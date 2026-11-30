#!/usr/bin/env node
/*
 * Claude Code hook for sessions started from the Illustrator MCP panel
 * (`claude --settings <shared folder>/claude-settings.json`).
 *
 * Records whether the session is planning, working on a turn, idle, or waiting for the user, in
 * sessions/<session>.json, so the panel can animate its mascot and tell the user when Claude needs
 * them. Kept tiny (no MCP imports): it runs on every prompt and every stop. Never fails.
 *
 * Output: nothing, except on SessionStart, where stdout is added to Claude's context: the user's
 * artist profile (taste, fonts, habits), shared by every project.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "./paths.js";

const PROFILE_MAX = 6000;

function profileContext(): string {
  if (!existsSync(paths.profile)) return "";
  const txt = readFileSync(paths.profile, "utf8").replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!/\S/.test(txt.replace(/^#.*$/gm, ""))) return "";
  const body = txt.length > PROFILE_MAX ? txt.slice(0, PROFILE_MAX) + "\n…(truncated; read it all with project_memory read)" : txt;
  return `The user's artist profile (illustrator-mcp, shared by all their projects; keep it current with project_memory update_profile):\n\n${body}\n`;
}

function main() {
  let input: Record<string, any> = {};
  try { input = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { /* no stdin */ }
  const event = String(process.argv[2] ?? input.hook_event_name ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const id = String(input.session_id ?? "unknown").replace(/[^\w.-]/g, "_").slice(0, 80);
  const file = join(paths.sessions, `${id}.json`);
  if (event === "sessionend") {
    try { unlinkSync(file); } catch { /* not there */ }
    return;
  }
  if (event === "sessionstart") {
    try { process.stdout.write(profileContext()); } catch { /* ignore */ }
  }
  let prev: Record<string, any> = {};
  try { prev = JSON.parse(readFileSync(file, "utf8")); } catch { /* first event */ }
  const mode = typeof input.permission_mode === "string" ? input.permission_mode : prev.mode;
  const busy = (s: unknown) => s === "working" || s === "planning" || s === "waiting";
  let state: string = prev.state ?? "idle";
  let message: string | undefined;
  if (event === "userpromptsubmit") state = mode === "plan" ? "planning" : "working";
  else if (event === "stop" || event === "sessionstart") state = "idle";
  else if (event === "notification") {
    const msg = String(input.message ?? "");
    // "Claude is waiting for your input" (idle) vs. a permission request mid-turn.
    if (input.notification_type === "idle_prompt" || /waiting for your input/i.test(msg)) state = "idle";
    else { state = "waiting"; message = msg.slice(0, 200); }
  } else if (event === "pretooluse" || event === "posttooluse") {
    // Tool use mid-turn: refresh the mode (Shift+Tab switches plan mode on and off) and the last tool.
    if (!busy(prev.state)) return;
    state = prev.state === "waiting" && event === "pretooluse" ? "waiting" : mode === "plan" ? "planning" : "working";
  } else return;
  const now = Date.now();
  const turnStartedAt = state === "idle" ? undefined : busy(prev.state) ? prev.turnStartedAt ?? now : now;
  // When a turn ends, the panel celebrates for a few seconds.
  const finishedAt = state === "idle" && busy(prev.state) ? now : prev.finishedAt;
  const tool = typeof input.tool_name === "string" ? input.tool_name : state === "idle" ? undefined : prev.tool;
  const out = { session: id, cwd: input.cwd ?? prev.cwd, state, mode, tool, since: state === prev.state ? prev.since ?? now : now, turnStartedAt, finishedAt, message, time: now };
  mkdirSync(paths.sessions, { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(out).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));
  renameSync(`${file}.tmp`, file);
}

try { main(); } catch { /* never block Claude Code */ }
