import * as React from "react";
import type { Editor } from "@tiptap/core";
import { createPortal } from "react-dom";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  Bold, Code, CodeXml, Heading1, Heading2, Heading3, Italic, Link as LinkIcon,
  List, ListOrdered, Minus, Quote, Redo2, Strikethrough, Undo2,
} from "lucide-react";
import { Button } from "../src/button";
import { IconButton } from "../src/icon-button";
import { Input } from "../src/input";
import { documentToMarkdown, markdownToDocument } from "../src/markdown-document";
import { Popover, PopoverContent, PopoverTrigger } from "../src/popover";
import { useTouch } from "../src/use-touch";
import { cn } from "../src/utils";

export interface SimpleMarkdownEditorProps extends Omit<React.ComponentProps<"div">, "defaultValue" | "onChange"> {
  /** Markdown source. Updates to this prop replace the document only when externally changed. */
  value?: string;
  defaultValue?: string;
  onValueChange?: (markdown: string) => void;
  /** The actual Tiptap editor for application-specific commands. */
  onReady?: (editor: Editor) => void;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  showStatus?: boolean;
  /** Called by Ctrl/Cmd + Enter. */
  onSubmit?: () => void;
  ref?: React.Ref<HTMLDivElement>;
}

const writing = cn(
  "simple-markdown-writing typ-body min-h-44 break-words outline-none",
  "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6",
  "[&_a]:typ-info-body [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-outline [&_blockquote]:pl-3 [&_blockquote]:typ-body-muted",
  "[&_h1]:typ-heading-3 [&_h2]:typ-heading-4 [&_h3]:typ-heading-5 [&_pre]:my-3 [&_pre]:rounded-sm [&_pre]:bg-elevation-3 [&_pre]:p-3 [&_pre]:typ-code [&_pre]:whitespace-pre-wrap [&_:not(pre)>code]:typ-code",
  "[&_hr]:my-4 [&_hr]:border-outline [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:typ-hint [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
);

/** A small rich-text editor whose application-facing value is Markdown. */
export function SimpleMarkdownEditor({
  value,
  defaultValue = "",
  onValueChange,
  onReady,
  label = "Markdown editor",
  placeholder = "Write something…",
  autoFocus = false,
  disabled = false,
  readOnly = false,
  showStatus = true,
  onSubmit,
  className,
  ref,
  ...props
}: SimpleMarkdownEditorProps) {
  const [source, setSource] = React.useState(value ?? defaultValue);
  const initial = React.useRef(value ?? defaultValue);
  const lastValue = React.useRef(value);
  const callbacks = React.useRef({ onValueChange, onSubmit, onReady });
  callbacks.current = { onValueChange, onSubmit, onReady };
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, defaultProtocol: "https", protocols: ["http", "https", "mailto", "tel"], HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } },
      }),
      Placeholder.configure({ placeholder }),
    ],
    content: markdownToDocument(initial.current),
    autofocus: autoFocus ? "start" : false,
    editable: !disabled && !readOnly,
    editorProps: {
      attributes: { class: writing, role: "textbox", "aria-multiline": "true", "aria-label": label, "aria-readonly": readOnly ? "true" : "false" },
      handleKeyDown: (_, event) => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || !callbacks.current.onSubmit) return false;
        callbacks.current.onSubmit();
        return true;
      },
    },
    onCreate: ({ editor }) => callbacks.current.onReady?.(editor),
    onUpdate: ({ editor }) => {
      const next = documentToMarkdown(editor.getJSON());
      setSource(next);
      lastValue.current = next;
      callbacks.current.onValueChange?.(next);
    },
  });

  React.useEffect(() => void editor?.setEditable(!disabled && !readOnly, false), [editor, disabled, readOnly]);
  React.useEffect(() => {
    if (!editor || value === undefined || value === lastValue.current) return;
    lastValue.current = value;
    setSource(value);
    editor.commands.setContent(markdownToDocument(value), { emitUpdate: false });
  }, [editor, value]);
  const current = editor ? documentToMarkdown(editor.getJSON()) : source;
  const mobile = useTouch();

  return (
    <div {...props} ref={ref} data-slot="markdown-editor" data-disabled={disabled || undefined} data-readonly={readOnly || undefined} className={cn("flex min-w-0 flex-col rounded-sm focus-within:outline-1 focus-within:outline-ion-deep/50 focus-within:outline-offset-4", disabled && "opacity-50", className)}>
      {editor && mobile ? <MobileToolbar editor={editor} disabled={disabled || readOnly} /> : null}
      <EditorContent editor={editor} className="min-h-44 cursor-text" onClick={(event) => { if (event.target === event.currentTarget && !disabled && !readOnly) editor?.commands.focus("end"); }} />
      {showStatus ? <div className="flex items-center justify-between gap-3 py-1.5"><span className="typ-caption">{readOnly ? "Read only" : disabled ? "Disabled" : "Markdown supported"}</span><span className="typ-caption tabular-nums">{current.length.toLocaleString()} characters</span></div> : null}
    </div>
  );
}

