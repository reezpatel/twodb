import type { AgentRow, CanvasRow, SessionRow } from "./rows.js";
import type { LayerClient } from "../clients/layer.js";
import { canvasOut } from "./serializers.js";

/** Directory-agent canvases are session-local; configured-agent canvases live at agent level. */
export function canvasOwner(session: SessionRow, agent: AgentRow): { sessionId: string } | { agentId: string } {
  return !session.agent_id || agent.type === "directory" ? { sessionId: session.id } : { agentId: agent.id };
}

/** Canvas rows + their markdown fetched from Layer (`doc.get`); a failing/unreachable layer yields markdown ''. */
export async function canvasesWithContent(layer: Pick<LayerClient, "getDoc">, rows: ReadonlyArray<CanvasRow>) {
  return Promise.all(
    rows.map(async (row) => {
      const doc = await layer.getDoc(row.resource_id).catch(() => null);
      return canvasOut(row, doc);
    }),
  );
}
