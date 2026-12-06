import { agentHandlers } from "./agents.js";
import { directoryHandlers } from "./directories.js";
import { mcpHandlers } from "./mcp.js";
import { memoryHandlers } from "./memories.js";
import { sessionHandlers, type CrudHooks } from "./sessions.js";
import { skillHandlers } from "./skills.js";
import type { Handler } from "./util.js";

export type { CrudHooks, LiveState } from "./sessions.js";
export { INSPECT_RETENTION_DAYS, MESSAGE_PAGE_ROUNDS } from "./sessions.js";
export type { Handler } from "./util.js";

/** Every pure-CRUD/settings RPC of METHODS.md (see README-A.md). `hooks` let the runtime (B) plug live state in. */
export const makeCrudHandlers = (hooks: CrudHooks = {}): Record<string, Handler> => ({
  ...sessionHandlers(hooks),
  ...agentHandlers,
  ...mcpHandlers,
  ...skillHandlers,
  ...memoryHandlers,
  ...directoryHandlers,
});

export const crudHandlers: Record<string, Handler> = makeCrudHandlers();