interface FormattingState { bold: boolean; italic: boolean; strike: boolean; code: boolean; link: boolean; bulletList: boolean; orderedList: boolean; blockquote: boolean; codeBlock: boolean }
function Toolbar({ editor, disabled, onPopoverChange }: { editor: Editor; disabled: boolean; onPopoverChange?: (open: boolean) => void }) {
  const on = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"), italic: current.isActive("italic"), strike: current.isActive("strike"), code: current.isActive("code"), link: current.isActive("link"),
      bulletList: current.isActive("bulletList"), orderedList: current.isActive("orderedList"), blockquote: current.isActive("blockquote"), codeBlock: current.isActive("codeBlock"),
    } satisfies FormattingState),
  });
  const chain = () => editor.chain().focus();
  const marks: { name: keyof FormattingState; label: string; icon: React.ReactNode; run: () => void }[] = [
    { name: "bold", label: "Bold", icon: <Bold />, run: () => chain().toggleBold().run() },
    { name: "italic", label: "Italic", icon: <Italic />, run: () => chain().toggleItalic().run() },
    { name: "strike", label: "Strikethrough", icon: <Strikethrough />, run: () => chain().toggleStrike().run() },
    { name: "code", label: "Inline code", icon: <Code />, run: () => chain().toggleCode().run() },
  ];
  const blocks: { name?: keyof FormattingState; label: string; icon: React.ReactNode; run: () => void }[] = [
    { label: "Heading 1", icon: <Heading1 />, run: () => chain().toggleHeading({ level: 1 }).run() },
    { label: "Heading 2", icon: <Heading2 />, run: () => chain().toggleHeading({ level: 2 }).run() },
    { label: "Heading 3", icon: <Heading3 />, run: () => chain().toggleHeading({ level: 3 }).run() },
    { name: "bulletList", label: "Bulleted list", icon: <List />, run: () => chain().toggleBulletList().run() },
    { name: "orderedList", label: "Numbered list", icon: <ListOrdered />, run: () => chain().toggleOrderedList().run() },
    { name: "blockquote", label: "Blockquote", icon: <Quote />, run: () => chain().toggleBlockquote().run() },
    { name: "codeBlock", label: "Code block", icon: <CodeXml />, run: () => chain().toggleCodeBlock().run() },
    { label: "Horizontal rule", icon: <Minus />, run: () => chain().setHorizontalRule().run() },
  ];
  return <div role="toolbar" aria-label="Markdown formatting" className="flex w-max min-w-full items-center gap-0.5 px-2 py-1.5">
    <IconButton label="Undo" disabled={disabled || !editor.can().undo()} onClick={() => chain().undo().run()}><Undo2 /></IconButton>
    <IconButton label="Redo" disabled={disabled || !editor.can().redo()} onClick={() => chain().redo().run()}><Redo2 /></IconButton>
    <span aria-hidden className="mx-1 h-5 w-px bg-outline" />
    {marks.map((item) => <IconButton key={item.label} label={item.label} active={on[item.name]} aria-pressed={on[item.name]} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={item.run}>{item.icon}</IconButton>)}
    <LinkButton editor={editor} active={on.link} disabled={disabled} onOpenChange={onPopoverChange} />
    <span aria-hidden className="mx-1 h-5 w-px bg-outline" />
    {blocks.map((item) => <IconButton key={item.label} label={item.label} active={item.name ? on[item.name] : false} aria-pressed={item.name ? on[item.name] : undefined} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={item.run}>{item.icon}</IconButton>)}
  </div>;
}

