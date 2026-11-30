import { z } from "zod";
import { BridgeError, call } from "../bridge.js";
import { type Comment, type DocComments, type DocRef, findComment, loadComments, newId, nowIso, storeLocation, updateComments } from "../comments-store.js";
import { bool } from "../schemas.js";
import { fail, ok, type ToolDef } from "./registry.js";

/*
 * Comments: the user pins requests on artboards and items from the panel (Comments tab); the agent
 * lists them, does the work and resolves them. Operations here are shared by the MCP tools and the
 * CLI (`illustrator-mcp comments ...`, run by the panel).
 */

interface Located {
  id: string;
  found: "item" | "point" | "missing_item";
  artboard: { index: number; name: string };
  point: { x: number; y: number };
  item?: { id: string; name: string; type?: string };
  box?: { x: number; y: number; width: number; height: number };
}

const engineComment = (c: Comment) => ({ id: c.id, n: c.n, text: c.text, status: c.status, artboard: c.artboard, point: c.point, item: c.item ?? null });

export async function currentDoc(): Promise<DocRef> {
  const r = await call<{ document: DocRef }>("comment_locate", {}, { timeoutMs: 15_000 });
  return r.document;
}

/** Follow items that moved: store their new pin position, artboard and name. */
function applyLocated(dc: DocComments, located: Located[]) {
  for (const l of located) {
    const c = dc.comments.find((x) => x.id === l.id);
    if (!c || l.found !== "item") continue;
    c.point = l.point;
    c.artboard = l.artboard;
    if (l.item && c.item) c.item = { ...c.item, name: l.item.name, type: l.item.type };
  }
}

/** Redraw the pins of open comments (on the non-printing "ILMCP Comments" layer). */
export async function syncPins(doc: DocRef): Promise<{ data: DocComments; located: Located[]; pins: number }> {
  const dc = loadComments(doc);
  const r = await call<{ located: Located[]; pins: number }>("comment_pins", { comments: dc.comments.filter((c) => c.status === "open").map(engineComment), visible: dc.pinsVisible }, { timeoutMs: 30_000 });
  const { data } = updateComments(doc, (d) => applyLocated(d, r.located));
  return { data, located: r.located, pins: r.pins };
}

export async function addComment(text: string, author: Comment["author"] = "user") {
  if (!text.trim()) throw new BridgeError("BAD_VALUE", "The comment is empty.");
  const t = await call<any>("comment_target", {}, { timeoutMs: 15_000 });
  const doc: DocRef = t.document;
  const { result } = updateComments(doc, (dc) => {
    const c: Comment = {
      id: newId(), n: dc.next++, text: text.trim(), author, status: "open", created: nowIso(),
      artboard: t.artboard, point: t.point, item: t.item ?? null, items: t.items, label: t.label, replies: [],
    };
    dc.comments.push(c);
    return c;
  });
  const sync = await syncPins(doc);
  return { document: doc, comment: result, pins: sync.pins };
}

function mustFind(dc: DocComments, ref: unknown): Comment {
  const c = findComment(dc, ref);
  if (!c) {
    const open = dc.comments.filter((x) => x.status === "open").map((x) => `#${x.n}`);
    throw new BridgeError("COMMENT_NOT_FOUND", `No comment ${String(ref)} on this document.`, open.length ? `Open comments: ${open.join(", ")}. Call list_comments.` : "There are no open comments.");
  }
  return c;
}

export async function changeComment(ref: unknown, change: { reply?: string; status?: Comment["status"]; text?: string; author?: Comment["author"]; remove?: boolean }) {
  const doc = await currentDoc();
  const { result } = updateComments(doc, (dc) => {
    const c = mustFind(dc, ref);
    const time = nowIso();
    if (change.reply?.trim()) c.replies.push({ author: change.author ?? "user", text: change.reply.trim(), time });
    if (change.text?.trim()) c.text = change.text.trim();
    if (change.status && change.status !== c.status) {
      c.status = change.status;
      if (change.status === "resolved") c.resolvedAt = time;
      else delete c.resolvedAt;
    }
    c.updated = time;
    if (change.remove) dc.comments = dc.comments.filter((x) => x !== c);
    return c;
  });
  const sync = await syncPins(doc);
  return { document: doc, comment: change.remove ? { ...result, deleted: true } : result, pins: sync.pins };
}

