import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GUIDE } from "./guide.js";
import { bundledSkillsDir, paths, SERVER_NAME, SERVER_VERSION } from "./paths.js";
import { onEnsureContext } from "./project-context.js";

/*
 * Illustrator skills: recipes for techniques (After Effects handoff, 3D, halftone, gradients...).
 *  - bundled: <repo>/skills/<name>/SKILL.md, plus "illustrator" generated from the cookbook
 *  - user:    <shared folder>/skills/<name>/SKILL.md (made with the panel's Skills editor or by hand)
 * They are copied into each project's .claude/skills/ (Claude Code loads them on demand), and served
 * through get_skill / illustrator-mcp://skills/<name> for other MCP clients.
 * Copies carry a mark; a copy whose mark was removed is the user's and is never overwritten.
 */

export interface Skill {
  name: string;
  description: string;
  source: "bundled" | "user";
  file: string | null;
  content: string;
}

const MARK = "<!-- illustrator-mcp skill";
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function frontMatter(md: string): { name?: string; description?: string } {
  const m = md.match(/^---\s*\n([\s\S]*?)\n---/);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w[\w-]*)\s*:\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
  }
  return out;
}

function cookbookSkill(): Skill {
  const content = `---
name: illustrator
description: Cookbook for driving Adobe Illustrator through the ${SERVER_NAME} MCP tools - coordinates, shapes, paths, SVG import, text, layout, pathfinder, masks, export, and the ES3 rules for run_extendscript. Use before building or changing artwork.
---

${GUIDE}
## run_extendscript (last resort)
ExtendScript is ES3: no let/const, arrow functions, template strings, JSON, Array#forEach/map/filter,
Object.keys or String#trim. \`return\` sends back a value; \`log(...)\` collects messages.
Helpers: toArtboard([x, y]) / toDocument([x, y]) convert between document and artboard coordinates.
`;
  return { name: "illustrator", description: frontMatter(content).description ?? "", source: "bundled", file: null, content };
}

function readSkillDir(dir: string, source: Skill["source"]): Skill[] {
  if (!existsSync(dir)) return [];
  const out: Skill[] = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const file = join(dir, d.name, "SKILL.md");
    if (!existsSync(file)) continue;
    const content = readFileSync(file, "utf8");
    const fm = frontMatter(content);
    out.push({ name: fm.name || d.name, description: fm.description ?? "", source, file, content });
  }
  return out;
}

/** Every skill available, bundled first; a user skill with the same name replaces the bundled one. */
export function allSkills(): Skill[] {
  const map = new Map<string, Skill>();
  for (const s of [cookbookSkill(), ...readSkillDir(bundledSkillsDir, "bundled"), ...readSkillDir(paths.userSkills, "user")]) map.set(s.name, s);
  return [...map.values()];
}

export function getSkill(name: string): Skill | null {
  const n = name.trim().toLowerCase();
  return allSkills().find((s) => s.name.toLowerCase() === n) ?? null;
}

/* ------------------------------------------------------------------ per-project settings */

const projectSettingsFile = (dir: string) => join(dir, ".claude", "illustrator-mcp.json");

export function readProjectSettings(dir: string): { disabledSkills?: string[] } {
  try { return JSON.parse(readFileSync(projectSettingsFile(dir), "utf8")); } catch { return {}; }
}

function writeProjectSettings(dir: string, s: { disabledSkills?: string[] }) {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(projectSettingsFile(dir), JSON.stringify(s, null, 2) + "\n", "utf8");
}

export function setSkillEnabled(dir: string, name: string, enabled: boolean): string[] {
  const s = readProjectSettings(dir);
  const off = new Set(s.disabledSkills ?? []);
  if (enabled) off.delete(name);
  else off.add(name);
  s.disabledSkills = [...off].sort();
  writeProjectSettings(dir, s);
  const written: string[] = [];
  syncSkills(dir, written);
  return written;
}

/* ------------------------------------------------------------------ sync into a project */

function withMark(s: Skill): string {
  const mark = `${MARK} (${s.source}, illustrator-mcp v${SERVER_VERSION}). Updated automatically; delete this line to keep your own edits. -->`;
  const fm = s.content.match(/^---\s*\n[\s\S]*?\n---\s*\n?/);
  return fm ? `${fm[0]}${mark}\n${s.content.slice(fm[0].length)}` : `${mark}\n${s.content}`;
}

/** Copy enabled skills into <dir>/.claude/skills, remove our copies of disabled ones. */
export function syncSkills(dir: string, written: string[]) {
  const off = new Set(readProjectSettings(dir).disabledSkills ?? []);
  const base = join(dir, ".claude", "skills");
  for (const s of allSkills()) {
    if (!SLUG.test(s.name)) continue;
    const file = join(base, s.name, "SKILL.md");
    const cur = existsSync(file) ? readFileSync(file, "utf8") : null;
    if (cur !== null && !cur.includes(MARK)) continue; // the user's own version
    if (off.has(s.name)) {
      if (cur !== null) { rmSync(join(base, s.name), { recursive: true, force: true }); written.push(file); }
      continue;
    }
    const next = withMark(s);
    if (cur === next) continue;
    mkdirSync(join(base, s.name), { recursive: true });
    writeFileSync(file, next, "utf8");
    written.push(file);
  }
}

onEnsureContext(syncSkills);

/** A new user skill from a template; returns its file. */
export function createUserSkill(name: string, description?: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64);
  if (!SLUG.test(slug)) throw new Error("Give the skill a name made of letters and numbers, e.g. 'risograph-print'.");
  const file = join(paths.userSkills, slug, "SKILL.md");
  if (existsSync(file)) return file;
  mkdirSync(join(paths.userSkills, slug), { recursive: true });
  writeFileSync(
    file,
    `---
name: ${slug}
description: ${(description || `How to do ${slug.replace(/-/g, " ")} in Illustrator. Use when the user asks for it.`).replace(/\n/g, " ")}
---

# ${slug.replace(/-/g, " ")}

## When to use
Describe when the agent should reach for this technique.

## Steps
1. With the illustrator MCP tools, e.g. \`draw_shape\`, \`set_style\`, \`apply_effect\`, \`menu_command\`.
2. ...

## Checks
- capture_view and compare with the expected look.
`,
    "utf8",
  );
  return file;
}
