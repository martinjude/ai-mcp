import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { paths, readConfig, SERVER_NAME } from "./paths.js";

/*
 * Memory for the agent, in two levels:
 *
 *  1. Per project: a .claude folder next to a saved .ai file
 *       .claude/CLAUDE.md       the user's brief (type of work, style, palette, typography,
 *                               inspirations...), a generated snapshot of the document, working
 *                               rules and dated notes. Claude Code loads it automatically.
 *       .claude/settings.json   Claude Code permissions for this project (ask / standard / all / yolo)
 *       .claude/comments.json   comments pinned on artboards and items (see comments-store.ts)
 *       .claude/skills/         Illustrator skills (see skills.ts)
 *  2. Global: the artist profile (<shared folder>/profile.md): taste, go-to fonts, palettes,
 *     clients, habits, feedback. Given to every session (SessionStart hook, ai_status).
 *
 * Generated parts are marked blocks; everything else belongs to the user (and the agent).
 * Nothing here talks to Illustrator, so the CLI (run by the panel) can use it freely.
 */

const SNAP_BEGIN = "<!-- illustrator-mcp:begin snapshot";
const SNAP_END = "<!-- illustrator-mcp:end snapshot -->";
const BRIEF_BEGIN = "<!-- illustrator-mcp:begin brief";
const BRIEF_END = "<!-- illustrator-mcp:end brief -->";
const NOTES_HEADING = "## Notes";
/** Tools that keep asking for confirmation in the "standard" permission mode. */
export const RISKY_TOOLS = ["run_extendscript", "document_file"];

export function projectContextEnabled(): boolean {
  if (/^(0|false|no|off)$/i.test(process.env.ILMCP_PROJECT_CONTEXT ?? "")) return false;
  return readConfig().projectContext !== false;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const today = () => stamp().slice(0, 10);

/* ------------------------------------------------------------------ project folders */

export interface ProjectTarget {
  /** Folder that holds the .ai and gets the .claude folder. */
  dir: string;
  /** File name of the .ai (for the CLAUDE.md title). */
  title: string;
}

const AI_FILE = /\.(ai|ait|pdf|eps|svg)$/i;
const okDir = (dir: string) => dir !== dirname(dir) && dir !== homedir(); // not the filesystem root or home

/** Folder that gets the .claude directory, or null when it shouldn't get one. */
export function projectDirFor(docPath: string | null | undefined): string | null {
  if (!docPath || !isAbsolute(docPath) || !AI_FILE.test(docPath)) return null;
  const dir = dirname(resolve(docPath));
  return okDir(dir) ? dir : null;
}

export function targetForDoc(docPath: string | null | undefined): ProjectTarget | null {
  const dir = projectDirFor(docPath);
  return dir ? { dir, title: basename(docPath!) } : null;
}

/** A project folder given directly (CLI --dir or the current folder): named after its .ai if there is one. */
export function targetForDir(dir: string): ProjectTarget | null {
  const d = resolve(dir);
  try { if (!statSync(d).isDirectory()) return null; } catch { return null; }
  if (!okDir(d)) return null;
  const ai = readdirSync(d).find((f) => /\.ai$/i.test(f));
  return { dir: d, title: ai ?? basename(d) };
}

/** True when the folder looks like an Illustrator project folder (has an .ai or a .claude/CLAUDE.md from us). */
export function isProjectDir(dir: string): boolean {
  try { return readdirSync(dir).some((f) => /\.ai$/i.test(f)) || existsSync(join(dir, ".claude", "CLAUDE.md")); } catch { return false; }
}

/* ------------------------------------------------------------------ permissions */

export const PERMISSION_MODES = ["ask", "standard", "all", "yolo"] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];
export const PERMISSION_HELP: Record<PermissionMode, string> = {
  ask: "Ask before every Illustrator tool.",
  standard: "Illustrator tools run without asking, except run_extendscript and document_file (open/save/close).",
  all: "Every Illustrator tool runs without asking (shell commands and file edits still ask).",
  yolo: "Nothing asks: Illustrator tools, shell commands and file edits all run without confirmation.",
};

const SERVER_RULE = `mcp__${SERVER_NAME}`;
const isOurRule = (r: unknown) => typeof r === "string" && (r === SERVER_RULE || r.startsWith(`${SERVER_RULE}__`));

export function isPermissionMode(v: unknown): v is PermissionMode {
  return typeof v === "string" && (PERMISSION_MODES as readonly string[]).includes(v);
}

