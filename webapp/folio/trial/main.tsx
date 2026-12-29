import { createRoot } from "react-dom/client";
import { useMemo, useRef, useState } from "react";
import { PageEditor, OtherVersion, type PageBlock, type PageEditorHandle, type PageSource } from "@twodb/blocks";
import "../src/styles.css";
const w = window as any;
let n = 0;
const count = Number(new URLSearchParams(location.search).get("n") ?? 0);
const kinds = ["text", "bullet", "number", "todo", "heading", "text", "quote"];
let blocks: PageBlock[] = count
  ? Array.from({ length: count }, (_, i) => ({ id: "s" + i, kind: kinds[i % kinds.length]!, depth: i % 5 === 2 ? 1 : 0, content: { text: [{ text: `Line ${i} with some words, ` }, { text: "bold", marks: ["bold"] }, { text: " and more of them to fill it" }], level: 2, done: false } }))
  : [{ id: "a", kind: "text", depth: 0, content: { text: [] } }];
w.log = [];
const source: PageSource = { blocks: () => blocks, edit: (e) => ((w.read = () => e.read()), (w.show = e.show), () => {}), changed: (t, o) => w.log.push([t, o]) };
function App() {
  const ref = useRef<PageEditorHandle>(null);
  w.handle = ref;
  const [notes, setNotes] = useState<Map<string, any>>(new Map());
  w.note = (id: string) => setNotes(new Map([[id, <OtherVersion theirs={{ id, kind: "text", depth: 0, content: { text: [{ text: "their text" }] } }} titleOf={() => ""} onKeep={(k) => ((w.kept = k), setNotes(new Map()))} />]]));
  const links = useMemo(() => ({ titleOf: (p: string) => (p === "gone" ? undefined : "Page " + p), addressOf: (p: string) => "/p/" + p, pageAt: (a: string) => a.match(/\/p\/(\w+)$/)?.[1], find: (t: string) => ["one", "two", "three"].filter((x) => x.includes(t)).map((x) => ({ id: x, title: "Page " + x })), make: async (t: string) => t.replaceAll(" ", ""), open: (p: string) => (w.opened = p) }), []);
  return <main style={{ maxWidth: 760, margin: "0 auto", padding: "24px 16px 200px" }}><PageEditor ref={ref} label="Text of the page" page={source} links={links} draw={(b) => <button>{b.kind} {JSON.stringify(b.content)}</button>} origin={{ space: "s", page: "p" }} notes={notes} newId={() => "n" + ++n} onProblem={(t) => (w.problem = t)} onFiles={(f, put) => put(f.map((x) => ({ kind: "file", content: { file: "f", name: x.name } })))} onHeadings={(h) => (w.heads = h)} /></main>;
}
createRoot(document.getElementById("root")!).render(<App />);
