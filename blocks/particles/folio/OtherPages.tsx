import { ArrowLeft, FileQuestion, FileStack, RotateCcw, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Alert, Button, Chip, EmptyState, Input, OpenRow, OpenRows, Page, PageHeader, SplitView, Stack, Text } from "../../src";
import { deleted, results, root } from "./mock";
import type { ScreenProps } from "./types";

export function SearchPage(props: ScreenProps) {
  const typed = props.query.get("q") ?? "launch";
  const kind = props.query.get("kind") ?? "All";
  const found = useMemo(() => results.filter((result) => (!typed || `${result.title} ${result.path} ${result.excerpt}`.toLowerCase().includes(typed.toLowerCase())) && (kind === "All" || result.kind === kind)), [typed, kind]);
  const open = (id: string) => props.go(id === "research" ? `${root}/db/research` : results.find((result) => result.id === id)?.kind === "Record" ? `${root}/p/row-${id}` : `${root}/p/${id}`);
  return <Page width="wide" padding="lg"><Stack gap="lg">
    <PageHeader title="Search" description="Find pages, records and the words inside them. Results come from the section’s linked space." />
    <Stack gap="md">
      <Input aria-label="Search this section" autoFocus size="lg" appearance="filled" startIcon={<Search />} placeholder="Search pages and records…" value={typed} onChange={(event) => props.setQuery({ q: event.target.value || null })} />
      <Stack direction="row" align="center" gap="sm" wrap>
        {["All", "Page", "Database", "Record"].map((option) => <Chip key={option} size="sm" selected={kind === option} onClick={() => props.setQuery({ kind: option === "All" ? null : option })}>{option}</Chip>)}
        <Text variant="caption">{found.length} results</Text>
      </Stack>
    </Stack>
    {props.state === "loading" ? <Text variant="muted">Searching this section…</Text> : props.state === "error" ? <Alert tone="danger" icon action={{ label: "Try again", onClick: () => props.go(`${root}/search?q=${typed}`) }}>Search is unavailable right now. Your pages are still safe.</Alert> : found.length ? <OpenRows label="Search results">{found.map((result) => <OpenRow key={result.id} title={result.title} media={<span aria-hidden>{result.icon}</span>} time={result.edited} lines={2} description={<><Text as="span" variant="caption">{result.kind} · {result.path}</Text><br />{highlight(result.excerpt, typed)}</>} onOpen={() => open(result.id)} />)}</OpenRows> : <EmptyState icon={<Search />} title="Nothing matches" description={`There are no ${kind === "All" ? "pages or records" : `${kind.toLowerCase()}s`} containing “${typed}” in this section’s linked space.`} action={<Button variant="secondary" onClick={() => props.setQuery({ q: null, kind: null })}>Clear search</Button>} />}
    <Text variant="hint">Tip: press ⌘ K from anywhere in Folio to find a page without leaving your place.</Text>
  </Stack></Page>;
}

function highlight(text: string, words: string) {
  if (!words) return text;
  const at = text.toLowerCase().indexOf(words.toLowerCase());
  return at < 0 ? text : <>{text.slice(0, at)}<mark className="rounded-sm bg-warning/25 px-0.5">{text.slice(at, at + words.length)}</mark>{text.slice(at + words.length)}</>;
}

export function TrashPage(props: ScreenProps) {
  const [items, setItems] = useState(deleted);
  const restore = (id: string) => { setItems((all) => all.filter((item) => item.id !== id)); props.toast("Page restored. You can undo this for 30 days."); };
  return <Page width="wide" padding="lg"><Stack gap="lg">
    <PageHeader title="Trash" description="Deleted pages and everything below them stay here for 30 days. Restoring brings back the whole page tree." />
    {props.state === "loading" ? <Text variant="muted">Loading deleted pages…</Text> : props.state === "error" ? <Alert tone="danger" icon action={{ label: "Try again", onClick: () => props.go(`${root}/trash`) }}>Trash could not be loaded.</Alert> : !items.length || props.state === "empty" ? <EmptyState icon={<Trash2 />} title="Trash is empty" description="Pages you delete will appear here. Nothing is removed permanently before its 30 days are over." /> : <OpenRows label="Deleted pages">{items.map((item) => <OpenRow key={item.id} title={item.title} media={<span aria-hidden>{item.icon}</span>} description={`From ${item.from} · Deleted by ${item.by} · ${item.when}`} time={`${item.left} left`} onOpen={() => props.setQuery({ deleted: item.id })} actions={<Button size="compact" variant="secondary" onClick={() => restore(item.id)}><RotateCcw /> Restore</Button>} />)}</OpenRows>}
    <Alert tone="info" title="A little breathing room">A page in trash no longer appears in search or in links. Restore it to make it part of the space again.</Alert>
  </Stack></Page>;
}

