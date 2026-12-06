import type { Bridge } from "./host.js";
import type { AgentRow, SessionRow } from "../domain/rows.js";

/** Layer client over `bridge.invoke` (delegation decode → layer). Canvas documents are Layer `doc` boards. */
export interface LayerDoc {
  markdown: string;
  version: number;
}

/** Layer group for a canvas: directory agents → `<runner>-<directory>`, configured agents → the agent id. */
export function canvasGroupName(session: Pick<SessionRow, "runner" | "directory">, agent: Pick<AgentRow, "id" | "type">): string {
  if (agent.type !== "directory") return agent.id.slice(0, 100);
  return `${session.runner}-${session.directory}`.slice(0, 100);
}

export function createLayerClient(bridge: Bridge) {
  const call = <T>(method: string, payload: unknown) => bridge("layer", method, payload) as Promise<T>;
  return {
    async createDoc(input: { name: string; markdown: string; groupName: string; spaceId?: string }): Promise<{ id: string }> {
      const board = await call<{ id: string }>("boards.create", {
        name: input.name,
        kind: "doc",
        markdown: input.markdown,
        groupName: input.groupName,
        spaceId: input.spaceId,
      });
      return { id: board.id };
    },
    getDoc: (id: string) => call<LayerDoc>("doc.get", { id }),
    async putDoc(id: string, markdown: string): Promise<void> {
      await call("doc.put", { id, markdown });
    },
    async deleteBoard(id: string): Promise<void> {
      await call("boards.delete", { id });
    },
    async renameBoard(id: string, name: string): Promise<void> {
      await call("boards.update", { id, name });
    },
  };
}
export type LayerClient = ReturnType<typeof createLayerClient>;
