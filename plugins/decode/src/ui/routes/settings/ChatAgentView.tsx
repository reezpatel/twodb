import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { artisanClient, type AgentInfo, type ModelInfo } from "../../lib/decode-client.js";
import { AgentView } from "../agents/AgentView.js";

const noop = () => {};

/** Settings page: the one agent behind every chat — the regular agent page (Instruction + Config tabs incl. runner, no Sessions). */
export function ChatAgentView() {
  const [agent, setAgent] = useState<AgentInfo | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    artisanClient
      .getChatAgent()
      .then(setAgent)
      .catch((e: Error) => setError(e.message));
    artisanClient
      .listModels()
      .then(setModels)
      .catch(() => {});
  }, []);

  if (error) return <p className="p-6 text-[13px] text-destructive">{error}</p>;
  if (!agent)
    return (
      <div className="flex flex-1 items-center justify-center text-ink-muted">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  return <AgentView agentId={agent.id} models={models} directories={[]} onStartChat={async () => {}} onOpenSession={noop} onChanged={noop} />;
}
