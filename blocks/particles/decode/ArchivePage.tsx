import { Archive } from "lucide-react";
import { EmptyState, OpenRow, OpenRows, Page, PageHeader, Section } from "../../src";
import { open } from "../particle";
import type { ScreenProps } from "./index";
import { sessions, workers } from "./mock";
import { date, markerOf } from "./show";

export function ArchivePage({ state }: ScreenProps) {
  const old = state === "empty" ? [] : sessions.filter((s) => s.archived);
  return (
    <Page as="div" width="narrow">
      <PageHeader title="Archive" description="Sessions that you put away. They can be opened and used again." />
      {old.length ? (
        workers
          .filter((w) => old.some((s) => s.worker === w.id))
          .map((w) => (
            <Section key={w.id} title={w.name}>
              <OpenRows label={`Archive of ${w.name}`}>
                {old.filter((s) => s.worker === w.id).map((s) => (
                  <OpenRow key={s.id} title={s.title} description={s.folder} actions={markerOf(s)} time={date(s.used)} onOpen={() => open(`/decode/s/${s.id}`)} />
                ))}
              </OpenRows>
            </Section>
          ))
      ) : (
        <EmptyState icon={<Archive />} title="Nothing is archived" />
      )}
    </Page>
  );
}
