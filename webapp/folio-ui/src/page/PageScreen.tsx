import { messageOf, useToasts } from "@twodb/app-kit";
import {
  Alert, BlockProblem, Button, DocumentPage, EmptyState, OpenRow, OpenRows, OtherVersion, PageEditor, PageIcon, PageTitle, Section, Stack, TableOfContents, Text,
  type Heading, type PageEditorHandle, type PageLinks,
} from "@twodb/blocks";
import { FileQuestion } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLocation } from "react-router";
import { newId } from "@twodb/app-kit";
import { isShown } from "../lib/kinds.ts";
import type { PageStore } from "../lib/page.ts";
import type { OpenPage } from "../lib/pages.ts";
import { nameOf, type PageId } from "../lib/tree.ts";
import { MOST_BYTES } from "../lib/uploads.ts";
import { useFolio } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { drawBlock } from "./draw.tsx";

/** One page. For another one, give another `key`. */
export function PageScreen({ id }: { id: PageId }) {
  const { pages, tree, host } = useFolio();
  const [page, setPage] = useState<OpenPage>();
  const info = useRef(tree.byId.get(id));
  useEffect(() => {
    const p = pages.open({ id, title: info.current?.title ?? "", icon: info.current?.icon ?? "" });
    setPage(p);
    return () => pages.release(p);
  }, [pages, id]);
  useEffect(() => {
    if (tree.byId.has(id)) host.last.set(id);
  }, [host, tree, id]);
  return page ? <Shown page={page} /> : null;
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
function Shown({ page }: { page: OpenPage }) {
  const s = useSyncExternalStore(page.subscribe, page.get);
  if (s.gone && !page.hasUnsaved()) return <PageGone />;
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
      titleOf: (p) => now.current.tree.byId.get(p)?.title ?? (now.current.reading ? now.current.titles?.[p] : undefined),
      addressOf,
      pageAt: (address) => {
        const url = URL.parse(address, location.href);
        const at = url && `${url.origin}${url.pathname}`;
        const id = at?.startsWith(whole) ? at.slice(whole.length) : "";
        return /^[0-9A-Z]{26}$/.test(id) && now.current.tree.byId.has(id) ? id : undefined;
      },
      find: (text) => {
        const { tree } = now.current;
        const words = text.toLowerCase();
        const starts = (t: string) => Number(!t.toLowerCase().startsWith(words));
        return tree.pages
          .filter((p) => p.id !== parent && !p.copying && nameOf(p).toLowerCase().includes(words))
          .sort((a, b) => starts(a.title) - starts(b.title) || b.edited_at - a.edited_at)
          .slice(0, 8)
          .map((p) => ({ id: p.id, title: p.title, icon: p.icon || undefined, about: tree.path(p.id).map(nameOf).join(" / ") || undefined }));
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
  const { title, icon } = page.state;
  const { conflicts, refused, titles } = useSyncExternalStore(store.subscribe, store.get);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const editor = useRef<PageEditorHandle>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const links = useLinks(page.id, titles);
  const { id } = page;
  const readOnly = !!tree.byId.get(id)?.copying;

  // A new page begins with its name.
  const { state } = useLocation();
  const fresh = !!(state as { fresh?: boolean } | null)?.fresh;
  useEffect(() => {
    if (fresh) field.current?.focus();
  }, [fresh]);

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
