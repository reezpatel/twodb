import { HostProvider, codeOf, messageOf, type Me, type Member, type Space } from "@twodb/app-kit";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, EmptyState, Page, Text } from "@twodb/blocks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useParams, useSearchParams } from "react-router";
import type { ContentProps } from "@twodb/app-kit/hub";
import { AllPages } from "../db/DatabaseScreen.tsx";
import { HistoryPage } from "../page/HistoryPage.tsx";
import { PageScreen, PageGone } from "../page/PageScreen.tsx";
import { FolioProvider, useFolio } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { ExportDialogs } from "../parts/ExportDialog.tsx";
import { PageDialogs } from "../parts/PageMenu.tsx";
import { SearchPage } from "../Search.tsx";
import { TrashPage } from "../TrashPage.tsx";
import { hubFolioHost, useMembers, useSpaces } from "./host.ts";
import { useSections, type FolioSection } from "./sections.ts";
import { FolioFrame } from "./Frame.tsx";
import { activeSection, sectionPath } from "./routes.ts";

/** Folio in the hub. The space in the URL is always the only space used for content. */
export default function FolioHub({ workspace, me, base }: ContentProps) {
  const spaces = useSpaces(workspace);
  const people = useMembers(workspace);
  const navigation = useSections(workspace, spaces.data);
  const { pathname } = useLocation();
  const [query] = useSearchParams();
  const active = activeSection(navigation.sections, base, pathname, query.get("section"));
  if (spaces.error || people.error) return <Page width="narrow"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => void Promise.all([spaces.refetch(), people.refetch()]) }}>{messageOf(spaces.error ?? people.error)}</Alert></Page>;
  if (!spaces.data || !people.data) return <Page><Text variant="muted">Loading…</Text></Page>;
  if (pathname === base || pathname === `${base}/`) {
    if (!navigation.sections.length) return <Page><EmptyState size="fill" title="No space yet" description="The workspace owner can make one in the hub." /></Page>;
    const chosen = active ?? navigation.sections[0]!;
    return <Navigate to={sectionPath(base, chosen)} replace />;
  }
  // A space deleted while open must not be replaced by another one's content.
  const current = active ? spaces.data.find((s) => s.id === active.space) : undefined;
  if (!active || !current) return <Page width="narrow"><EmptyState size="fill" title="This space is gone" description="It was deleted, or you are not in its workspace any more." /></Page>;
  return <Routes>
    <Route path=":space" element={<OneSpace key={current.id} workspace={workspace} me={me} people={people.data} space={current} section={active} base={base} navigation={navigation} allSections={navigation.sections} spaces={spaces.data} />}>
      <Route index element={<Home />} />
      <Route path="new" element={<NewPage />} />
      <Route path="p/:id" element={<OnePage />} />
      <Route path="p/:id/history" element={<OneHistory />} />
      <Route path="all" element={<AllPages />} />
      <Route path="search" element={<SearchPage />} />
      <Route path="trash" element={<TrashPage />} />
      <Route path="*" element={<PageGone />} />
    </Route>
  </Routes>;
}

function OneSpace({ workspace, me, people, space, section, base, navigation, allSections, spaces }: {
  workspace: string;
  me: Me;
  people: Member[];
  space: Space;
  section: FolioSection;
  base: string;
  navigation: ReturnType<typeof useSections>;
  allSections: FolioSection[];
  spaces: Space[];
}) {
  const { space: routed } = useParams();
  const current = routed === space.id ? space : spaces.find((s) => s.id === routed);
  const active = current && (allSections.find((s) => s.space === current.id && s.id === section.id) ?? allSections.find((s) => s.space === current.id));
  const host = useMemo(() => current ? hubFolioHost(workspace, current, base) : undefined, [workspace, current, base]);
  if (!current || !active || !host) return <Page width="narrow"><EmptyState size="fill" title="This space is gone" description="It was deleted, or you are not in its workspace any more." /></Page>;
  return <HostProvider host={host}><SpaceStart me={me} people={people} space={current} section={active} base={base} navigation={navigation} allSections={allSections} spaces={spaces} /></HostProvider>;
}

function SpaceStart({ me, people, space, section, base, navigation, allSections, spaces }: {
  me: Me;
  people: Member[];
  space: Space;
  section: FolioSection;
  base: string;
  navigation: ReturnType<typeof useSections>;
  allSections: FolioSection[];
  spaces: Space[];
}) {
  const start = useRead("start", "folio.start", {});
  const client = useQueryClient();
  const onError = useCallback((e: unknown) => {
    if (codeOf(e) === "offline") return;
    void client.invalidateQueries({ queryKey: ["spaces"] });
  }, [client]);
  if (!start.data) return <Page width="narrow">{start.error ? <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void start.refetch() }}>{messageOf(start.error)}</Alert> : <Text variant="muted">Loading…</Text>}</Page>;
  return <FolioProvider me={me} space={space} base={`${base}/${space.id}`} people={people} start={start.data} reading={start.isFetching} onError={onError}>
    <PageDialogs><ExportDialogs>{(bar) => <FolioFrame sections={allSections} active={section} spaces={spaces} navigation={navigation} bar={bar}><Outlet /></FolioFrame>}</ExportDialogs></PageDialogs>
  </FolioProvider>;
}

function Home() {
  const { host, tree } = useFolio();
  const { pathname } = useLocation();
  const [query] = useSearchParams();
  const suffix = query.get("section") ? `?section=${encodeURIComponent(query.get("section")!)}` : "";
  const last = host.last.get();
  if (last && tree.byId.has(last)) return <Navigate to={`${pathname}/p/${last}${suffix}`} replace />;
  return <EmptyState size="fill" title={tree.pages.length ? "Choose a page" : "No page yet"} description={tree.pages.length ? "They are in the sections." : "Use + in this section to make the first page."} />;
}
function NewPage() {
  const { actions } = useFolio();
  const [made, setMade] = useState<string>();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let live = true;
    void actions.create(null).then((page) => { if (live && page) setMade(page.id); });
    return () => { live = false; };
  }, [actions]);
  if (made) return <Navigate to={`../p/${made}`} replace relative="path" state={{ fresh: true }} />;
  return <Page><Text variant="muted">Making a blank page…</Text></Page>;
}
const OnePage = () => <PageScreen key={useParams()["id"]} id={useParams()["id"]!} />;
const OneHistory = () => <HistoryPage key={useParams()["id"]} id={useParams()["id"]!} />;

