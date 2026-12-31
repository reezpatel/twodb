import { AgentLog, Figure, Figures, PaneHead, Stack, WorkingLine } from "../../src";
import { formatCount, turns } from "./mock";
import { LogEntries, modelLabel } from "./show";

export function ThinkingPane({ turnId, onClose }: { turnId: string; onClose: () => void }) {
  const turn = turns[turnId] ?? turns["t-m5"]!;
  const live = turnId === "now" || !!turn.working;
  return (
    <Stack fill grow>
      <PaneHead
        title={live ? "What Nora does now" : "Behind this message"}
        about={modelLabel(turn.model)}
        onBack={onClose}
        onClose={onClose}
      />
      <Stack padding="md" divider="bottom">
        <Figures>
          <Figure label="Time" value={turn.duration} />
          <Figure label="Rounds" value={String(turn.rounds)} hint={`${turn.calls} calls`} />
          <Figure label="Read" value={formatCount(turn.input)} hint={turn.cached ? `${formatCount(turn.cached)} cached` : "tokens"} />
          <Figure label="Written" value={formatCount(turn.output)} hint="tokens" />
        </Figures>
      </Stack>
      <AgentLog label="Steps of Nora">
        <LogEntries entries={turn.entries} />
        {live && turn.about ? <WorkingLine>{turn.about}</WorkingLine> : null}
      </AgentLog>
    </Stack>
  );
}
