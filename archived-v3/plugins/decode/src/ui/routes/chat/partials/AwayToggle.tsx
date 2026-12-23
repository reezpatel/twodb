import { useCallback, useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { rpc } from "../../../lib/decode-client.js";
import { ToggleChip } from "@twodb/blocks";

/**
 * Away mode (workspace-wide): while on, the agent's ask_user never blocks —
 * it auto-answers with the recommended option (first option, or "use your
 * best judgment" when there are none). Persisted server-side.
 */
export function AwayToggle() {
  const [away, setAway] = useState<boolean | null>(null);

  useEffect(() => {
    void rpc<{ away?: boolean }>("settings.awayMode.get", {})
      .then((d: { away?: boolean } | null) => setAway(d?.away ?? false))
      .catch(() => setAway(false));
  }, []);

  const toggle = useCallback(() => {
    const next = !(away ?? false);
    setAway(next); // optimistic
    void rpc<{ away?: boolean }>("settings.awayMode.set", { away: next })
      .then((d: { away?: boolean } | null) => setAway(d?.away ?? false))
      .catch(() => setAway((v) => !(v ?? false)));
  }, [away]);

  if (away === null) return null;
  return (
    <ToggleChip
      active={away}
      onClick={toggle}
      title={away ? "Away mode ON — ask_user auto-answers with the recommended option" : "Away mode — auto-answer ask_user with the recommended option"}
    >
      {away ? <Moon className="mr-1 inline size-3" /> : <Sun className="mr-1 inline size-3" />}
      away
    </ToggleChip>
  );
}
