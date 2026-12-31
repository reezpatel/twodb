import { Download, FileQuestion, RotateCcw, Table2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, DocumentPage, EmptyState, FileCard, IconButton, OpenRow, OpenRows, PageCard, PageEditor, PageTitle, Section, Stack, TableOfContents, Text, type Heading, type PageBlock, type PageEditorHandle, type PageSource } from "../../src";
import { blocksFor, pages, personalPages, projects, root } from "./mock";
import { InlineDatabase, PickInlineDatabase } from "./InlineDatabase";
import { flatten, type ScreenProps } from "./types";

function titleOf(id: string) {
  return flatten(pages).find((page) => page.id === id)?.title ?? projects.find((project) => project.id === id.replace(/^row-/, ""))?.title;
}

export function PageScreen(props: ScreenProps & { id: string; beside?: boolean }) {
  const { id, state, beside, go, toast } = props;
  const section = props.query.get("section") ?? "product";
  const personal = section === "personal";
  const fresh = id === "new-page" || id.startsWith("new-page-");
  const known = flatten(personal ? personalPages : pages).some((page) => page.id === id && page.kind !== "database") || fresh || (!personal && id.startsWith("row-"));
  const [blocks, setBlocks] = useState<PageBlock[]>(() => fresh ? [{ id: "new-page-first-line", kind: "text", depth: 0, content: { text: [] } }] : blocksFor(id));
  const [title, setTitle] = useState(fresh ? "" : personal ? flatten(personalPages).find((page) => page.id === id)?.title ?? "Untitled" : titleOf(id) ?? "Untitled");
  const nameOf = (page: string) => flatten(personal ? personalPages : pages).find((item) => item.id === page)?.title ?? (!personal ? projects.find((project) => `row-${project.id}` === page)?.title : undefined);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [localState, setLocalState] = useState(state);
  const [conflict, setConflict] = useState(state === "conflict");
  const titleField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (fresh && props.query.get("fresh") === "yes") {
      titleField.current?.focus();
      requestAnimationFrame(() => titleField.current?.focus());
    }
  }, [fresh]);
  const editor = useRef<PageEditorHandle>(null);
  const [pickingInline, setPickingInline] = useState<(database: string | undefined) => void>();
  const convert = () => {
    if (id.startsWith("row-")) { toast("A database row cannot become a database. Use an ordinary page instead.", "info"); return; }
    props.openDialog("convert");
  };
  const editing = useRef<{ read(): PageBlock[]; show(blocks: PageBlock[]): void } | undefined>(undefined);
  const source = useMemo<PageSource>(() => ({
    blocks: () => blocks,
    edit: (next) => { editing.current = next; return () => { if (editing.current === next) editing.current = undefined; }; },
    changed: () => { if (editing.current) { setBlocks(editing.current.read()); } },
  }), [blocks]);
  const project = projects.find((item) => `row-${item.id}` === id);

  if (localState === "missing" || !known) return <EmptyState size="fill" icon={<FileQuestion />} title="This page is not here" description="It may have been deleted, or it belongs to another space." action={<Button variant="secondary" onClick={() => go(`${root}/trash`)}>Look in trash</Button>} />;
  if (localState === "loading") return <DocumentPage><Text variant="muted">Loading page…</Text></DocumentPage>;
  if (localState === "error") return <DocumentPage><Alert tone="danger" icon action={{ label: "Try again", onClick: () => setLocalState(null) }}>The page could not be loaded. Your connection may have been interrupted.</Alert></DocumentPage>;

  return (
    <DocumentPage
      handles
      aside={headings.length && !beside ? { label: "On this page", content: <TableOfContents headings={headings} onOpen={(heading) => editor.current?.reveal(heading)} /> } : undefined}
      onFiles={() => toast("Drop a file in the editor to attach it in this preview.", "info")}
    >
      <Stack inset="handles">
        <PageTitle ref={titleField} title={title} icon={flatten(personal ? personalPages : pages).find((page) => page.id === id)?.icon ?? project?.icon ?? "📄"} onTitle={setTitle} onIcon={() => toast("Choose an icon in this preview.", "info")} onLeave={() => editor.current?.focus("start")} />
        {state === "template" ? <Alert tone="info">This is a template. <Text as="span" type="code">{"{{today}}"}</Text> and <Text as="span" type="code">{"{{me}}"}</Text> are filled in when a page is made from it.</Alert> : null}
        {project ? <RecordProperties project={project} toast={toast} /> : null}
      </Stack>
      {conflict ? <Conflict onKeep={(mine) => { setConflict(false); toast(mine ? "Your version was kept." : "The other version was kept."); }} /> : null}
      <PageEditor
        ref={editor}
        label={`Text of ${title}`}
        page={source}
        links={{
          titleOf: nameOf,
          addressOf: (page) => `#${root}/p/${page}`,
          pageAt: (address) => address.match(/#\/folio\/p\/([^?]+)/)?.[1],
          find: (text) => flatten(personal ? personalPages : pages).filter((page) => page.title.toLowerCase().includes(text.toLowerCase())).slice(0, 8).map((page) => ({ id: page.id, title: page.title, icon: page.icon })),
          open: (page) => go(page === "projects" || page === "research" ? `${root}/db/${page}` : `${root}/p/${page}`),
        }}
        draw={(block, how) => {
          if (block.kind === "page") {
            const linked = String(block.content.page);
            return <PageCard title={nameOf(linked) ?? "Unavailable in this space"} icon={flatten(personal ? personalPages : pages).find((page) => page.id === linked)?.icon} href={`#${root}/${linked === "projects" || linked === "research" ? `db/${linked}` : `p/${linked}`}`} onOpen={() => go(`${linked === "projects" || linked === "research" ? `${root}/db/${linked}` : `${root}/p/${linked}`}?section=${linked === "research" ? "product" : linked === "projects" ? "projects" : section}`)} />;
          }
          if (block.kind === "database") return <InlineDatabase block={block} how={how} go={go} toast={toast} />;
          if (block.kind === "file") return <FileCard name={String(block.content.name)} kind="application/pdf" size={1284000} actions={<IconButton label="Download file" onClick={() => toast("The file download began in this preview.")}><Download /></IconButton>} />;
          return <Text variant="muted">This block is not part of the preview.</Text>;
        }}
        more={[{ id: "database", label: "Convert page to table", words: "database table convert structured rows", icon: <Table2 />, make: () => { convert(); return Promise.resolve(undefined); } }, { id: "inline-database", label: "Inline database", words: "inline database insert linked view table board calendar", icon: <Table2 />, make: () => new Promise((give) => setPickingInline(() => (database: string | undefined) => { setPickingInline(undefined); give(database ? { kind: "database", content: { database, view: "table" } } : undefined); })) }]}
        origin={{ space: personal ? "personal" : "atlas", page: id }}
        newId={() => `mock-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`}
        onHeadings={setHeadings}
        onProblem={(text) => toast(text, "error")}
        onFiles={(_, put) => put([{ kind: "file", content: { name: "New attachment.pdf" } }])}
      />
      {pickingInline ? <PickInlineDatabase onPick={pickingInline} /> : null}
      {!beside && id === "launch-brief" ? <Stack inset="handles"><Section title="Linked from" level={2}><OpenRows label="Pages linking to this brief"><OpenRow title="Product weekly · 2 March" description="We agreed to carry the spring launch outcomes into next week’s planning." media={<span aria-hidden>🗓️</span>} onOpen={() => go(`${root}/p/meeting-notes`)} /><OpenRow title="Atlas mobile" description="The mobile release follows the launch principle and activation measures." media={<span aria-hidden>📱</span>} onOpen={() => go(`${root}/p/row-atlas`)} /></OpenRows></Section></Stack> : null}
    </DocumentPage>
  );
}

