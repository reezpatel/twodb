import * as React from "react";
import type { EditorView } from "@tiptap/pm/view";
import { ArrowDown, ArrowUp, Copy, GripVertical, IndentDecrease, IndentIncrease, Plus, Repeat2, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "../dropdown-menu";
import { cn } from "../utils";
import { hiddenBy } from "./behavior";
import * as c from "./commands";
import { MOST_BLOCKS, MOST_DEPTH } from "./content";
import type { Ground } from "./ground";
import { KINDS } from "./kinds";
import { blockAt } from "./page-editor";
import { BlocksSelection, chosen, depthsOf, endOf, indexOf } from "./selection";

const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";
const STEP = 26;
interface Drop {
  before: number;
  depth: number;
  top: number;
  left: number;
}
const grip = "flex h-6 cursor-grab touch-none items-center justify-center rounded-[4px] text-ink-muted outline-none hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4";

/** Beside the block under the pointer, or the one with the cursor: a menu, and a grip to drag it. */
export function BlockHandle({ view, ground, newId, box, onProblem }: { view: EditorView; ground: Ground; newId: () => string; box: React.RefObject<HTMLDivElement | null>; onProblem?: (text: string) => void }) {
  const { asked, focused, typed } = React.useSyncExternalStore(ground.look.subscribe, ground.look.get);
  const [on, setOn] = React.useState<{ id: string; top: number }>();
  const [open, setOpen] = React.useState(false);
  const [drop, setDrop] = React.useState<Drop>();
  const wide = React.useRef(false);
  const dragging = React.useRef(false);
  const root = () => box.current!.parentElement!;
  const put = React.useCallback((dom: HTMLElement | undefined, id: string | undefined) => {
    if (!dom || !id) return;
    // In the middle of its first line.
    const inner = dom.querySelector<HTMLElement>("[data-text]") ?? dom;
    const style = getComputedStyle(inner);
    const first = inner.getBoundingClientRect().top + (parseFloat(style.paddingTop) || 0);
    const high = dom.dataset["thing"] ? 24 : parseFloat(style.lineHeight) || 24;
    const top = Math.round(first - root().getBoundingClientRect().top + (Math.min(high, 32) - 24) / 2);
    setOn((old) => (old?.id === id && old.top === top ? old : { id, top }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The mouse.
  React.useEffect(() => {
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || dragging.current || open || e.buttons) return;
      const r = root().getBoundingClientRect();
      if (e.clientX < r.left - 8 || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      const b = blockAt(view, e.clientY);
      put(b?.dom, b?.id);
    };
    document.addEventListener("pointermove", move);
    return () => document.removeEventListener("pointermove", move);
  }, [view, open, put]);
  // The cursor, and what changes around it.
  React.useEffect(() => {
    const follow = () => {
      if (dragging.current || !view.hasFocus()) return;
      const dom = view.dom.children[chosen(view.state)[0]] as HTMLElement | undefined;
      put(dom, view.state.doc.child(chosen(view.state)[0]).attrs["id"] as string);
    };
    if (focused) follow();
    document.addEventListener("selectionchange", follow);
    const size = new ResizeObserver(() => follow());
    size.observe(view.dom);
    return () => (document.removeEventListener("selectionchange", follow), size.disconnect());
  }, [view, focused, put]);
  // From the keyboard.
  React.useEffect(() => {
    if (asked?.is !== "menu") return;
    put(asked.at, asked.id);
    setOpen(true);
    ground.ask(undefined);
  }, [asked, ground, put]);

  /** Marks the block, unless it is one of several that are marked. */
  const mark = () => {
    const { state } = view;
    const i = on ? indexOf(state.doc, on.id) : -1;
    if (i < 0) return false;
    const [a, b] = chosen(state);
    if (state.selection instanceof BlocksSelection && i >= a && i <= b) return true;
    const [from, to] = i >= a && i <= b && a !== b ? [a, b] : [i, i];
    view.dispatch(state.tr.setSelection(BlocksSelection.create(state.doc, from, Math.max(to, endOf(state.doc, to) - 1))));
    return true;
  };
  const run = (command: c.Run, more = false) => {
    if (more && view.state.doc.childCount >= MOST_BLOCKS) return onProblem?.(`A page has at most ${MOST_BLOCKS.toLocaleString("en")} blocks.`);
    command(view.state, view.dispatch);
  };

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button) return;
    // Otherwise the menu would open before anybody can drag.
    e.preventDefault();
    const [x, y] = [e.clientX, e.clientY];
    const button = e.currentTarget;
    button.setPointerCapture(e.pointerId);
    let target: Drop | undefined;
    let [lastX, lastY] = [x, y];
    let scroll: ReturnType<typeof setInterval> | undefined;
    const scroller = scrollerOf(view.dom);
    const look = () => setDrop((target = dropAt(view, ground, lastX - x, lastY, root())));
    const move = (m: PointerEvent) => {
      [lastX, lastY] = [m.clientX, m.clientY];
      if (!dragging.current) {
        if (Math.hypot(lastX - x, lastY - y) < 5 || !mark()) return;
        dragging.current = true;
        document.body.style.cursor = "grabbing";
        scroll = setInterval(() => {
          const r = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
          const by = lastY < r.top + 60 ? -12 : lastY > r.bottom - 60 ? 12 : 0;
          if (by) scroller.scrollBy(0, by), look();
        }, 16);
      }
      look();
    };
    const end = (moves: boolean) => {
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", up);
      button.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      clearInterval(scroll);
      document.body.style.cursor = "";
      setDrop(undefined);
      const was = dragging.current;
      dragging.current = false;
      if (!was) return moves && (mark(), setOpen(true));
      view.focus();
      if (!moves || !target) return;
      const [a, b] = chosen(view.state);
      const { before, depth } = target;
      run(c.moveTo(a, Math.max(b, endOf(view.state.doc, b) - 1), before, depth));
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.preventDefault();
      k.stopPropagation();
      cancel();
    };
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", up);
    button.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };
  const index = on ? indexOf(view.state.doc, on.id) : -1;
  if (!on || index < 0) return null;
  const node = view.state.doc.child(index);
  const several = view.state.selection instanceof BlocksSelection ? chosen(view.state)[1] - chosen(view.state)[0] + 1 : 1;
  return (
    <>
      <div className={cn("absolute left-0 z-10 flex w-6 justify-end sm:w-11", typed && "invisible")} style={{ top: on.top }} ref={(e) => void (wide.current = !!e)}>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Add a block below"
          title="Add a block below"
          className={cn(grip, "hidden w-5 cursor-pointer sm:flex")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (view.focus(), run(c.addLine(index), true), view.dispatch(view.state.tr.insertText("/")))}
        >
          <Plus />
        </button>
        <DropdownMenu
          open={open}
          onOpenChange={(o) => {
            if (o) mark();
            setOpen(o);
          }}
          modal={false}
        >
          <DropdownMenuTrigger asChild>
            <button type="button" tabIndex={-1} aria-label="Options of this block" title="Drag to move, click for more" className={cn(grip, "w-5 pointer-coarse:w-6")} onPointerDown={down}>
              <GripVertical />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" collisionPadding={8} onCloseAutoFocus={(e) => (e.preventDefault(), view.focus())}>
            {several > 1 ? <DropdownMenuLabel>{several} blocks</DropdownMenuLabel> : null}
            {node.type.name === "thing" && several === 1 ? null : (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Repeat2 className="size-4 text-ink-muted" /> Turn into
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent collisionPadding={8}>
                  {KINDS.map((k) => (
                    <DropdownMenuItem key={k.id} onSelect={() => run(c.turnInto(k, (p) => ground.titleOf(p) ?? ""))}>
                      {k.icon} {k.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <DropdownMenuItem onSelect={() => run(c.moveUp)}>
              <ArrowUp /> Move up <DropdownMenuShortcut>{MOD}⇧↑</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => run(c.moveDown)}>
              <ArrowDown /> Move down <DropdownMenuShortcut>{MOD}⇧↓</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!c.deeper(view.state)} onSelect={() => run(c.deeper)}>
              <IndentIncrease /> Move in <DropdownMenuShortcut>Tab</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!c.lessDeep(view.state)} onSelect={() => run(c.lessDeep)}>
              <IndentDecrease /> Move out <DropdownMenuShortcut>⇧Tab</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => run(c.copyBlocks(newId), true)}>
              <Copy /> Make a copy <DropdownMenuShortcut>{MOD}D</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => run(c.removeBlocks)}>
              <Trash2 /> Delete <DropdownMenuShortcut>Del</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {drop ? <div data-slot="drop-line" aria-hidden className="pointer-events-none absolute right-0 z-10 h-[3px] rounded-full bg-ion-deep" style={{ top: drop.top, left: drop.left }} /> : null}
    </>
  );
}

function scrollerOf(e: HTMLElement): Element {
  for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return document.scrollingElement!;
}
/** Where the marked blocks would go. Further to the right is deeper. */
function dropAt(view: EditorView, ground: Ground, right: number, y: number, root: HTMLElement): Drop | undefined {
  const { state } = view;
  const over = blockAt(view, y);
  if (!over) return;
  const [from, last] = chosen(state);
  const to = Math.max(last, endOf(state.doc, last) - 1);
  const depths = depthsOf(state.doc);
  const hidden = hiddenBy(state, ground.open);
  const r = over.dom.getBoundingClientRect();
  let before = y < r.top + r.height / 2 ? over.index : over.index + 1;
  // Not between a closed toggle and what it hides.
  while (before < state.doc.childCount && hidden[before]) before++;
  if (before > from && before <= to) before = from;
  const inside = before === from || before === to + 1;
  // The one above, and the one below, without what is dragged.
  let above = (inside ? from : before) - 1;
  while (above >= 0 && hidden[above]) above--;
  const below = inside ? to + 1 : before;
  const most = above < 0 ? 0 : Math.min(MOST_DEPTH, depths[above]! + 1);
  const least = below < state.doc.childCount ? Math.min(most, depths[below]!) : 0;
  const depth = Math.max(least, Math.min(most, depths[from]! + Math.round(right / STEP)));
  const [area, page] = [root.getBoundingClientRect(), view.dom.getBoundingClientRect()];
  const top = (y < r.top + r.height / 2 ? r.top : r.bottom) - area.top - 1;
  return { before: inside ? from : before, depth, top, left: page.left - area.left + depth * STEP };
}