/** Mode for projects that haven't chosen one, and for unsaved documents (config.json "permissions"). */
export function defaultPermissionMode(): PermissionMode {
  const p = readConfig().permissions;
  return isPermissionMode(p) ? p : "all";
}

function readSettings(file: string): any {
  if (!existsSync(file)) return null;
  const s = JSON.parse(readFileSync(file, "utf8"));
  if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error(`${file} is not a JSON object.`);
  return s;
}

function modeOf(s: any): PermissionMode | null {
  const p = s?.permissions;
  if (!p || typeof p !== "object") return null;
  if (p.defaultMode === "bypassPermissions") return "yolo";
  const allow: unknown[] = Array.isArray(p.allow) ? p.allow : [];
  const ask: unknown[] = Array.isArray(p.ask) ? p.ask : [];
  if (!allow.includes(SERVER_RULE) && !allow.includes(`${SERVER_RULE}__*`)) return [...allow, ...ask].some(isOurRule) ? "ask" : null;
  return ask.includes(`${SERVER_RULE}__run_extendscript`) ? "standard" : "all";
}

/** The project's mode from .claude/settings.json, or null when it hasn't been set (the default applies). */
export function readPermissionMode(dir: string): PermissionMode | null {
  try {
    const s = readSettings(join(dir, ".claude", "settings.json"));
    return s ? modeOf(s) : null;
  } catch {
    return null;
  }
}

/**
 * Write the mode into .claude/settings.json. Only illustrator rules (and defaultMode when it is
 * bypassPermissions) are touched; every other setting and rule is kept.
 */
export function applyPermissionMode(dir: string, mode: PermissionMode): string {
  const file = join(dir, ".claude", "settings.json");
  const s = readSettings(file) ?? {};
  const perms = s.permissions && typeof s.permissions === "object" ? s.permissions : (s.permissions = {});
  for (const k of ["allow", "ask"]) perms[k] = (Array.isArray(perms[k]) ? perms[k] : []).filter((r: unknown) => !isOurRule(r));
  if (mode !== "ask") perms.allow.push(SERVER_RULE);
  if (mode === "standard") perms.ask.push(...RISKY_TOOLS.map((t) => `${SERVER_RULE}__${t}`));
  if (mode === "yolo") perms.defaultMode = "bypassPermissions";
  else if (perms.defaultMode === "bypassPermissions") delete perms.defaultMode;
  // "ask" must still be recognizable as a choice: keep an explicit ask rule for the server.
  if (mode === "ask") perms.ask.push(SERVER_RULE);
  for (const k of ["allow", "ask"]) if (!perms[k].length) delete perms[k];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(s, null, 2) + "\n", "utf8");
  return file;
}

/* ------------------------------------------------------------------ sectioned markdown (brief, profile) */

export interface SectionDef {
  key: string;
  heading: string;
  aliases: string[];
  /** Shown in editors (the panel) as a placeholder. */
  hint: string;
}
export type Sections = Record<string, string> & { intro?: string };

const normHead = (h: string) => h.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

