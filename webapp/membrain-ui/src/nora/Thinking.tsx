import { Steps } from "@twodb/agent-chat";
import { Figure, Figures, PaneHead } from "@twodb/blocks";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MessageInfo } from "../api/membrain.ts";
import { turnHost } from "../lib/hosts.ts";
import { count, lasting } from "../lib/text.ts";
import { useNora } from "../parts/context.tsx";
import { useHost, useRead } from "../parts/data.ts";

/** What is behind one message of Nora, or what she does now. Only to look at. */
export function Thinking({ message, onClose }: { message: MessageInfo["id"] | null; onClose: () => void }) {
  const host = useHost();
  const last = useNora((s) => s.messages.findLast((m) => m.nora && m.steps)?.id);
  const working = useNora((s) => s.status) === "working" && (message === null || message === last);
  const about = useNora((s) => s.about);
  // "Now" goes on with the next turn when that begins.
  const [turns, setTurns] = useState(0);
  const was = useRef(working);
  useEffect(() => {
    if (working && !was.current && message === null) setTurns((n) => n + 1);
    was.current = working;
  }, [working, message]);
  const steps = useMemo(() => turnHost(host, message), [host, message, turns]); // eslint-disable-line react-hooks/exhaustive-deps -- another turn needs another one
  const { data: t, refetch } = useRead("turn", "membrain.nora.turn", { message });
  useEffect(() => {
    void refetch();
    if (!working) return;
    const timer = setInterval(() => void refetch(), 2_000);
    return () => clearInterval(timer);
  }, [working, turns, refetch]);
  return (
    <>
      <PaneHead title={message === null ? "What Nora does now" : "Behind this message"} about={t?.model} onBack={onClose} onClose={onClose} />
      <Steps
        key={turns}
        label="Steps of Nora"
        host={steps}
        working={working}
        about={about}
        above={
          t ? (
            <Figures>
              <Figure label="Time" value={lasting((t.ended ?? Date.now()) - t.began)} />
              <Figure label="Rounds" value={t.rounds} hint={`${t.calls} calls`} />
              <Figure label="Read" value={count(t.input)} hint={t.cached ? `${count(t.cached)} cached` : "tokens"} />
              <Figure label="Written" value={count(t.output)} hint="tokens" />
            </Figures>
          ) : null
        }
      />
    </>
  );
}
