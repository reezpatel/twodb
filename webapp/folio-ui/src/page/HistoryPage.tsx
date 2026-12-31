import { AskDialog, codeOf, messageOf, newId, useToasts } from "@twodb/app-kit";
import { Button, DocumentPage, EmptyState, OpenRow, OpenRows, PageEditor, SplitView, Stack, Text, Toolbar, Spacer, type PageSource } from "@twodb/blocks";
import { History, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Loaded } from "@twodb/app-kit";
import type { OldText } from "../api/folio.ts";
import { blocksOf } from "../lib/page.ts";
import { nameOf, type PageId } from "../lib/tree.ts";
import { list, when } from "../lib/words.ts";
import { useFolio } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { drawBlock } from "./draw.tsx";
import { PageGone, useLinks } from "./PageScreen.tsx";

/** `/p/<id>/history?version=..`: what was on a page before. */
export function HistoryPage({ id }: { id: PageId }) {
  const { person } = useFolio();
  const versions = useRead("versions", "folio.version.list", { page: id });
  const [query, setQuery] = useSearchParams();
  const chosen = query.get("version") ?? undefined;
  if (codeOf(versions.error) === "folio.not_found") return <PageGone />;
  return (
    <SplitView
      width="sm"
      detail={chosen ? <Old key={chosen} page={id} version={chosen} /> : undefined}
      empty={<EmptyState size="fill" icon={<History />} title="Choose a version" description="It is only shown. The page stays as it is until you restore one." />}
      list={
        <Stack grow scroll="y">
          <Loaded of={versions}>
            {(all) =>
              all.length ? (
                <OpenRows label="Versions">
                  {all.map((v) => (
                    <OpenRow key={v.id} title={when(v.at)} description={v.by.length ? list(v.by.map(person)) : undefined} active={v.id === chosen} onOpen={() => setQuery((query) => { query.set("version", v.id); return query; }, { replace: !!chosen })} />
                  ))}
                </OpenRows>
              ) : (
                <EmptyState icon={<History />} title="No older version yet" description="When somebody goes on writing, what was here before becomes a version, at most every 10 minutes. They are kept for 30 days." />
              )
            }
          </Loaded>
        </Stack>
      }
    />
  );
}
function Old({ page, version }: { page: PageId; version: string }) {
  const text = useRead("versions", "folio.version.get", { id: version });
  return <Loaded of={text}>{(old) => <OldPage page={page} old={old} />}</Loaded>;
}
function OldPage({ page, old }: { page: PageId; old: OldText }) {
  const { host, pages, space, go } = useFolio();
  const { toast } = useToasts();
  const [asking, setAsking] = useState(false);
  const links = useLinks(page);
  const source = useMemo((): PageSource => {
    const blocks = blocksOf(old.blocks);
    return { blocks: () => blocks, edit: () => () => {}, changed: () => {} };
  }, [old.blocks]);
  const restore = async () => {
    // What is being written becomes a version as well, so it has to be there first.
    if (!((await pages.find(page)?.flush()) ?? true)) throw new Error("Something on this page is not saved yet. Save that first.");
    await host.call("folio.version.restore", { id: old.version.id });
    pages.find(page)?.news();
  };
  return (
    <>
      <Toolbar label="This version">
        <Text variant="muted" truncate>
          {when(old.version.at)}
        </Text>
        <Spacer />
        <Button size="compact" onClick={() => setAsking(true)}>
          <RotateCcw /> Restore
        </Button>
      </Toolbar>
      <DocumentPage>
        <Text as="h2" variant="title">
          {nameOf(old.version)}
        </Text>
        <PageEditor label="Text of this version" page={source} links={links} draw={drawBlock} origin={{ space: space.id, page }} newId={newId} readOnly onProblem={(t) => toast(messageOf(t))} />
      </DocumentPage>
      {asking ? (
        <AskDialog title="Restore this version?" submit="Restore" danger={false} areas={["versions", "links"]} run={restore} done="The version was restored." leave={() => go(`/p/${page}`)} onClose={() => setAsking(false)}>
          The text of the page is replaced. What is on it now becomes a version first, so you can come back to it. The title stays.
        </AskDialog>
      ) : null}
    </>
  );
}