export async function setPinsVisible(visible: boolean) {
  const doc = await currentDoc();
  updateComments(doc, (dc) => { dc.pinsVisible = visible; });
  const sync = await syncPins(doc);
  return { document: doc, pinsVisible: visible, pins: sync.pins };
}

export async function focusComment(ref: unknown) {
  const doc = await currentDoc();
  const c = mustFind(loadComments(doc), ref);
  return call("comment_focus", { comment: engineComment(c) }, { timeoutMs: 15_000 });
}

export async function listComments(status: "open" | "resolved" | "all" = "open") {
  const doc = await currentDoc();
  const dc = loadComments(doc);
  const list = dc.comments.filter((c) => status === "all" || c.status === status);
  const r = list.length ? await call<{ located: Located[] }>("comment_locate", { comments: list.map(engineComment) }, { timeoutMs: 20_000 }) : { located: [] };
  const where = new Map(r.located.map((l) => [l.id, l]));
  return {
    document: doc,
    file: storeLocation(doc).file,
    open: dc.comments.filter((c) => c.status === "open").length,
    resolved: dc.comments.filter((c) => c.status === "resolved").length,
    comments: list.map((c) => {
      const l = where.get(c.id);
      return {
        n: c.n, id: c.id, status: c.status, text: c.text, author: c.author,
        target: c.label ?? (c.item ? c.item.name || c.item.type : "artboard"),
        artboard: l?.artboard ?? c.artboard,
        item: c.item ? { ...c.item, found: l ? l.found === "item" : undefined, box: l?.box } : null,
        otherItems: c.items?.slice(1).map((i) => i.id),
        point: l?.point ?? c.point,
        replies: c.replies.length ? c.replies : undefined,
        created: c.created,
      };
    }),
  };
}

export const commentTools: ToolDef[] = [
  {
    name: "list_comments",
    title: "List comments",
    category: "inspect",
    readOnly: true,
    description:
      "The user's comments pinned on artboards and items (numbered orange pins, like Figma comments): requests for you to work on. " +
      "Each has a number, the text, the target item (id, current bounds) or artboard point, and replies. Work through open ones: " +
      "capture_view {target: 'items', items: [item.id]} to see the target, make the change, then resolve_comment with a short summary.",
    input: { status: z.enum(["open", "resolved", "all"]).optional().describe("Which comments (default open).") },
    handler: async (a) => {
      try { return ok(await listComments(a.status ?? "open")); } catch (e) { return fail(e); }
    },
  },
  {
    name: "reply_comment",
    title: "Reply to a comment",
    category: "edit",
    description: "Reply in a comment's thread (shown in the panel), e.g. to ask a question about an unclear request. Pass resolve=true when the reply closes it.",
    input: {
      comment: z.union([z.string(), z.number()]).describe("Comment number (as on the pin) or id."),
      text: z.string().describe("Your reply."),
      resolve: bool("Also mark it resolved.").optional(),
    },
    handler: async (a) => {
      try { return ok(await changeComment(a.comment, { reply: a.text, author: "agent", status: a.resolve ? "resolved" : undefined })); } catch (e) { return fail(e); }
    },
  },
  {
    name: "resolve_comment",
    title: "Resolve a comment",
    category: "edit",
    description: "Mark a comment done once you've made the change; its pin disappears. Always say what you did in `summary` (one line); it is shown to the user.",
    input: {
      comment: z.union([z.string(), z.number()]).describe("Comment number (as on the pin) or id."),
      summary: z.string().optional().describe("What you changed, e.g. 'Enlarged the title to 96pt and set it in Druk Wide'."),
    },
    handler: async (a) => {
      try { return ok(await changeComment(a.comment, { reply: a.summary, author: "agent", status: "resolved" })); } catch (e) { return fail(e); }
    },
  },
];
