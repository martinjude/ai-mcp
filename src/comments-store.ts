import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { paths } from "./paths.js";
import { projectDirFor } from "./project-context.js";

/*
 * Comments pinned on artboards and items, like Figma comments. Stored per document:
 *   saved document:   <folder>/.claude/comments.json   (several .ai files in a folder share it, keyed by file name)
 *   unsaved document: <shared folder>/comments/<document name>.json
 * Both the panel (through the CLI) and the agent (through MCP tools) edit them; every change re-reads
 * the file and replaces it atomically.
 */

export interface CommentReply {
  author: "user" | "agent";
  text: string;
  time: string;
}

export interface Comment {
  id: string;
  /** Number shown on the pin. */
  n: number;
  text: string;
  author: "user" | "agent";
  status: "open" | "resolved";
  created: string;
  updated?: string;
  resolvedAt?: string;
  artboard: { index: number; name: string };
  /** Pin position in artboard space (top-left origin, y down): the item's top-right corner, or a point. */
  point: { x: number; y: number };
  /** The item the comment is about (Illustrator uuid + name), if any. */
  item?: { id: string; name: string; type?: string } | null;
  /** Other selected items when the comment was made. */
  items?: { id: string; name: string; type?: string }[];
  /** What the target was called when the comment was made ("Title", "3 items", "artboard Poster"). */
  label?: string;
  replies: CommentReply[];
}

export interface DocComments {
  pinsVisible: boolean;
  next: number;
  comments: Comment[];
}

interface StoreFile {
  version: 1;
  documents: Record<string, DocComments>;
}

export interface DocRef {
  name: string;
  path: string | null;
}

export function storeLocation(doc: DocRef): { file: string; key: string } {
  const dir = projectDirFor(doc.path);
  if (dir) return { file: join(dir, ".claude", "comments.json"), key: basename(doc.path!) };
  const safe = doc.name.replace(/[\/\\:*?"<>|]+/g, "_").slice(0, 120) || "Untitled";
  return { file: join(paths.comments, `${safe}.json`), key: doc.name };
}

function readStore(file: string): StoreFile {
  try {
    const s = JSON.parse(readFileSync(file, "utf8"));
    if (s && typeof s === "object" && s.documents) return s;
  } catch { /* new */ }
  return { version: 1, documents: {} };
}

const empty = (): DocComments => ({ pinsVisible: true, next: 1, comments: [] });

export function loadComments(doc: DocRef): DocComments {
  const { file, key } = storeLocation(doc);
  return readStore(file).documents[key] ?? empty();
}

/** Read-modify-write of one document's comments. */
export function updateComments<T>(doc: DocRef, fn: (dc: DocComments) => T): { result: T; data: DocComments; file: string } {
  const { file, key } = storeLocation(doc);
  const store = existsSync(file) ? readStore(file) : { version: 1 as const, documents: {} };
  const dc = store.documents[key] ?? empty();
  const result = fn(dc);
  store.documents[key] = dc;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", "utf8");
  renameSync(tmp, file);
  return { result, data: dc, file };
}

export const nowIso = () => new Date().toISOString();
export const newId = () => `c${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

/** A comment by id, by its pin number ("3", 3, "#3"). */
export function findComment(dc: DocComments, ref: unknown): Comment | null {
  const s = String(ref ?? "").trim().replace(/^#/, "");
  if (!s) return null;
  return dc.comments.find((c) => c.id === s) ?? (/^\d+$/.test(s) ? dc.comments.find((c) => c.n === Number(s)) ?? null : null);
}