/** `### Heading` sections -> {key: text}. Unknown headings are kept under their own heading. */
export function parseSections(body: string, defs: SectionDef[], placeholder?: string): Sections {
  const out: Sections = {};
  const chunks = body.split(/^### +(.+)$/m);
  const intro = chunks[0].replace(/<!--[\s\S]*?-->/g, "").trim();
  if (intro && intro !== placeholder) out.intro = intro;
  for (let i = 1; i < chunks.length; i += 2) {
    const heading = chunks[i].trim();
    const text = (chunks[i + 1] ?? "").trim();
    const def = defs.find((d) => d.aliases.includes(normHead(heading)) || normHead(d.heading) === normHead(heading));
    out[def ? def.key : heading] = text;
  }
  return out;
}

export function renderSections(s: Sections, defs: SectionDef[]): string {
  const parts: string[] = [];
  if (s.intro?.trim()) parts.push(s.intro.trim());
  const known = new Set(["intro", ...defs.map((d) => d.key)]);
  for (const d of defs) if (s[d.key]?.trim()) parts.push(`### ${d.heading}\n${s[d.key].trim()}`);
  for (const [k, v] of Object.entries(s)) if (!known.has(k) && v?.trim()) parts.push(`### ${k}\n${v.trim()}`);
  return parts.join("\n\n");
}

/** Section key for a loose name ("fonts", "Typography", "colour palette"...), or the name itself. */
export function sectionKey(name: string, defs: SectionDef[]): string {
  const n = normHead(name);
  const d = defs.find((x) => x.key === name || x.aliases.includes(n) || normHead(x.heading) === n);
  return d ? d.key : name.trim();
}

/* ------------------------------------------------------------------ brief */

export const BRIEF_SECTIONS: SectionDef[] = [
  { key: "work", heading: "Type of work", aliases: ["work", "type", "typeofwork", "kind", "project", "category"], hint: "Poster, social media, motion design (assets for After Effects), branding, illustration, packaging, print, UI..." },
  { key: "deliverables", heading: "Deliverables & formats", aliases: ["deliverables", "formats", "delivery", "sizes", "specs", "deliverablesandformats"], hint: "Sizes, artboards, file formats, deadlines. E.g. 1080x1350 IG post + 1080x1920 story, A2 poster." },
  { key: "style", heading: "Style & look", aliases: ["style", "look", "styleandlook", "visualstyle", "mood", "aesthetic"], hint: "Flat, retro, brutalist, organic, Swiss, halftone textures, 3D... What it should feel like." },
  { key: "palette", heading: "Palette", aliases: ["palette", "colors", "colours", "colorpalette", "colourpalette"], hint: "Hex colors and their roles: #0F172A text, #F97316 accent..." },
  { key: "typography", heading: "Typography", aliases: ["typography", "fonts", "type", "typefaces", "font"], hint: "Fonts to use (and to avoid), weights, sizes, tracking, case." },
  { key: "inspirations", heading: "Inspirations & references", aliases: ["inspirations", "inspiration", "references", "refs", "moodboard", "inspirationsandreferences"], hint: "Artists, links, image paths, moodboards." },
  { key: "audience", heading: "Audience & tone", aliases: ["audience", "tone", "audienceandtone", "target"], hint: "Who it is for, the voice of the copy." },
  { key: "brand", heading: "Brand rules", aliases: ["brand", "brandrules", "brandguidelines", "guidelines", "logo"], hint: "Logo usage, clear space, mandatory elements, do's and don'ts." },
  { key: "production", heading: "Production", aliases: ["production", "print", "printspecs", "prepress", "output", "export", "handoff"], hint: "CMYK/RGB, bleed, DPI, export settings, After Effects handoff rules..." },
  { key: "instructions", heading: "Instructions for the agent", aliases: ["instructions", "instructionsforclaude", "instructionsfortheagent", "rules", "dosanddonts"], hint: "Anything else the agent must always (or never) do." },
];
const BRIEF_PLACEHOLDER = "_Not written yet. Describe the type of work, style, palette, typography and references in the Illustrator MCP panel (Studio > Brief), or tell the agent (it saves them with project_memory set_brief)._";

function briefBlock(b: Sections) {
  const body = renderSections(b, BRIEF_SECTIONS) || BRIEF_PLACEHOLDER;
  return `${BRIEF_BEGIN} (the user's brief: edit it here, in the panel's Brief editor, or ask the agent) -->\n## Project brief\n\n${body}\n${BRIEF_END}`;
}

function parseBriefBlock(block: string): Sections {
  const body = block.replace(/^.*\n/, "").replace(BRIEF_END, "").replace(/^\s*## Project brief\s*\n/, "");
  return parseSections(body, BRIEF_SECTIONS, BRIEF_PLACEHOLDER);
}

/* ------------------------------------------------------------------ snapshot */

export interface Snapshot {
  illustratorVersion?: string;
  document?: { name?: string; path?: string | null; colorMode?: string; rulerUnits?: string | null };
  artboards?: { index: number; name: string; width: number; height: number }[];
  layers?: { name: string; items: number; locked?: boolean; hidden?: boolean }[];
  fonts?: string[];
  colors?: string[];
  swatches?: string[];
  images?: { linked: number; embedded: number; missing: string[]; files: string[] };
  counts?: Record<string, number>;
  truncated?: boolean;
}

const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");

function snapshotMarkdown(s: Snapshot | undefined): string {
  if (!s) return "_Not captured yet. It fills in the first time the agent talks to Illustrator with this document open._";
  const out: string[] = [];
  const d = s.document ?? {};
  const facts = [`Illustrator ${s.illustratorVersion ?? "?"}`];
  if (d.name) facts.push(d.name);
  if (d.colorMode) facts.push(`${d.colorMode} document`);
  if (s.counts?.items !== undefined) facts.push(`${s.counts.items} items`);
  out.push(`_Updated ${stamp()} · ${facts.join(" · ")}_`);
  if (s.artboards?.length) {
    out.push("", "| # | Artboard | Size (pt) |", "|---|---|---|");
    for (const a of s.artboards.slice(0, 40)) out.push(`| ${a.index} | ${cell(a.name)} | ${a.width}x${a.height} |`);
    if (s.artboards.length > 40) out.push("", `_${s.artboards.length - 40} more artboards._`);
  }
  if (s.layers?.length) out.push("", `**Layers** (top first): ${s.layers.map((l) => `${l.name} (${l.items}${l.locked ? ", locked" : ""}${l.hidden ? ", hidden" : ""})`).join(" · ")}`);
  if (s.fonts?.length) out.push("", `**Fonts in use:** ${s.fonts.join(", ")}`);
  if (s.colors?.length) out.push("", `**Colors in use** (most used first): ${s.colors.join(", ")}`);
  if (s.swatches?.length) out.push("", `**Document swatches:** ${s.swatches.join(", ")}`);
  if (s.images && (s.images.linked || s.images.embedded)) {
    out.push("", `**Images:** ${s.images.linked} linked, ${s.images.embedded} embedded${s.images.files.length ? ` (${s.images.files.join(", ")})` : ""}`);
    if (s.images.missing.length) out.push("", `**Missing links:** ${s.images.missing.join(", ")}`);
  }
  if (s.truncated) out.push("", "_Large document: the scan stopped early, so fonts/colors may be incomplete._");
  return out.join("\n");
}

function snapshotBlock(s?: Snapshot) {
  return `${SNAP_BEGIN} (generated by illustrator-mcp; edits inside this block are overwritten) -->\n## Document snapshot\n\n${snapshotMarkdown(s)}\n${SNAP_END}`;
}

/* ------------------------------------------------------------------ CLAUDE.md */

export const WORKING_RULES = `## Working on this project
- Call \`ai_status\` first: it returns the connection, the brief, notes, the artist profile and open comments.
- **Plan mode is for direction, not production.** While planning, only look (ai_status, get_document,
  list_items, get_item, capture_view, list_comments, project_memory read, get_skill) and discuss layout,
  hierarchy, typography, color and references. Never modify the document, run scripts or export until
  the plan is approved.
- Follow the **Project brief** and the user's **artist profile**: type of work, style, palette, fonts.
- **Comments** are the user's requests pinned on artboards and items (numbered orange pins). Address them
  with \`list_comments\`: look at each target with \`capture_view\`, make the change, then
  \`resolve_comment\` with a one-line summary of what you did. Ask with \`reply_comment\` when unclear.
- Look before editing (\`list_items\`, \`get_document\` for the selection), name every item you create,
  and check the result with \`capture_view\`.
- Use the Illustrator **skills** for techniques (After Effects handoff, 3D, halftone, gradients, layouts):
  they are in .claude/skills, or \`get_skill\`.
- Save before risky operations. Never close or overwrite the user's work without asking.
- Remember: when the user states a lasting preference about their taste, fonts, palettes or habits, save
  it with \`project_memory update_profile\`. Record project decisions with \`project_memory add_note\`,
  and brief topics (style, palette, typography...) with \`project_memory set_brief\`.`;

function claudeMd(title: string, s?: Snapshot) {
  return `# ${title.replace(AI_FILE, "")}: Illustrator project

This folder holds the Illustrator document \`${title}\`. The agent works on it through the
\`${SERVER_NAME}\` MCP server (illustrator-mcp). Claude Code loads this file automatically when started here.

${briefBlock({})}

${snapshotBlock(s)}

${WORKING_RULES}

${NOTES_HEADING}
<!-- Decisions, conventions and preferences for this project, newest last. -->
`;
}

function writeIfChanged(file: string, content: string, written: string[]) {
  const cur = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (cur === content) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  written.push(file);
}

/** Replace the block between `begin...` and `end`, or insert it before `before` (or at the end). */
function putBlock(txt: string, begin: string, end: string, block: string, before?: string): string {
  const a = txt.indexOf(begin), b = txt.indexOf(end);
  if (a >= 0 && b > a) return txt.slice(0, a) + block + txt.slice(b + end.length);
  const at = before ? txt.indexOf(before) : -1;
  if (at >= 0) return txt.slice(0, at) + block + "\n\n" + txt.slice(at);
  return txt.replace(/\s*$/, "\n\n") + block + "\n";
}

export interface ContextResult {
  dir: string;
  claudeMd: string;
  written: string[];
  warnings: string[];
}

/** Hook for skills.ts (avoids an import cycle): copies skills into the project. */
let skillSync: ((dir: string, written: string[]) => void) | null = null;
export function onEnsureContext(fn: (dir: string, written: string[]) => void) {
  skillSync = fn;
}

/**
 * Create the .claude folder (first time: CLAUDE.md, settings.json with the default permission mode)
 * and refresh the snapshot block when a snapshot is given. Never talks to Illustrator. Returns null
 * when disabled.
 */
export function ensureContext(t: ProjectTarget, snapshot?: Snapshot): ContextResult | null {
  if (!projectContextEnabled() || !existsSync(t.dir)) return null;
  const base = join(t.dir, ".claude");
  const mdFile = join(base, "CLAUDE.md");
  const written: string[] = [];
  const warnings: string[] = [];
  try {
    if (!existsSync(mdFile)) {
      writeIfChanged(mdFile, claudeMd(t.title, snapshot), written);
      try {
        if (readPermissionMode(t.dir) === null) written.push(applyPermissionMode(t.dir, defaultPermissionMode()));
      } catch (e: any) {
        warnings.push(`${join(base, "settings.json")}: ${e?.message ?? e}; left unchanged.`);
      }
    } else if (snapshot) {
      const cur = readFileSync(mdFile, "utf8");
      const block = snapshotBlock(snapshot);
      const a = cur.indexOf(SNAP_BEGIN), b = cur.indexOf(SNAP_END);
      // The timestamp changes every time; only rewrite when the facts changed.
      const facts = (x: string) => x.replace(/_Updated [^·]*·/, "");
      if (!(a >= 0 && b > a && facts(cur.slice(a, b + SNAP_END.length)) === facts(block))) writeIfChanged(mdFile, putBlock(cur, SNAP_BEGIN, SNAP_END, block, "## Working"), written);
    }
    skillSync?.(t.dir, written);
  } catch (e: any) {
    warnings.push(`Could not write ${base}: ${e?.message ?? e}`);
  }
  return { dir: t.dir, claudeMd: mdFile, written, warnings };
}

export function ensureDocContext(docPath: string | null | undefined, snapshot?: Snapshot): ContextResult | null {
  const t = targetForDoc(docPath);
  return t ? ensureContext(t, snapshot) : null;
}

function claudeMdText(dir: string): string | null {
  const f = join(dir, ".claude", "CLAUDE.md");
  return existsSync(f) ? readFileSync(f, "utf8") : null;
}

export function readBrief(dir: string): Sections {
  const txt = claudeMdText(dir);
  if (!txt) return {};
  const a = txt.indexOf(BRIEF_BEGIN), b = txt.indexOf(BRIEF_END);
  return a >= 0 && b > a ? parseBriefBlock(txt.slice(a, b + BRIEF_END.length)) : {};
}

/** The brief as markdown sections, or null when it is empty. */
export function briefText(dir: string): string | null {
  return renderSections(readBrief(dir), BRIEF_SECTIONS) || null;
}

/**
 * Update the brief. Fields in `patch` replace the current ones (an empty string clears a field);
 * fields not mentioned are kept unless `replace` is true. Keys may be loose names ("fonts").
 */
export function writeBrief(t: ProjectTarget, patch: Record<string, unknown>, replace = false): string {
  const ctx = ensureContext(t);
  if (!ctx) throw new Error("Project context files are turned off (projectContext: false / ILMCP_PROJECT_CONTEXT=0).");
  const next: Sections = replace ? {} : readBrief(t.dir);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue;
    next[k === "intro" ? "intro" : sectionKey(k, BRIEF_SECTIONS)] = String(v);
  }
  const txt = readFileSync(ctx.claudeMd, "utf8");
  writeFileSync(ctx.claudeMd, putBlock(txt, BRIEF_BEGIN, BRIEF_END, briefBlock(next), SNAP_BEGIN), "utf8");
  return ctx.claudeMd;
}

/** The "Notes" section of a project's CLAUDE.md (without its heading), or null. */
export function readNotes(dir: string): string | null {
  const txt = claudeMdText(dir);
  if (!txt) return null;
  const i = txt.indexOf(`\n${NOTES_HEADING}`);
  if (i < 0) return null;
  const body = txt.slice(i + NOTES_HEADING.length + 1).replace(/<!--[\s\S]*?-->/g, "").trim();
  return body || null;
}

/** Append a dated bullet to the Notes section (created if the user removed it). */
export function addNote(t: ProjectTarget, text: string): string {
  const ctx = ensureContext(t);
  if (!ctx) throw new Error("Project context files are turned off.");
  let txt = readFileSync(ctx.claudeMd, "utf8");
  if (!txt.includes(`\n${NOTES_HEADING}`)) txt = txt.replace(/\s*$/, `\n\n${NOTES_HEADING}\n`);
  const line = `- ${today()}: ${text.trim().replace(/\s*\n\s*/g, " ")}`;
  // Notes is the last section unless the user added more after it: insert before the next "## ".
  const start = txt.indexOf(`\n${NOTES_HEADING}`) + 1;
  const next = txt.indexOf("\n## ", start + NOTES_HEADING.length);
  if (next < 0) txt = txt.replace(/\s*$/, "\n") + line + "\n";
  else txt = txt.slice(0, next).replace(/\s*$/, "\n") + line + "\n" + txt.slice(next);
  writeFileSync(ctx.claudeMd, txt, "utf8");
  return ctx.claudeMd;
}

/* ------------------------------------------------------------------ artist profile (global) */

export const PROFILE_SECTIONS: SectionDef[] = [
  { key: "about", heading: "About me", aliases: ["about", "aboutme", "me", "role", "who"], hint: "Your role and specialties: motion designer, illustrator, art director, studio..." },
  { key: "taste", heading: "Taste & style", aliases: ["taste", "style", "tasteandstyle", "likes", "aesthetic"], hint: "What you love: generous whitespace, bold grotesks, grain, flat color, 70s posters..." },
  { key: "dislikes", heading: "Dislikes", aliases: ["dislikes", "hates", "avoid", "never", "donts"], hint: "What to avoid: drop shadows, centered everything, stock gradients..." },
  { key: "fonts", heading: "Go-to fonts", aliases: ["fonts", "gotofonts", "typography", "typefaces", "type"], hint: "Families you own and like, and when you use them." },
  { key: "palettes", heading: "Favorite palettes", aliases: ["palettes", "palette", "favoritepalettes", "colors", "colours"], hint: "Palettes you come back to (hex)." },
  { key: "clients", heading: "Clients & brands", aliases: ["clients", "brands", "clientsandbrands", "recurringclients"], hint: "Recurring clients and their rules (or where their brand books live)." },
  { key: "habits", heading: "Working habits", aliases: ["habits", "workinghabits", "conventions", "workflow", "naming"], hint: "Layer naming, artboard setup, file structure, how you hand off to After Effects or print." },
  { key: "tools", heading: "Tools, plugins & assets", aliases: ["tools", "plugins", "assets", "toolspluginsandassets", "software"], hint: "Plugins, brushes, texture packs, scripts you have." },
  { key: "feedback", heading: "Feedback log", aliases: ["feedback", "feedbacklog", "corrections", "learned"], hint: "Dated lessons from past work (the agent adds to this)." },
];

const PROFILE_HEADER = `# Artist profile
<!-- Shared by every Illustrator project. Edit it here, in the Illustrator MCP panel (Studio > Artist profile),
     or let the agent update it (project_memory update_profile). -->
`;

export function readProfile(): Sections {
  if (!existsSync(paths.profile)) return {};
  const txt = readFileSync(paths.profile, "utf8").replace(/^# .*\n/, "");
  return parseSections(txt, PROFILE_SECTIONS);
}

export function profileText(): string | null {
  return renderSections(readProfile(), PROFILE_SECTIONS) || null;
}

function saveProfile(p: Sections): string {
  mkdirSync(dirname(paths.profile), { recursive: true });
  writeFileSync(paths.profile, `${PROFILE_HEADER}\n${renderSections(p, PROFILE_SECTIONS)}\n`, "utf8");
  return paths.profile;
}

/** Replace sections of the profile (an empty string clears one); `replace` starts from scratch. */
export function writeProfile(patch: Record<string, unknown>, replace = false): string {
  const next: Sections = replace ? {} : readProfile();
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue;
    next[k === "intro" ? "intro" : sectionKey(k, PROFILE_SECTIONS)] = String(v);
  }
  return saveProfile(next);
}

/** Add to one section: a dated bullet for the feedback log, a plain bullet elsewhere. */
export function appendProfile(section: string, text: string): string {
  const p = readProfile();
  const key = sectionKey(section, PROFILE_SECTIONS);
  const line = `- ${key === "feedback" ? `${today()}: ` : ""}${text.trim().replace(/\s*\n\s*/g, " ")}`;
  p[key] = p[key]?.trim() ? `${p[key].trim()}\n${line}` : line;
  return saveProfile(p);
}