function LinkButton({ editor, active, disabled, onOpenChange }: { editor: Editor; active: boolean; disabled: boolean; onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = React.useState(false);
  const [address, setAddress] = React.useState("");
  const save = () => {
    const text = address.trim();
    const href = !text || /^(https?:\/\/|mailto:|tel:)/i.test(text) ? text : `https://${text}`;
    setOpen(false);
    if (!href) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else if (editor.state.selection.empty && !active) editor.chain().focus().insertContent({ type: "text", text, marks: [{ type: "link", attrs: { href } }] }).run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
  };
  return <Popover open={open} onOpenChange={(next) => { if (next) setAddress(String(editor.getAttributes("link").href ?? "")); setOpen(next); onOpenChange?.(next); }}>
    <PopoverTrigger asChild><IconButton label="Edit link" active={active} disabled={disabled}><LinkIcon /></IconButton></PopoverTrigger>
    <PopoverContent size="lg" placement="top-center"><form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); save(); }}><Input aria-label="Link address" placeholder="https://example.com" value={address} onChange={(event) => setAddress(event.target.value)} autoFocus /><Button type="submit" size="compact">{address.trim() || !active ? "Set" : "Remove"}</Button></form></PopoverContent>
  </Popover>;
}


/** Touch-only formatting, placed above the visible software keyboard. */
function MobileToolbar({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const [focused, setFocused] = React.useState(editor.isFocused);
  const [popoverOpen, setPopoverOpen] = React.useState(false);
  const interacting = React.useRef(false);
  const interactionTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [box, setBox] = React.useState({ left: 0, bottom: 0, width: typeof window === "undefined" ? 0 : window.innerWidth });
  React.useEffect(() => {
    const focus = () => { interacting.current = false; clearTimeout(interactionTimer.current); setFocused(true); };
    const blur = () => { if (!interacting.current) setFocused(false); };
    editor.on("focus", focus);
    editor.on("blur", blur);
    return () => { editor.off("focus", focus); editor.off("blur", blur); clearTimeout(interactionTimer.current); };
  }, [editor]);
  const place = React.useCallback(() => {
    const viewport = window.visualViewport;
    if (!viewport) { setBox({ left: 0, bottom: 0, width: window.innerWidth }); return; }
    setBox({ left: viewport.offsetLeft, bottom: Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height), width: viewport.width });
  }, []);
  React.useLayoutEffect(place, [place]);
  React.useEffect(() => {
    const viewport = window.visualViewport;
    window.addEventListener("resize", place);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => { window.removeEventListener("resize", place); viewport?.removeEventListener("resize", place); viewport?.removeEventListener("scroll", place); };
  }, [place]);
  if ((!focused && !popoverOpen) || disabled) return null;
  return createPortal(
    <div data-slot="markdown-mobile-toolbar" onPointerDown={(event) => { event.preventDefault(); interacting.current = true; clearTimeout(interactionTimer.current); }} onPointerUp={() => { clearTimeout(interactionTimer.current); interactionTimer.current = setTimeout(() => { interacting.current = false; setFocused(editor.isFocused); }, 150); }} onPointerCancel={() => { interacting.current = false; setFocused(editor.isFocused); }} className="fixed z-50 overflow-x-auto overscroll-x-contain border-t border-outline bg-popover shadow-[0_-4px_16px_-12px_var(--ink)]" style={{ left: box.left, bottom: box.bottom, width: box.width }}>
      <Toolbar editor={editor} disabled={disabled} onPopoverChange={setPopoverOpen} />
    </div>,
    document.body,
  );
}
