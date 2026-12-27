import { stateOf } from "@twodb/agent-chat";
import { Loaded, useSettled } from "@twodb/app-kit";
import { Badge, Button, ChoiceChips, EmptyState, OpenRow, OpenRows, PaneHead, Stack, StateDot, Text } from "@twodb/blocks";
import { UsersRound } from "lucide-react";
import { useState } from "react";
import type { NiriInfo, NiriShow } from "../api/membrain.ts";
import { useShows } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { SearchInput } from "../parts/Search.tsx";

const PAGE = 50;
/** What fits in the line below the name. */
const about = (n: NiriInfo) => (n.status === "working" || n.status === "waiting" || n.status === "failed" ? (n.about ?? n.task) : (n.result ?? n.task)).replace(/\s+/g, " ");

/** All workers, those that need something first. */
export function NiriList({ open, onOpen }: { open?: string; onOpen: (id: string) => void }) {
  const show = useShows();
  const [which, setWhich] = useState<NiriShow>("current");
  const [text, setText] = useState("");
  const [most, setMost] = useState(PAGE);
  const search = useSettled(text);
  const list = useRead("niris", "membrain.niri.list", { show: which, search, most });
  return (
    <>
      <PaneHead level={1} title="Niris" about="Workers that Nora started for you" />
      <Stack gap="sm" padding="sm" divider="bottom">
        <SearchInput label="Search in Niris" value={text} onChange={setText} />
        <ChoiceChips<NiriShow> label="Which" value={which} onChange={setWhich} options={[{ value: "current", label: "Current" }, { value: "archived", label: "Archived" }]} />
      </Stack>
      <Stack grow scroll="y">
        <Loaded of={list}>
          {({ niris, more }) =>
            niris.length ? (
              <>
                <OpenRows label="Niris">
                  {niris.map((n) => {
                    const { state, label } = stateOf(n);
                    return (
                      <OpenRow
                        key={n.id}
                        title={n.name}
                        description={about(n)}
                        lines={2}
                        media={<StateDot state={state} label={label} />}
                        time={show.short(n.used)}
                        unread={n.unread}
                        active={n.id === open}
                        actions={n.status === "waiting" ? <Badge size="sm" tone="solid">Asks you</Badge> : n.reply ? undefined : <Badge size="sm">On its own</Badge>}
                        onOpen={() => onOpen(n.id)}
                      />
                    );
                  })}
                </OpenRows>
                {more ? (
                  <Stack align="center" padding="sm">
                    <Button variant="link" onClick={() => setMost(most + PAGE * 2)}>
                      Show more
                    </Button>
                  </Stack>
                ) : null}
              </>
            ) : (
              <EmptyState
                icon={<UsersRound />}
                title={search ? "Nothing found" : which === "archived" ? "Nothing is archived" : "No Niri yet"}
                description={search ? undefined : which === "archived" ? "Niris come here after 14 days without a message. One brings them back." : "Nora starts one when a task takes longer. Ask her for something large."}
              />
            )
          }
        </Loaded>
      </Stack>
      <Stack padding="sm" divider="top">
        <Text variant="caption">Only Nora starts Niris. You can look at them, answer and write to them, and stop them.</Text>
      </Stack>
    </>
  );
}
