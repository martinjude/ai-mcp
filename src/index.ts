#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { setClientName, startPresence } from "./bridge.js";
import { runCli } from "./cli.js";
import { getEngine } from "./engine.js";
import { GUIDE, INSTRUCTIONS } from "./guide.js";
import { SERVER_VERSION } from "./paths.js";
import { createTools } from "./tools/create.js";
import { documentTools } from "./tools/document.js";
import { editTools, structureTools } from "./tools/edit.js";
import { inspectTools } from "./tools/inspect.js";
import { registerTools } from "./tools/registry.js";

async function main() {
  if (runCli(process.argv.slice(2))) return;

  const server = new McpServer({ name: "illustrator", title: "Adobe Illustrator", version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  const disabled = new Set((process.env.ILMCP_DISABLE ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const readOnlyOnly = /^(1|true|yes)$/i.test(process.env.ILMCP_READONLY ?? "");
  registerTools(server, [...inspectTools, ...createTools, ...editTools, ...structureTools, ...documentTools], { disabled, readOnlyOnly });

  server.registerResource(
    "guide",
    "illustrator-mcp://guide",
    { title: "Illustrator MCP cookbook", description: "Conventions and worked examples for common Illustrator tasks with this server.", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: GUIDE }] }),
  );

  server.server.oninitialized = () => {
    const c = server.server.getClientVersion();
    if (c) setClientName(c.title ?? c.name);
  };

  getEngine();
  startPresence();
  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
