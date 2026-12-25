import { messageOf } from "@twodb/app-kit";
import { Alert, EmptyState, OpenRow, OpenRows, Page, PageHeader, Section, Text } from "@twodb/blocks";
import { Archive as Sign } from "lucide-react";
import { useNavigate } from "react-router";
import { nameOf } from "./lib/order.ts";
import type { Worker } from "./lib/worker.ts";
import { sessionPath, useAsk, useDecode } from "./parts/context.tsx";

export function ArchivePage() {
  const { workers } = useDecode();
  return (
    <Page as="div" width="narrow">
      <PageHeader title="Archive" description="Sessions that you put away. They can be opened and used again." />
      {workers.map((w) => (
        <Of key={w.place.id} worker={w} />
      ))}
    </Page>
  );
}
function Of({ worker }: { worker: Worker }) {
  const navigate = useNavigate();
  const all = useAsk(worker, "worker.session.list", { archived: true });
  const old = all.data?.filter((s) => s.archived && !s.parent) ?? [];
  return (
    <Section title={worker.place.name}>
      {old.length ? (
        <OpenRows label={`Archive of ${worker.place.name}`}>
          {old.map((s) => (
            <OpenRow
              key={s.id}
              title={s.title || "Without a name"}
              description={nameOf(s.folder)}
              time={new Date(s.used).toLocaleDateString()}
              onOpen={() => {
                worker.remember(s);
                void navigate(sessionPath(worker.place.id, s.id));
              }}
            />
          ))}
        </OpenRows>
      ) : all.error ? (
        <Alert tone="warning">{messageOf(all.error)}</Alert>
      ) : all.data ? (
        <EmptyState size="sm" icon={<Sign />} title="Nothing is archived" />
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </Section>
  );
}
