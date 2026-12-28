import { messageOf } from "@twodb/app-kit";
import { Alert, EmptyState, OpenRow, OpenRows, Page, PageHeader, Section, Text } from "@twodb/blocks";
import { Archive as Sign } from "lucide-react";
import { stateOf } from "./lib/order.ts";
import type { Worker } from "./lib/worker.ts";
import { sessionPath, useAsk, useDecode, useFolders, useGo, useWorkerState } from "./parts/context.tsx";
import { date, markerOf } from "./parts/show.tsx";

export function ArchivePage() {
  const { workers } = useDecode();
  return (
    <Page as="div" width="narrow">
      <PageHeader title="Archive" description="Sessions that you put away. They can be opened and used again." />
      {workers.length ? workers.map((w) => <Of key={w.place.id} worker={w} />) : <EmptyState icon={<Sign />} title="Nothing is archived" />}
    </Page>
  );
}
function Of({ worker }: { worker: Worker }) {
  const go = useGo();
  const folders = useFolders();
  const { link } = useWorkerState(worker);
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
              description={folders.name(worker.place.id, s.folder)}
              actions={markerOf(stateOf(s))}
              time={date(s.used)}
              onOpen={() => {
                worker.remember(s);
                go(sessionPath(worker.place.id, s.id));
              }}
            />
          ))}
        </OpenRows>
      ) : all.error || link === "lost" ? (
        <Alert tone="warning">{all.error ? messageOf(all.error) : "It cannot be reached at the moment."}</Alert>
      ) : all.data ? (
        <EmptyState size="sm" icon={<Sign />} title="Nothing is archived" />
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </Section>
  );
}
