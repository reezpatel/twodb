import * as React from "react";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Italic, Link as LinkIcon, List, ListOrdered, Quote, RemoveFormatting, Strikethrough, Underline } from "lucide-react";
import { Button } from "./button";
import { IconButton } from "./icon-button";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "./utils";

export interface RichEditorProps {
  /** Its name for screen readers. */
  label: string;
  /** The text at the start. To replace it later, give the editor another `key`. */
  start: string;
  onChange: (html: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** For Ctrl or Cmd with Enter. */
  onSubmit?: () => void;
  /** Files that are pasted. */
  onFiles?: (files: File[]) => void;
  disabled?: boolean;
  /** `fill` takes the space that is left, and grows with its text; `box` is a field in a form. */
  layout?: "fill" | "box";
}

const text = cn(
  "min-h-24 font-sans text-sm leading-6 break-words text-ink outline-none",
  "[&_p]:min-h-6 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_a]:text-ion-deep [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-outline [&_blockquote]:pl-3 [&_blockquote]:text-ink-muted",
  "[&_h1]:text-xl [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_pre]:font-mono [&_pre]:text-xs [&_code]:font-mono [&_code]:text-xs",
  "[&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-ink-muted [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
);

/** Writes formatted text. What is pasted keeps only the formatting that has a button. */
export function RichEditor({ label, start, onChange, placeholder, autoFocus, onSubmit, onFiles, disabled, layout = "fill" }: RichEditorProps) {
  const now = React.useRef({ onChange, onSubmit, onFiles });
  now.current = { onChange, onSubmit, onFiles };
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, defaultProtocol: "https", protocols: ["mailto", "tel"], HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } } }),
      Placeholder.configure({ placeholder: placeholder ?? "" }),
    ],
    content: start,
    autofocus: autoFocus ? "start" : false,
    editable: !disabled,
    editorProps: {
      attributes: { class: text, role: "textbox", "aria-multiline": "true", "aria-label": label },
      handleKeyDown: (_, e) => {
        if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !now.current.onSubmit) return false;
        now.current.onSubmit();
        return true;
      },
      handlePaste: (_, e) => {
        const files = [...(e.clipboardData?.files ?? [])];
        if (!files.length || !now.current.onFiles) return false;
        now.current.onFiles(files);
        return true;
      },
    },
    onUpdate: ({ editor }) => now.current.onChange(editor.isEmpty ? "" : editor.getHTML()),
  });
  React.useEffect(() => void editor?.setEditable(!disabled, false), [editor, disabled]);
  if (!editor) return null;
  return (
    <div data-slot="rich-editor" className={cn("flex min-w-0 flex-col", layout === "fill" ? "shrink-0 grow" : "rounded-sm border border-outline bg-paper")}>
      <Buttons editor={editor} disabled={disabled} bordered={layout === "box"} />
      <EditorContent editor={editor} className={cn("min-h-0 min-w-0 flex-1 cursor-text p-3", layout === "box" ? "max-h-72 overflow-y-auto" : "")} onClick={(e) => e.target === e.currentTarget && editor.commands.focus("end")} />
    </div>
  );
}

function Buttons({ editor, disabled, bordered }: { editor: Editor; disabled?: boolean; bordered: boolean }) {
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      bulletList: e.isActive("bulletList"),
      orderedList: e.isActive("orderedList"),
      blockquote: e.isActive("blockquote"),
      link: e.isActive("link"),
    }),
  });
  const chain = () => editor.chain().focus();
  const all = [
    { label: "Bold", icon: <Bold />, active: on.bold, run: () => chain().toggleBold().run() },
    { label: "Italic", icon: <Italic />, active: on.italic, run: () => chain().toggleItalic().run() },
    { label: "Underline", icon: <Underline />, active: on.underline, run: () => chain().toggleUnderline().run() },
    { label: "Strike through", icon: <Strikethrough />, active: on.strike, run: () => chain().toggleStrike().run() },
    { label: "List", icon: <List />, active: on.bulletList, run: () => chain().toggleBulletList().run() },
    { label: "Numbered list", icon: <ListOrdered />, active: on.orderedList, run: () => chain().toggleOrderedList().run() },
    { label: "Quote", icon: <Quote />, active: on.blockquote, run: () => chain().toggleBlockquote().run() },
  ];
  return (
    <div role="toolbar" aria-label="Formatting" className={cn("flex shrink-0 flex-wrap items-center gap-0.5 px-2 py-1", bordered && "border-b border-outline")}>
      {all.map((b) => (
        // The text keeps its selection when the pointer goes down.
        <IconButton key={b.label} label={b.label} aria-pressed={b.active} active={b.active} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={b.run}>
          {b.icon}
        </IconButton>
      ))}
      <LinkButton editor={editor} active={on.link} disabled={disabled} />
      <IconButton label="Remove formatting" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => chain().unsetAllMarks().clearNodes().run()}>
        <RemoveFormatting />
      </IconButton>
    </div>
  );
}

function LinkButton({ editor, active, disabled }: { editor: Editor; active: boolean; disabled?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [address, setAddress] = React.useState("");
  const save = () => {
    const a = address.trim();
    const href = !a || /^(https?:\/\/|mailto:|tel:)/i.test(a) ? a : `https://${a}`;
    setOpen(false);
    if (!href) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else if (editor.state.selection.empty && !active) editor.chain().focus().insertContent({ type: "text", text: a, marks: [{ type: "link", attrs: { href } }] }).run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setAddress((editor.getAttributes("link")["href"] as string | undefined) ?? "");
        setOpen(o);
      }}
    >
      <PopoverTrigger asChild>
        <IconButton label="Link" active={active} disabled={disabled}>
          <LinkIcon />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent size="lg">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            save();
          }}
        >
          <Input aria-label="Address of the link" placeholder="https://" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus />
          <Button type="submit" size="compact">
            {address.trim() || !active ? "Set" : "Remove"}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
