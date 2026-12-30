import { useState } from "react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { SimpleMarkdownEditor } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const initial = "## A small writing surface\n\nWrite **bold**, *italic*, and `code` without leaving the keyboard.\n\n- Markdown in and out\n- Familiar formatting shortcuts\n- Live Markdown output\n\n[Built with Tiptap](https://tiptap.dev)";

export function SimpleMarkdownEditorExample() {
  const [value, setValue] = useState(initial);
  const [submitted, setSubmitted] = useState("");
  return <AtomShowcase category="compound" title="Simple Markdown Editor" description="A simple Tiptap writing surface with formatting controls and a Markdown value.">
    <AtomSection id="markdown-editor-controlled" title="Controlled Markdown" description="The app owns a Markdown string. Toolbar commands and typing update it through one callback.">
      <div className="grid gap-5 px-4 py-5 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,0.65fr)]">
        <SimpleMarkdownEditor label="Release notes" value={value} onValueChange={setValue} onSubmit={() => setSubmitted("Submitted with Ctrl/Cmd + Enter.")} />
        <Stack gap="sm" className="min-w-0">
          <p className="typ-body-bold">Markdown value</p>
          <pre className="typ-code max-h-72 overflow-auto whitespace-pre-wrap rounded-sm bg-elevation-3 p-3">{value || "(empty)"}</pre>
          <Button variant="outline" size="sm" onClick={() => setValue(initial)}>Reset example</Button>
          {submitted ? <p className="typ-success-body" role="status">{submitted}</p> : null}
        </Stack>
      </div>
    </AtomSection>
    <AtomSection id="markdown-editor-uncontrolled" title="Uncontrolled" description="Use defaultValue when the app only needs changes or the editor instance. It keeps Markdown state local while exposing changes to the app.">
      <div className="px-4 py-5"><SimpleMarkdownEditor label="Meeting notes" defaultValue={"### Agenda\n\n1. Review\n2. Decide\n3. Share notes"} placeholder="Add meeting notes…" /></div>
    </AtomSection>
    <AtomSection id="markdown-editor-states" title="Read-only and disabled" count={2}>
      <div className="grid gap-4 px-4 py-5 lg:grid-cols-2">
        <SimpleMarkdownEditor label="Read-only document" defaultValue={"**Read only**\n\nThe content is still selectable."} readOnly />
        <SimpleMarkdownEditor label="Disabled document" defaultValue="Editing is unavailable." disabled />
      </div>
    </AtomSection>
    <AtomUsage label="SimpleMarkdownEditor" code={`import { SimpleMarkdownEditor } from "@twodb/blocks/compound";

const [markdown, setMarkdown] = useState("## Release notes");

<SimpleMarkdownEditor
  label="Release notes"
  value={markdown}
  onValueChange={setMarkdown}
  placeholder="Write something…"
  onSubmit={save} // Ctrl/Cmd + Enter
/>

<SimpleMarkdownEditor
  label="Meeting notes"
  defaultValue="- First item"
  onReady={(editor) => editor.commands.focus("end")}
/>`} />
  </AtomShowcase>;
}
