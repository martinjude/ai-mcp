import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Shared folder between the MCP server(s) and the Illustrator panel. Same path the panel computes. */
export function appDataRoot(): string {
  if (process.env.ILMCP_HOME) return process.env.ILMCP_HOME;
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "illustrator-mcp");
  return join(homedir(), "Library", "Application Support", "illustrator-mcp");
}

export const paths = {
  root: appDataRoot(),
  engine: join(appDataRoot(), "engine"),
  captures: join(appDataRoot(), "captures"),
  servers: join(appDataRoot(), "servers"),
  panelInfo: join(appDataRoot(), "panel.json"),
  installInfo: join(appDataRoot(), "install.json"),
};

/** Package root (one level above dist/ or src/). */
export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
export const jsxLibDir = join(packageRoot, "jsx", "lib");
export const panelDir = join(packageRoot, "panel");
export const EXTENSION_ID = "com.ilmcp.bridge";

export const SERVER_VERSION: string = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")).version;
/** Bump when the server <-> panel HTTP contract changes. */
export const PROTOCOL = 1;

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
