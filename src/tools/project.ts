import { z } from "zod";
import { BridgeError, call } from "../bridge.js";
import { loadComments } from "../comments-store.js";
import { paths } from "../paths.js";
import {
  addNote, appendProfile, BRIEF_SECTIONS, briefText, ensureDocContext, profileText, PROFILE_SECTIONS, projectContextEnabled, projectDirFor,
  readNotes, type Snapshot, targetForDoc, writeBrief, writeProfile,
} from "../project-context.js";
import { allSkills, getSkill } from "../skills.js";
import { fail, ok, type ToolDef } from "./registry.js";

/* ------------------------------------------------------------------ snapshot refresh */

const lastRefresh = new Map<string, number>();
const inFlight = new Set<string>();
const REFRESH_MS = 2 * 60 * 1000;

/** Read the document overview from Illustrator and write it into .claude/CLAUDE.md. */
export async function refreshContext(): Promise<{ snap: Snapshot; ctx: ReturnType<typeof ensureDocContext> }> {
  const snap = await call<Snapshot>("doc_snapshot", {}, { timeoutMs: 30_000 });
  const path = snap?.document?.path ?? null;
  if (path) lastRefresh.set(path, Date.now());
  return { snap, ctx: projectContextEnabled() ? ensureDocContext(path, snap) : null };
}

/** Fire-and-forget refresh, at most once every 2 minutes per document unless forced. */
export function scheduleRefresh(docPath: string | null | undefined, force = false) {
  if (!docPath || !projectContextEnabled() || !projectDirFor(docPath) || inFlight.has(docPath)) return;
  if (!force && Date.now() - (lastRefresh.get(docPath) ?? 0) < REFRESH_MS) return;
  lastRefresh.set(docPath, Date.now());
  inFlight.add(docPath);
  refreshContext()
    .catch(() => { /* best effort: Illustrator busy or disconnected */ })
    .finally(() => inFlight.delete(docPath));
}

const cap = (s: string | null, n: number) => (s && s.length > n ? s.slice(0, n) + "\n…(truncated; project_memory read for all)" : s);

/** What ai_status adds about the active document: brief, notes, profile, open comments. */
export function memoryFor(doc: { name: string; path: string | null } | null) {
  const out: Record<string, unknown> = {};
  const profile = profileText();
  out.artistProfile = profile ? cap(profile, 3000) : `Empty. Learn the user's taste and save it with project_memory update_profile (file: ${paths.profile}).`;
  if (!doc) return out;
  const dir = projectDirFor(doc.path);
  if (dir) {
    scheduleRefresh(doc.path);
    out.project = { folder: dir, memoryFile: `${dir}/.claude/CLAUDE.md`, brief: cap(briefText(dir), 4000) ?? "Empty: ask the user about the type of work, style, palette and fonts, then project_memory set_brief.", notes: cap(readNotes(dir), 3000) ?? undefined };
  } else {
    out.project = { note: "The document is not saved yet: the project brief and notes start once it is saved (document_file save_as)." };
  }
  const open = loadComments(doc).comments.filter((c) => c.status === "open");
  if (open.length) out.openComments = { count: open.length, first: open.slice(0, 6).map((c) => `#${c.n} on ${c.label ?? "artboard"}: ${c.text.slice(0, 120)}`), next: "list_comments" };
  return out;
}

/* ------------------------------------------------------------------ tools */

const sectionNames = (defs: typeof BRIEF_SECTIONS) => defs.map((d) => `${d.key} (${d.heading})`).join(", ");