function RecordProperties({ project, toast }: { project: (typeof projects)[number]; toast: ScreenProps["toast"] }) {
  return <div className="mb-5 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-5 gap-y-3 border-y border-outline py-3">
    {([
      ["Status", project.status], ["Area", project.area], ["Owner", project.owner], ["Due", "12 March 2027"], ["Progress", `${project.progress}%`],
    ] as const).map(([label, value]) => <button key={label} type="button" className="grid gap-0.5 rounded-sm text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => toast(`${label} editing is available in the row preview.`)}><Text variant="hint">{label}</Text><Text type="body-bold">{value}</Text></button>)}
  </div>;
}

function Conflict({ onKeep }: { onKeep: (mine: boolean) => void }) {
  return <Alert tone="warning" icon title="Another person changed the same paragraph" action={{ label: "Keep mine", onClick: () => onKeep(true) }}>
    <Stack gap="sm"><Text>Maya wrote: “A shorter first-run journey, built around one useful outcome.”</Text><Button variant="secondary" size="sm" width="fit" onClick={() => onKeep(false)}><RotateCcw /> Keep Maya’s version</Button></Stack>
  </Alert>;
}

export function EmptyPage({ onNew, onDatabase }: { onNew: () => void; onDatabase: () => void }) {
  return <EmptyState size="fill" icon={<span aria-hidden className="typ-heading-1">✦</span>} title="A place for what comes next" description="Write a page, or organise the things your team is working on in a database." action={<Stack direction="row" gap="sm" wrap><Button onClick={onNew}>New page</Button><Button variant="secondary" onClick={onDatabase}>New database</Button></Stack>} />;
}


