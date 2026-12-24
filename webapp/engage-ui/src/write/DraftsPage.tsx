import { EmptyState, InboxRow, INBOX_ROW_HEIGHT, Text, Toolbar, VirtualList } from "@twodb/blocks";
import { FileText } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { DraftRow } from "../api/engage.ts";
import { split } from "../lib/draft-html.ts";
import { nameOf } from "../lib/people.ts";
import { useEngage } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { useWrite } from "./open.tsx";

const plain = (html: string) => new DOMParser().parseFromString(split(html).text.replace(/<\/(p|div|li)>|<br>/g, "$& "), "text/html").body.textContent?.trim() ?? "";
const states: Record<string, string> = { queued: "Waits to be sent", sending: "Is being sent", failed: "Was not sent", unsure: "It is not known whether it was sent" };
export const needsHelp = (d: DraftRow) => d.state === "failed" || d.state === "unsure";

/** What was begun, waits, or could not be sent. */
export function DraftsPage() {
  const { show } = useEngage();
  const { open, fresh } = useWrite();
  const drafts = useRead("mail", "engage.draft.list", {});
  // What could not be saved when it was closed. That may only turn out while this page is open.
  useSyncExternalStore(fresh.listen, () => fresh.version);
  const waiting = [...fresh.values()].filter((f) => f.unsaved).map((f) => f.draft);
  return (
    <>
      <Toolbar label="Drafts">
        <Text as="h1" variant="heading" truncate grow>
          Drafts
        </Text>
      </Toolbar>
      <Loaded of={drafts}>
        {(all) => {
          const sorted = [...waiting, ...all.map((d) => d.draft).filter((d) => !waiting.some((w) => w.id === d.id))].sort((a, b) => Number(waiting.includes(b)) - Number(waiting.includes(a)) || Number(needsHelp(b)) - Number(needsHelp(a)) || b.edited_at - a.edited_at);
          return sorted.length ? (
            <VirtualList label="Drafts" count={sorted.length} rowHeight={INBOX_ROW_HEIGHT} keyOf={(i) => sorted[i]!.id}>
              {(i) => {
                const d = sorted[i]!;
                return (
                  <InboxRow
                    title={[...d.recipients, ...d.cc, ...d.bcc].map(nameOf).join(", ") || "Nobody yet"}
                    subject={d.subject || "No subject"}
                    snippet={waiting.includes(d) ? `Not saved: ${fresh.get(d.id)?.unsaved?.why}` : states[d.state] ? `${states[d.state]}${d.problem ? `: ${d.problem}` : ""}` : plain(d.html)}
                    time={d.edited_at || d.send_at ? show.short(d.send_at ?? d.edited_at) : ""}
                    unread={needsHelp(d) || waiting.includes(d)}
                    onOpen={() => open(d.id)}
                  />
                );
              }}
            </VirtualList>
          ) : (
            <EmptyState size="fill" icon={<FileText />} title="No drafts" />
          );
        }}
      </Loaded>
    </>
  );
}
