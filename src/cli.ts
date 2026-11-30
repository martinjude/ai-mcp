import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { connection, writeInstallInfo } from "./bridge.js";
import { getEngine } from "./engine.js";
import { bundledPanelVersion, EXTENSION_ID, manifestVersion, packageRoot, panelDir, paths, SERVER_VERSION } from "./paths.js";

/** CEP runtimes to enable unsigned panels for. Illustrator 2020-2026 use CSXS 9-12; later ones are covered ahead of time. */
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
  pointsHere: boolean;
}

function installedInfo(): Installed | null {
  const p = installedPath();
  let st;
  try { st = lstatSync(p); } catch { return null; }
  const link = st.isSymbolicLink();
  const target = link ? (() => { try { return realpathSync(p); } catch { return readlinkSync(p); } })() : null;
  let version: string | null = null;
  try { version = manifestVersion(readFileSync(join(p, "CSXS", "manifest.xml"), "utf8")); } catch { /* broken */ }
  return { mode: link ? "link" : "copy", version, target, pointsHere: !!target && target === realpathSync(panelDir) };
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

export function clientConfig(): string {
  const node = process.execPath;
  const server = join(packageRoot, "dist", "index.js");
  return [
    "Claude Code:",
    `  claude mcp add illustrator -- "${node}" "${server}"`,
    "",
    "Claude Desktop (Settings > Developer > Edit Config, claude_desktop_config.json):",
    JSON.stringify({ mcpServers: { illustrator: { command: node, args: [server] } } }, null, 2)
      .split("\n")
      .map((l) => "  " + l)
      .join("\n"),
    "",
    "Other MCP clients: stdio server, command above.",
    "Optional env vars: ILMCP_DISABLE=scripting,document (hide tool groups), ILMCP_READONLY=1 (inspection tools only).",
  ].join("\n");
}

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
        console.log(`  ✗ ${dest} exists and is not this extension; remove it first.`);
        process.exitCode = 1;
        return;
      }
    }
    rmSync(dest, { recursive: true, force: true });
  }
  if (copy) {
    cpSync(panelDir, dest, { recursive: true });
    console.log(`  ✓ Panel copied to ${dest}`);
    console.log("    (re-run install after updating this server to update the panel)");
  } else {
    symlinkSync(panelDir, dest, process.platform === "win32" ? "junction" : "dir");
    console.log(`  ✓ Panel linked: ${dest} -> ${panelDir}`);
    console.log("    (updates to this folder reach Illustrator automatically; reopen the panel to load them)");
  }
  if (before?.version && before.version !== bundled) console.log(`    updated from v${before.version}`);

  const failed = enableDebugMode();
  console.log(failed.length ? `  ✗ Could not enable unsigned panels for ${failed.join(", ")}` : `  ✓ Unsigned panels enabled (PlayerDebugMode=1 for CSXS ${CSXS_VERSIONS[0]}-${CSXS_VERSIONS[CSXS_VERSIONS.length - 1]})`);

  const ais = findIllustrators();
  console.log(ais.length ? `  ✓ Works with: ${ais.join(", ")} (and future versions)` : "  • No Illustrator installation found in the default location (the panel still installs for any version).");

  console.log("\nNext:");
  console.log("  1. Restart Illustrator (it only looks for new panels at launch).");
  console.log("  2. Open Window > Extensions > Illustrator MCP and dock it anywhere. The dot turns green when a client connects.");
  console.log("  3. Register the server with your MCP client:\n");
  console.log(clientConfig().split("\n").map((l) => "     " + l).join("\n"));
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
  const line = (ok: boolean | null, label: string, detail: string) => console.log(`  ${ok === null ? "•" : ok ? "✓" : "✗"} ${label}: ${detail}`);
  console.log(`illustrator-mcp ${SERVER_VERSION} doctor\n`);
  line(true, "Node", process.version);
  line(true, "Shared folder", paths.root);
  line(true, "Engine", `${engine.version} (hot-loaded by Illustrator on the next call)`);
  const ais = findIllustrators();
  line(ais.length > 0 ? true : null, "Illustrator", ais.length ? ais.join(", ") : "none found in the default location");
  const info = installedInfo();
  if (!info) line(false, "Panel", "not installed (run `illustrator-mcp install`)");
  else if (info.mode === "link") line(info.pointsHere, "Panel", info.pointsHere ? `linked to this server (v${info.version})` : `linked to another folder: ${info.target} (run \`illustrator-mcp install\` to point it here)`);
  else line(info.version === bundled, "Panel", info.version === bundled ? `copied, v${info.version}` : `copied, v${info.version}; this server ships v${bundled} (run \`illustrator-mcp install\`)`);
  const dbg = debugModeStatus();
  const on = CSXS_VERSIONS.filter((v) => dbg[v]);
  line(on.length === CSXS_VERSIONS.length, "Unsigned panels (PlayerDebugMode)", on.length === CSXS_VERSIONS.length ? "enabled" : `enabled for CSXS ${on.join(", ") || "none"}; run \`illustrator-mcp install\``);
  line(conn.state === "connected" || conn.state === "busy", "Bridge", `${conn.state} - ${conn.message}${conn.fix ? `\n      fix: ${conn.fix}` : ""}`);
  if (conn.panel) line(null, "Panel status", `v${conn.panel.panelVersion} in Illustrator ${conn.panel.illustratorVersion}, port ${conn.panel.port}, document "${conn.panel.document ?? "-"}", ${conn.panel.processed} commands handled`);
}

export function runCli(argv: string[]): boolean {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "install":
      cmdInstall(rest);
      return true;
    case "uninstall":
      cmdUninstall();
      return true;
    case "doctor":
      cmdDoctor();
      return true;
    case "config":
      console.log(clientConfig());
      return true;
    case "--version":
    case "-v":
      console.log(SERVER_VERSION);
      return true;
    case "--help":
    case "-h":
    case "help":
      console.log(`illustrator-mcp ${SERVER_VERSION} - MCP server for Adobe Illustrator

Usage:
  illustrator-mcp             run the MCP server over stdio (what MCP clients launch)
  illustrator-mcp install     install the Illustrator MCP panel (works for every Illustrator version)
                              --copy  copy the panel instead of linking it to this folder
  illustrator-mcp uninstall   remove the panel
  illustrator-mcp doctor      diagnose the installation and the live connection
  illustrator-mcp config      print client configuration snippets`);
      return true;
    default:
      return false;
  }
}
