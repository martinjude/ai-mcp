import { commentTools } from "./comments.js";
import { createTools } from "./create.js";
import { documentTools } from "./document.js";
import { editTools, structureTools } from "./edit.js";
import { inspectTools } from "./inspect.js";
import { projectTools } from "./project.js";
import type { ToolDef } from "./registry.js";

export const allTools: ToolDef[] = [...inspectTools, ...commentTools, ...createTools, ...editTools, ...structureTools, ...documentTools, ...projectTools];
