import * as React from "react";
import type { EditorView } from "@tiptap/pm/view";
import { Bold, ChevronDown, Code, Italic, Link as LinkIcon, Strikethrough, Underline } from "lucide-react";
import { Button } from "../button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../dropdown-menu";
import { IconButton } from "../icon-button";
import { Input } from "../input";
import { useTouch } from "../use-touch";
import { everywhere, toggleMark } from "./behavior";
import * as c from "./commands";
import { typedAddress } from "./content";
import { Floating } from "./floating";
import type { Ground } from "./ground";
import { KINDS } from "./kinds";
import { chosen } from "./selection";
import { useClosing } from "./typed-menu";

const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
const MARKS: [string, string, React.ReactNode, string][] = [["bold", "Bold", <Bold />, "B"], ["italic", "Italic", <Italic />, "I"], ["underline", "Underline", <Underline />, "U"], ["strike", "Strike through", <Strikethrough />, "Shift+S"], ["code", "Code", <Code />, "E"]];

/** Over marked text: formatting and links. */
export function Marks({ view, ground }: { view: EditorView; ground: Ground }) {
  const { marked, asked, focused } = React.useSyncExternalStore(ground.look.subscribe, ground.look.get);
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  const [menu, setMenu] = React.useState(false);
  const [held, setHeld] = React.useState(false);
  const touch = useTouch();
  // Not while the mouse is still marking.
  React.useEffect(() => {
    const down = (e: PointerEvent) => e.pointerType === "mouse" && view.dom.contains(e.target as Node) && setHeld(true);
    const up = () => setHeld(false);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    return () => (document.removeEventListener("pointerdown", down, true), document.removeEventListener("pointerup", up, true), document.removeEventListener("pointercancel", up, true));
  }, [view]);
  const link = asked?.is === "link";
  const on = link || (marked && (focused || menu) && !held);
  React.useEffect(() => {
    if (!on) return;
    document.addEventListener("selectionchange", again);
    return () => document.removeEventListener("selectionchange", again);
  }, [on]);
  if (!on) return null;
  const { state } = view;
  const at = () => {
    const { from, to } = view.state.selection;
    const [a, b] = [view.coordsAtPos(from, 1), view.coordsAtPos(to, -1)];
    return { left: a.top === b.top ? (a.left + b.right) / 2 - 130 : a.left, top: a.top, bottom: b.bottom };
  };
  if (link) return <LinkForm view={view} ground={ground} at={at} />;
  const run = (command: c.Run) => (command(view.state, view.dispatch), view.focus(), again());
  const node = state.doc.child(chosen(state)[0]);
  const kind = KINDS.find((k) => c.isKind(node, k));
  return (
    <Floating side={touch ? "below" : "above"} gap={touch ? 28 : 6} at={at} role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5 p-1">
      <DropdownMenu open={menu} onOpenChange={setMenu} modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="compact" aria-label={`Turn into, now ${kind?.label ?? "something else"}`} onMouseDown={(e) => e.preventDefault()}>
            {kind?.label ?? "Text"} <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent onCloseAutoFocus={(e) => (e.preventDefault(), view.focus())}>
          {KINDS.map((k) => (
            <DropdownMenuItem key={k.id} onSelect={() => run(c.turnInto(k, (p) => ground.titleOf(p) ?? ""))}>
              {k.icon} {k.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {MARKS.map(([name, label, icon, key]) => (
        <IconButton key={name} label={label} aria-keyshortcuts={`${isMac ? "Meta" : "Control"}+${key}`} active={everywhere(state, name)} aria-pressed={everywhere(state, name)} onMouseDown={(e) => e.preventDefault()} onClick={() => run(toggleMark(name))}>
          {icon}
        </IconButton>
      ))}
      <IconButton label="Link" aria-keyshortcuts={`${isMac ? "Meta" : "Control"}+K`} active={everywhere(state, "link")} onMouseDown={(e) => e.preventDefault()} onClick={() => ground.ask({ is: "link" })}>
        <LinkIcon />
      </IconButton>
    </Floating>
  );
}

function LinkForm({ view, ground, at }: { view: EditorView; ground: Ground; at: () => { left: number; top: number; bottom: number } }) {
  const range = React.useRef(linkRange(view));
  const [address, setAddress] = React.useState(range.current.href);
  const [wrong, setWrong] = React.useState(false);
  const close = () => (ground.ask(undefined), view.focus());
  const box = useClosing(true, close);
  const save = () => {
    const href = typedAddress(address);
    if (address.trim() && !href) return setWrong(true);
    const { from, to } = range.current;
    const mark = view.state.schema.marks["link"]!;
    const tr = view.state.tr.removeMark(from, to, mark);
    view.dispatch(href ? tr.addMark(from, to, mark.create({ href })) : tr);
    close();
  };
  return (
    <Floating side="below" at={at} role="dialog" aria-label="Link" className="w-80 p-2">
      <div ref={box}>
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), e.stopPropagation(), save())}>
          <Input autoFocus aria-label="Address of the link" aria-invalid={wrong} placeholder="https://" value={address} onChange={(e) => (setAddress(e.target.value), setWrong(false))} />
          <Button type="submit" size="compact">
            {address.trim() || !range.current.href ? "Set" : "Remove"}
          </Button>
        </form>
        {wrong ? <p role="alert" className="pt-1.5 text-xs text-destructive">This is no address of the web or a mail.</p> : null}
      </div>
    </Floating>
  );
}
/** What is marked, or the whole link that the cursor is in. */
function linkRange(view: EditorView): { from: number; to: number; href: string } {
  const { doc, selection: s, schema } = view.state;
  const mark = schema.marks["link"]!;
  let href = "";
  if (!s.empty) {
    doc.nodesBetween(s.from, s.to, (n) => void (href ||= (mark.isInSet(n.marks)?.attrs["href"] as string | undefined) ?? ""));
    return { from: s.from, to: s.to, href };
  }
  const $p = s.$head;
  const has = mark.isInSet($p.marks()) ?? ($p.nodeAfter ? mark.isInSet($p.nodeAfter.marks) : undefined);
  if (!has) return { from: s.from, to: s.to, href };
  let [from, to] = [$p.pos, $p.pos];
  $p.parent.forEach((n, offset) => {
    const start = $p.start() + offset;
    if (has.isInSet(n.marks) && start <= to && start + n.nodeSize >= from) (from = Math.min(from, start)), (to = Math.max(to, start + n.nodeSize));
  });
  return { from, to, href: has.attrs["href"] as string };
}
