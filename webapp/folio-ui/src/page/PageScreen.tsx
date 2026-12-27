import { messageOf, useToasts } from "@twodb/app-kit";
import {
  Alert, BlockProblem, Button, DocumentPage, EmptyState, OpenRow, OpenRows, OtherVersion, PageEditor, PageIcon, PageTitle, Section, Stack, TableOfContents, Text,
  type Heading, type PageEditorHandle, type MoreBlock, type PageLinks,
} from "@twodb/blocks";
import { DatabaseZap, FileQuestion, Table2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useLocation } from "react-router";
import { newId } from "@twodb/app-kit";
import { DbProvider } from "../db/context.tsx";
import { DatabaseScreen, NoDatabase, PickDatabase } from "../db/DatabaseScreen.tsx";
import { Properties } from "../db/Properties.tsx";
import { isShown } from "../lib/kinds.ts";
import type { PageStore } from "../lib/page.ts";
import type { OpenPage } from "../lib/pages.ts";
import { nameOf, type PageId } from "../lib/tree.ts";
import { MOST_BYTES } from "../lib/uploads.ts";
import { useFolio } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { drawBlock } from "./draw.tsx";
import { SqlDialog, type OwnSql } from "./SqlBlock.tsx";

/** One page. For another one, give another `key`. */
export function PageScreen({ id, beside }: { id: PageId; /** Beside its table. */ beside?: boolean }) {
  const { pages, tree, host } = useFolio();
  const [page, setPage] = useState<OpenPage>();
  const info = useRef(tree.byId.get(id));
  useEffect(() => {
    const p = pages.open({ id, title: info.current?.title ?? "", icon: info.current?.icon ?? "" });
    setPage(p);
    return () => pages.release(p);
  }, [pages, id]);
  useEffect(() => {
    if (!beside && tree.byId.has(id)) host.last.set(id);
  }, [host, tree, id, beside]);
  return page ? <Shown page={page} beside={beside} /> : null;
}
export const PageGone = () => {
  const { go } = useFolio();
  return (
    <EmptyState
      size="fill"
      icon={<FileQuestion />}
      title="This page is not here"
      description="It was deleted, or it belongs to another space."
      action={
        <Button variant="secondary" onClick={() => go("/trash")}>
          Look in the trash
        </Button>
      }
    />
  );
};
function Shown({ page, beside }: { page: OpenPage; beside?: boolean }) {
  const { tree } = useFolio();
  const s = useSyncExternalStore(page.subscribe, page.get);
  if (s.gone && !page.hasUnsaved()) return <PageGone />;
  if ((tree.byId.get(page.id) ?? s.page)?.kind === "database") return beside ? <NoDatabase /> : <DatabaseScreen id={page.id} title={<DatabaseTitle page={page} />} gone={<NoDatabase />} />;
  if (s.store) return <Written page={page} store={s.store} />;
  return (
    <DocumentPage handles>
      {s.error ? (
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void page.load() }}>
          {messageOf(s.error)}
        </Alert>
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </DocumentPage>
  );
}

/** Whether it was just made, so it begins with its name. */
function useFresh(field: RefObject<HTMLTextAreaElement | null>) {
  const { state } = useLocation();
  const fresh = !!(state as { fresh?: boolean } | null)?.fresh;
  useEffect(() => {
    if (fresh) field.current?.focus();
  }, [fresh, field]);
}
function DatabaseTitle({ page }: { page: OpenPage }) {
  const { title, icon } = useSyncExternalStore(page.subscribe, page.get);
  const field = useRef<HTMLTextAreaElement>(null);
  useFresh(field);
  return (
    <Stack inset="bar">
      <PageTitle ref={field} title={title} icon={icon} most={1000} onTitle={(t) => page.title.set({ title: t })} onIcon={(i) => page.title.set({ icon: i })} />
    </Stack>
  );
}

