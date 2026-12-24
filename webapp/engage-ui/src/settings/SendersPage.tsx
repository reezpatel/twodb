import { Button, EmptyState, PageHeader, Row, Rows } from "@twodb/blocks";
import { UserRoundX } from "lucide-react";
import type { SenderRow } from "../api/engage.ts";
import { useHost } from "../parts/context.tsx";
import { useQuickAction, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";

/** What was decided about single senders, to take it back. */
export function SendersPage() {
  const host = useHost();
  const senders = useRead("settings", "engage.sender.list", {});
  const undo = useQuickAction((s: SenderRow) => host.call("engage.sender.save", { address: s.address, blocked: s.blocked ? false : null, show_images: s.show_images ? false : null }), ["settings", "mail"]);
  const about = (s: SenderRow) => [s.blocked ? "Blocked" : "", s.show_images ? "Pictures are always shown" : ""].filter(Boolean).join(" · ");
  return (
    <>
      <PageHeader title="Senders" description="Those you have blocked, and those whose pictures are always shown. You decide that in a mail." />
      <Loaded of={senders}>
        {(all) =>
          all.length ? (
            <Rows>
              {all.map((s) => (
                <Row
                  key={s.id}
                  title={s.name ? `${s.name} (${s.address})` : s.address}
                  description={about(s)}
                  actions={
                    <Button size="sm" variant="secondary" aria-label={`${s.blocked ? "Unblock" : "Ask again for"} ${s.address}`} disabled={undo.busy} onClick={() => undo.run(s)}>
                      {s.blocked ? "Unblock" : "Ask again"}
                    </Button>
                  }
                />
              ))}
            </Rows>
          ) : (
            <EmptyState icon={<UserRoundX />} title="Nothing decided yet" />
          )
        }
      </Loaded>
    </>
  );
}
