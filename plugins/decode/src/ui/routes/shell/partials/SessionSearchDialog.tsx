import { useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare } from "lucide-react";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogTitle, EmptyState, Input } from "@twodb/blocks";
import type { AgentInfo, SessionInfo } from "../../../lib/decode-client.js";

const MAX_RESULTS = 6;

/** Command-palette style dialog: search sessions by title, show the top matches. */
export function SessionSearchDialog(props: {
  open: boolean;
  sessions: SessionInfo[];
  agents: AgentInfo[];
  onClose: () => void;
  onSelect: (session: SessionInfo) => void;
}) {
  const { open, sessions, agents, onClose, onSelect } = props;
  const agentOf = (s: SessionInfo) => (s.agentId ? agents.find((a) => a.id === s.agentId) : undefined);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? sessions
          .filter((s) => s.title.toLowerCase().includes(q) || (agentOf(s)?.name.toLowerCase().includes(q) ?? false))
          // Prefer prefix matches, then earlier matches.
          .sort((a, b) => a.title.toLowerCase().indexOf(q) - b.title.toLowerCase().indexOf(q))
      : sessions;
    return list.slice(0, MAX_RESULTS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, agents, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => setIndex(0), [query]);

  const pick = (s: SessionInfo | undefined) => {
    if (!s) return;
    onSelect(s);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showClose={false}
        aria-label="Search sessions"
        className="top-[15vh] max-w-lg translate-y-0 gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setIndex((i) => Math.min(i + 1, results.length - 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setIndex((i) => Math.max(i - 1, 0));
          } else if (event.key === "Enter") pick(results[index]);
        }}
      >
        <DialogTitle className="sr-only">Search sessions</DialogTitle>
        <DialogDescription className="sr-only">Search sessions by title or agent and select a result.</DialogDescription>
        <div className="flex items-center border-b border-outline px-3">
          <Input
            ref={inputRef}
            value={query}
            placeholder="Search sessions by title or agent…"
            appearance="bare"
            size="lg"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {results.map((s, i) => (
            <Button
              key={s.id}
              type="button"
              variant={i === index ? "soft" : "ghost"}
              size="compact"
              width="full"
              align="start"
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(s)}
            >
              <MessageSquare />
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
              <Badges session={s} agent={agentOf(s)} />
            </Button>
          ))}
          {results.length === 0 ? <EmptyState size="sm" title="No matching sessions" /> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Type badge (the agent's type for agent chats, else the session type) + the agent's name when there is one. */
function Badges({ session, agent }: { session: SessionInfo; agent?: AgentInfo }) {
  const type = (agent?.type ?? session.type).replace(/_/g, " ");
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Badge>{type}</Badge>
      {agent ? <Badge>{agent.name}</Badge> : null}
    </span>
  );
}