/** Links to pages in a text. */
export function useLinks(parent: PageId, titles?: Record<string, string>): PageLinks {
  const f = useFolio();
  const now = useRef({ ...f, titles });
  now.current = { ...f, titles };
  const { addressOf, openPage } = f;
  return useMemo(() => {
    const whole = addressOf("");
    return {
      // While the menu is read, one that is not in it may be new.
      titleOf: (p) => {
        const { tree, reading, titles, known } = now.current;
        // A row is never in the menu. A page that was in it and is not any more is gone.
        return tree.byId.get(p)?.title ?? (reading || !known.listed.has(p) ? (titles?.[p] ?? known.titles.get(p)) : undefined);
      },
      addressOf,
      pageAt: (address) => {
        const url = URL.parse(address, location.href);
        const at = url && `${url.origin}${url.pathname}`;
        const id = at?.startsWith(whole) ? at.slice(whole.length) : "";
        return /^[0-9A-Z]{26}$/.test(id) && (now.current.tree.byId.has(id) || now.current.known.titles.has(id)) ? id : undefined;
      },
      find: async (text) => {
        const { tree, host, known } = now.current;
        const words = text.toLowerCase();
        const starts = (t: string) => Number(!t.toLowerCase().startsWith(words));
        const pages = tree.pages
          .filter((p) => p.id !== parent && !p.copying && nameOf(p).toLowerCase().includes(words))
          .sort((a, b) => starts(a.title) - starts(b.title) || b.edited_at - a.edited_at)
          .slice(0, 8)
          .map((p) => ({ id: p.id, title: p.title, icon: p.icon || undefined, about: tree.path(p.id).map(nameOf).join(" / ") || undefined }));
        if (!words || pages.length >= 8) return pages;
        // Rows of databases are only known to the server.
        const others = (await host.call("folio.search", { typed: text, count: 20 }).catch(() => [])).filter((f) => !tree.byId.has(f.id) && f.id !== parent && nameOf(f).toLowerCase().includes(words)).slice(0, 8 - pages.length);
        others.forEach((f) => known.titles.set(f.id, f.title));
        return [...pages, ...others.map((f) => ({ id: f.id, title: f.title, icon: f.icon || undefined, about: f.path.map((t) => t || "Untitled").join(" / ") || undefined }))];
      },
      make: async (title) => {
        const made = await now.current.actions.create(parent, title);
        if (!made) throw new Error("not made");
        return made.id;
      },
      open: openPage,
    };
  }, [parent, addressOf, openPage]);
}

