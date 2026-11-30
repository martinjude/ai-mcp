#!/usr/bin/env node
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { setClientName, startPresence } from "./bridge.js";
import { runCli } from "./cli.js";
import { getEngine } from "./engine.js";
import { GUIDE, INSTRUCTIONS } from "./guide.js";
import { SERVER_VERSION } from "./paths.js";
import { allSkills, getSkill } from "./skills.js";
import { allTools } from "./tools/index.js";
import { registerTools } from "./tools/registry.js";

async function main() {
  if (await runCli(process.argv.slice(2))) return;

  const server = new McpServer({ name: "illustrator", title: "Adobe Illustrator", version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  const disabled = new Set((process.env.ILMCP_DISABLE ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const readOnlyOnly = /^(1|true|yes)$/i.test(process.env.ILMCP_READONLY ?? "");
  registerTools(server, allTools, { disabled, readOnlyOnly });

  server.registerResource(
    "guide",
    "illustrator-mcp://guide",
    { title: "Illustrator MCP cookbook", description: "Conventions and worked examples for common Illustrator tasks with this server.", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: GUIDE }] }),
  );

  server.registerResource(
    "skills",
    new ResourceTemplate("illustrator-mcp://skills/{name}", {
      list: async () => ({ resources: allSkills().map((s) => ({ uri: `illustrator-mcp://skills/${s.name}`, name: s.name, description: s.description, mimeType: "text/markdown" })) }),
    }),
    { title: "Illustrator skills", description: "Recipes for Illustrator techniques (After Effects handoff, 3D, halftone, gradients...).", mimeType: "text/markdown" },
    async (uri, vars) => {
      const s = getSkill(String(vars.name));
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: s ? s.content : `No skill named ${vars.name}.` }] };
    },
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