export function HistoryPage(props: ScreenProps & { id: string }) {
  const selected = props.query.get("version") ?? "current";
  const versions = [
    { id: "current", title: "Current version", by: "Maya Chen", when: "Today, 10:42", description: "Refined the launch principle and linked the active projects." },
    { id: "v3", title: "Earlier today", by: "Jon Bell", when: "Today, 09:18", description: "Added customer evidence and the research repository." },
    { id: "v2", title: "Yesterday", by: "Maya Chen", when: "Yesterday, 16:05", description: "Agreed on outcomes and the first release scope." },
    { id: "v1", title: "First snapshot", by: "Priya Nair", when: "28 February, 11:30", description: "Created the brief with the original launch goals." },
  ];
  const version = versions.find((item) => item.id === selected) ?? versions[0]!;
  if (props.state === "loading") return <Page><Text variant="muted">Loading page history…</Text></Page>;
  if (props.state === "empty") return <EmptyState size="fill" title="No earlier versions" description="A snapshot is kept when the page changes, at most once every ten minutes. Versions are available for 30 days." action={<Button variant="secondary" onClick={() => props.go(`${root}/p/${props.id}`)}><ArrowLeft /> Back to page</Button>} />;
  return <SplitView width="sm" list={<Stack grow fill scroll="y"><Stack padding="md" divider="bottom"><Text type="body-bold">30 days of snapshots</Text><Text variant="caption">A new snapshot is saved at most every 10 minutes.</Text></Stack><OpenRows label="Page versions">{versions.map((item) => <OpenRow key={item.id} title={item.title} description={`${item.by} · ${item.when}`} active={selected === item.id} onOpen={() => props.setQuery({ version: item.id === "current" ? null : item.id })} />)}</OpenRows></Stack>} detail={<Stack grow fill scroll="y" padding="lg" gap="lg">
    <Stack gap="md"><Button variant="link" width="fit" size="compact" onClick={() => props.go(`${root}/p/${props.id}`)}><ArrowLeft /> Back to the page</Button><PageHeader title={version.title} description={`${version.by} · ${version.when}`} badges={selected === "current" ? <Chip readOnly tone="success" size="sm">Current</Chip> : undefined} actions={selected !== "current" ? <Button onClick={() => props.openDialog("restore")}><RotateCcw /> Restore this version</Button> : undefined} /><Text>{version.description}</Text></Stack>
    <article className="max-w-prose"><Text as="h2" variant="heading">🌱 Spring launch brief</Text><Text>A shared foundation for the spring release. This brief connects our product goals, customer evidence and the work already underway.</Text><Alert tone="info"><strong>Launch principle:</strong> {selected === "v1" ? "make the spring release useful from the first day." : "make the first useful moment feel effortless. Everything else can wait."}</Alert><Text as="h3" variant="subheading">Outcomes</Text><Text>We will know the launch worked when new teams can move from a blank workspace to a shared, useful system without a guided tour.</Text><Text as="h3" variant="subheading">In this release</Text><Stack as="ul" gap="xs"><li>A focused mobile experience for capture and review</li><li>Search across pages, records and attachments</li>{selected !== "v1" ? <li>A small library of well-crafted workspace templates</li> : null}</Stack></article>
  </Stack>} />;
}

export function NotFound({ go }: Pick<ScreenProps, "go">) {
  return <EmptyState size="fill" icon={<FileQuestion />} title="This Folio screen does not exist" description="Choose a real screen from the particle selector, or return to the launch brief." action={<Button onClick={() => go(`${root}/p/launch-brief`)}><FileStack /> Open Folio</Button>} />;
}