function Written({ page, store }: { page: OpenPage; store: PageStore }) {
  const { space, tree, uploads, person } = useFolio();
  const { toast } = useToasts();
  const { title, icon, row, page: info } = useSyncExternalStore(page.subscribe, page.get);
  const { conflicts, refused, titles } = useSyncExternalStore(store.subscribe, store.get);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const editor = useRef<PageEditorHandle>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const links = useLinks(page.id, titles);
  const { id } = page;
  const readOnly = !!tree.byId.get(id)?.copying;

  // A new page begins with its name.
  useFresh(field);
  const [picking, setPicking] = useState<{ give: (id?: string) => void }>();
  const [asking, setAsking] = useState<{ give: (own?: OwnSql) => void }>();
  const more = useMemo(
    (): MoreBlock[] => [
      {
        id: "database", label: "Database", words: "table board calendar rows", icon: <Table2 />,
        make: () => new Promise((give) => setPicking({ give: (d) => (setPicking(undefined), give(d ? { kind: "database", content: { database: d } } : undefined)) })),
      },
      {
        id: "sql", label: "Query", words: "sql select own result report", icon: <DatabaseZap />,
        make: () => new Promise((give) => setAsking({ give: (own) => (setAsking(undefined), give(own ? { kind: "sql", content: { ...own } } : undefined)) })),
      },
    ],
    [],
  );

  const notes = useMemo(() => {
    const all = new Map<string, ReactNode>();
    refused.forEach((why, b) => all.set(b, <BlockProblem>{why}</BlockProblem>));
    conflicts.forEach((c, b) => all.set(b, <OtherVersion by={c.by && person(c.by)} theirs={c.theirs} titleOf={links.titleOf} onKeep={(which) => store.answer(b, which)} />));
    return all;
  }, [conflicts, refused, store, links, person]);
  const onFiles = useCallback(
    (files: File[], put: (blocks: { kind: string; content: Record<string, unknown> }[]) => void) => {
      void (async () => {
        const blocks = [];
        for (const f of files) {
          if (!f.size) toast(`“${f.name}” is empty, or a folder.`, { tone: "error" });
          else if (f.size > MOST_BYTES) toast(`“${f.name}” is too large.`, { tone: "error" });
          else
            try {
              blocks.push({ kind: isShown(f.type) ? "image" : "file", content: { file: await uploads.add(id, f), name: f.name || "file" } });
            } catch (e) {
              toast(`“${f.name}”: ${messageOf(e)}`, { tone: "error" });
            }
        }
        if (blocks.length) put(blocks);
      })();
    },
    [uploads, id, toast],
  );
  const problem = useCallback((text: string) => toast(text, { tone: "error" }), [toast]);
  const origin = useMemo(() => ({ space: space.id, page: id }), [space.id, id]);
  return (
    <DocumentPage
      handles
      aside={headings.length ? { label: "On this page", content: <TableOfContents headings={headings} onOpen={(h) => editor.current?.reveal(h)} /> } : undefined}
      onFiles={readOnly ? undefined : (files) => editor.current?.addFiles(files)}
    >
      <Stack inset="handles">
        <PageTitle ref={field} title={title} icon={icon} readOnly={readOnly} most={1000} onTitle={(t) => page.title.set({ title: t })} onIcon={(i) => page.title.set({ icon: i })} onLeave={() => editor.current?.focus("start")} />
        {(tree.byId.get(id) ?? info)?.template ? <Alert tone="info">This is a template. In the title and text of what is made from it, {"{{today}}"} becomes the day, such as 2026-12-31, and {"{{me}}"} the name of who makes it.</Alert> : null}
        {row && info?.database ? (
          <DbProvider id={info.database} gone={null}>
            <Properties row={row} readOnly={readOnly} />
          </DbProvider>
        ) : null}
      </Stack>
      <PageEditor
        ref={editor}
        label={`Text of ${nameOf({ title })}`}
        page={store}
        links={links}
        draw={drawBlock}
        origin={origin}
        notes={notes}
        newId={newId}
        readOnly={readOnly}
        onFiles={onFiles}
        more={more}
        onHeadings={setHeadings}
        onProblem={problem}
        onLeaveTop={() => {
          field.current?.focus();
          field.current?.setSelectionRange(title.length, title.length);
        }}
      />
      <Stack inset="handles">
        <LinkedFrom id={id} />
      </Stack>
      {picking ? <PickDatabase page={id} onPick={picking.give} onClose={() => picking.give()} /> : null}
      {asking ? <SqlDialog start={{ sql: "", title: "" }} onSave={asking.give} onClose={() => asking.give()} /> : null}
    </DocumentPage>
  );
}

function LinkedFrom({ id }: { id: PageId }) {
  const { openPage } = useFolio();
  const { data } = useRead("links", "folio.page.backlinks", { id });
  if (!data?.length) return null;
  return (
    <Section title="Linked from" level={2}>
      <OpenRows label="Pages with a link to this one">
        {data.map((l) => (
          <OpenRow key={l.page.id} title={nameOf(l.page)} description={l.part || undefined} media={<PageIcon icon={l.page.icon} />} onOpen={() => openPage(l.page.id)} />
        ))}
      </OpenRows>
    </Section>
  );
}