export const projectTools: ToolDef[] = [
  {
    name: "project_memory",
    title: "Project memory & artist profile",
    category: "document",
    description:
      "Long-term memory. The PROJECT brief and notes live in .claude/CLAUDE.md next to the saved .ai; the user's ARTIST PROFILE (taste, fonts, " +
      "palettes, habits, feedback) is shared by every project. Operations: read; set_brief {brief: {section: text}}; add_note {text} " +
      "(a dated decision/convention); update_profile {section, text, mode: append (default) | replace}; refresh (re-scan the document). " +
      `Brief sections: ${sectionNames(BRIEF_SECTIONS)}. Profile sections: ${sectionNames(PROFILE_SECTIONS)}. ` +
      "Save lasting preferences the user expresses without being asked (e.g. 'I never use drop shadows' -> update_profile dislikes).",
    input: {
      operation: z.enum(["read", "set_brief", "add_note", "update_profile", "refresh"]).describe("What to do."),
      brief: z.record(z.string()).optional().describe("set_brief: sections to write, e.g. {work: 'Gig poster, A2', palette: '#111 / #F5E6C8 / #E4572E'}. Empty string clears a section."),
      text: z.string().optional().describe("add_note / update_profile: the text."),
      section: z.string().optional().describe("update_profile: which section (taste, dislikes, fonts, palettes, clients, habits, tools, feedback, about)."),
      mode: z.enum(["append", "replace"]).optional().describe("update_profile: append a bullet (default) or replace the section."),
    },
    readOnly: false,
    handler: async (a) => {
      try {
        if (a.operation === "update_profile") {
          if (!a.text?.trim() && a.mode !== "replace") throw new BridgeError("BAD_VALUE", "update_profile needs `text`.");
          const section = a.section ?? "feedback";
          const file = a.mode === "replace" ? writeProfile({ [section]: a.text ?? "" }) : appendProfile(section, a.text);
          return ok({ file, section, profile: profileText() });
        }
        const { snap, ctx } = await refreshContext();
        const doc = snap.document ?? { name: "", path: null };
        const t = targetForDoc(doc.path);
        if (a.operation === "read" || a.operation === "refresh") {
          return ok({
            document: doc,
            memoryFile: ctx?.claudeMd ?? null,
            brief: t ? briefText(t.dir) : null,
            notes: t ? readNotes(t.dir) : null,
            artistProfile: profileText(),
            profileFile: paths.profile,
            snapshot: a.operation === "refresh" ? snap : undefined,
            note: t ? undefined : "The document is not saved: save it (document_file save_as) to get a project brief and notes. The artist profile works anyway.",
          });
        }
        if (!t) throw new BridgeError("PROJECT_NOT_SAVED", "The document has never been saved, so it has no project folder for the brief and notes.", "Save it first (document_file action 'save_as'), or store lasting preferences in the artist profile (update_profile).");
        if (a.operation === "set_brief") {
          if (!a.brief || !Object.keys(a.brief).length) throw new BridgeError("BAD_VALUE", "set_brief needs `brief`, e.g. {style: 'Swiss, lots of whitespace'}.");
          return ok({ file: writeBrief(t, a.brief), brief: briefText(t.dir) });
        }
        if (a.operation === "add_note") {
          if (!a.text?.trim()) throw new BridgeError("BAD_VALUE", "add_note needs `text`.");
          return ok({ file: addNote(t, a.text), notes: readNotes(t.dir) });
        }
        throw new BridgeError("BAD_VALUE", `Unknown operation ${a.operation}.`);
      } catch (e) {
        return fail(e);
      }
    },
  },
  {
    name: "get_skill",
    title: "Illustrator skills",
    category: "inspect",
    readOnly: true,
    description:
      "Recipes for Illustrator techniques: After Effects handoff, classic 3D, halftone, shape gradients, poster layout, social formats, brand kits, " +
      "plus the user's own skills. Call without `name` to list them; with `name` to read one before using the technique.",
    input: { name: z.string().optional().describe("Skill name from the list.") },
    handler: async (a) => {
      try {
        if (!a.name) return ok({ skills: allSkills().map((s) => ({ name: s.name, description: s.description, source: s.source })) });
        const s = getSkill(a.name);
        if (!s) throw new BridgeError("SKILL_NOT_FOUND", `No skill named '${a.name}'.`, `Available: ${allSkills().map((x) => x.name).join(", ")}`);
        return { content: [{ type: "text", text: s.content }] };
      } catch (e) {
        return fail(e);
      }
    },
  },
];
