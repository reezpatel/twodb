import { useKeys } from "@twodb/app-kit";
import { AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, Button, CenteredPage, EmptyState, IconButton, SidePanel, SidePanelContent, SidePanelHeader, Spacer, Stack, Text, useLargeViewport, type SceneChoice, type SceneViewHandle } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { Download, PanelRight, WifiOff, Workflow } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Drawings } from "../board/Drawings.tsx";
import { ExportDialog, type Files } from "../board/ExportDialog.tsx";
import { Texts } from "../board/Texts.tsx";
import { guest, GuestError, readLink, type GuestBoard } from "./ask.ts";

const EVERY = 15_000;

/** A board for somebody with a secret link and without an account: to look and to export. Needs a `QueryClientProvider`. */
export function GuestPage() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const read = () => setHash(location.hash);
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const link = readLink(hash);
  return link ? <Linked key={hash} link={link} /> : <Gone />;
}
const Gone = () => <CenteredPage title="This link does not work" description="It may have ended or been removed, or a part of it is missing. Ask whoever gave it to you for a new one." />;

function Linked({ link }: { link: { workspace: string; secret: string } }) {
  const ask = useMemo(() => guest(link), []); // eslint-disable-line react-hooks/exhaustive-deps -- another link is another page
  const board = useQuery({ queryKey: ["guest", link.secret], queryFn: ask.board, refetchInterval: (q) => (q.state.error instanceof GuestError && q.state.error.code === "gone" ? false : EVERY), structuralSharing: false, networkMode: "always", retry: (n, e) => !(e instanceof GuestError && e.code === "gone") && n < 3 });
  // Also if it was there before: it has ended.
  if (board.error instanceof GuestError && board.error.code === "gone") return <Gone />;
  if (!board.data)
    return board.error ? (
      <CenteredPage title="Layers" description={board.error.message}>
        <Button onClick={() => void board.refetch()}>Try again</Button>
      </CenteredPage>
    ) : (
      <CenteredPage title="Layers" description="Loading…" />
    );
  return <Shown board={board.data} files={ask.files} offline={!!board.error} />;
}

function Shown({ board, files, offline }: { board: GuestBoard; files: Files; offline: boolean }) {
  const { name, diagrams, theme, themes } = board;
  const large = useLargeViewport();
  const view = useRef<SceneViewHandle>(null);
  const [chosen, setChosen] = useState<SceneChoice>();
  const [panel, setPanel] = useState(large);
  const [exporting, setExporting] = useState(false);
  useEffect(() => setPanel(large), [large]);
  useEffect(() => {
    document.title = `${name} \u00b7 Layers`;
  }, [name]);
  useKeys({ Escape: () => (chosen ? setChosen(undefined) : false) });
  const diagram = diagrams.find((d) => d.id === chosen?.scene);
  return (
    <AppShell>
      <AppShellBody>
        <AppShellMain>
          <AppShellHeader bordered size="lg" inset="compact">
            <Text as="h1" variant="heading" truncate>
              {name}
            </Text>
            <Spacer />
            {offline ? (
              <Badge size="sm" tone="warning" icon={<WifiOff />}>
                Offline
              </Badge>
            ) : null}
            {diagrams.length ? (
              <IconButton label="Export" size="lg" onClick={() => setExporting(true)}>
                <Download />
              </IconButton>
            ) : null}
            <IconButton label="Text" size="lg" active={panel} aria-pressed={panel} onClick={() => setPanel(!panel)}>
              <PanelRight />
            </IconButton>
          </AppShellHeader>
          <Stack direction="row" grow fill as="main">
            {diagrams.length ? (
              // Parts have nothing to say to a guest, so a click chooses their diagram.
              <Drawings ref={view} name={name} diagrams={diagrams} theme={theme} themes={themes} chosen={diagram ? chosen : undefined} onChoose={(c) => setChosen(c && { scene: c.scene })} />
            ) : (
              <EmptyState size="fill" icon={<Workflow />} title="Nothing here yet" description="What is drawn on this board appears here." />
            )}
            <SidePanel side="right" mode={large ? "push" : "overlay"} open={panel} onOpenChange={setPanel} defaultWidth={360} minWidth={300} maxWidth={640} resizeLabel="Width of the panel" aria-label="Text">
              <SidePanelHeader>
                <Text variant="heading">Text</Text>
              </SidePanelHeader>
              <SidePanelContent>
                <Texts
                  diagrams={diagrams}
                  diagram={diagram}
                  onChoose={setChosen}
                  onGo={(to) => {
                    setChosen(to);
                    view.current?.show(to.scene);
                    if (!large) setPanel(false);
                  }}
                />
              </SidePanelContent>
            </SidePanel>
          </Stack>
        </AppShellMain>
      </AppShellBody>
      {exporting ? <ExportDialog name={name} diagrams={diagrams} first={diagram?.key} files={files} onClose={() => setExporting(false)} /> : null}
    </AppShell>
  );
}

