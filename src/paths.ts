import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Shared folder between the MCP server(s) and the Illustrator panel. Same path the panel computes. */
export function appDataRoot(): string {
  if (process.env.ILMCP_HOME) return process.env.ILMCP_HOME;
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "illustrator-mcp");
  return join(homedir(), "Library", "Application Support", "illustrator-mcp");
}

const root = appDataRoot();
export const paths = {
  root,
  engine: join(root, "engine"),
  captures: join(root, "captures"),
  servers: join(root, "servers"),
  panelInfo: join(root, "panel.json"),
  installInfo: join(root, "install.json"),
  /** User settings (terminal app, default assistant, permission mode...). */
  config: join(root, "config.json"),
  /** `{"mcpServers": {...}}` for `claude --mcp-config` and other clients. */
  mcpConfig: join(root, "mcp.json"),
  /** opencode config used by sessions launched from the panel (OPENCODE_CONFIG). */
  opencodeConfig: join(root, "opencode.json"),
  /** Generated terminal scripts (launch --new-window). */
  launch: join(root, "launch"),
  /** Claude Code hooks for launched sessions (`claude --settings`): they report activity to the panel. */
  claudeSettings: join(root, "claude-settings.json"),
  /** Claude Code sessions reported by those hooks, read by the panel. */
  sessions: join(root, "sessions"),
  /** The user's artist profile: taste, fonts, habits. Shared by every project. */
  profile: join(root, "profile.md"),
  /** The user's own skills (one folder per skill with a SKILL.md), synced into projects. */
  userSkills: join(root, "skills"),
  /** Comments of documents that were never saved (saved ones keep them in <folder>/.claude/comments.json). */
  comments: join(root, "comments"),
  /** Default working folder for sessions started while the document is unsaved. */
  workspace: join(root, "workspace"),
};

/** Package root (one level above dist/ or src/). */
export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
export const jsxLibDir = join(packageRoot, "jsx", "lib");
export const panelDir = join(packageRoot, "panel");
export const bundledSkillsDir = join(packageRoot, "skills");
export const serverScript = join(packageRoot, "dist", "index.js");
export const hookScript = join(packageRoot, "dist", "hook.js");
export const EXTENSION_ID = "com.ilmcp.bridge";
/** Name the server is registered under in MCP clients (tool names become mcp__illustrator__*). */
export const SERVER_NAME = "illustrator";

export const SERVER_VERSION: string = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")).version;
/** Bump when the server <-> panel HTTP contract changes. */
export const PROTOCOL = 1;

/** How MCP clients start this server: absolute node + script, so it works without PATH. */
export function serverSpec(): { command: string; args: string[] } {
  return { command: process.execPath, args: [serverScript] };
}

/** ExtensionBundleVersion from a CEP manifest. */
export function manifestVersion(xml: string): string | null {
  const m = xml.match(/ExtensionBundleVersion="([^"]+)"/);
  return m ? m[1] : null;
}

export function bundledPanelVersion(): string | null {
  try {
    return manifestVersion(readFileSync(join(panelDir, "CSXS", "manifest.xml"), "utf8"));
  } catch {
    return null;
  }
}

export interface UserConfig {
  /** macOS app used for "Open in Terminal" (default "Terminal"), e.g. "iTerm". */
  terminal?: string;
  /** Full command template for a new window; {script} is replaced by the script path. Overrides `terminal`. */
  terminalCommand?: string;
  /** Command for the "Custom command" assistant. Placeholders: {node} {server} {mcpConfig} {cwd}. */
  customCommand?: string;
  /** Folder to start assistants in when the document is not saved (default: <shared folder>/workspace). */
  workingDir?: string;
  /** Create/refresh a .claude folder next to saved .ai files (default true). */
  projectContext?: boolean;
  /** Permission mode for new and unsaved projects: ask | standard | all (default) | yolo. */
  permissions?: string;
}

export function readConfig(): UserConfig {
  try {
    const c = JSON.parse(readFileSync(paths.config, "utf8").replace(/^﻿/, ""));
    return c && typeof c === "object" ? c : {};
  } catch {
    return {};
  }
}

export function writeConfig(patch: UserConfig) {
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(paths.config, JSON.stringify({ ...readConfig(), ...patch }, null, 2) + "\n", "utf8");
}

/** JSON for the panel: non-ASCII escaped, so it survives any pipe/locale. */
export function asciiJson(v: unknown, indent?: number): string {
  return JSON.stringify(v, null, indent).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}
