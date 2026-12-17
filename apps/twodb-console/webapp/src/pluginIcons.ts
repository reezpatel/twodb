import {
  Boxes,
  CalendarDays,
  CheckSquare,
  Code2,
  FolderOpen,
  Keyboard,
  Layers,
  LayoutGrid,
  Mail,
  NotebookPen,
  Puzzle,
  Route,
  Send,
  Timer,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";

/** Rail icons come from the same lucide set as the rest of the console so they match in weight and colour. */
const icons: Record<string, LucideIcon> = {
  decode: Code2,
  demo: NotebookPen,
  dispatch: Send,
  fincal: Wallet,
  inkeep: NotebookPen,
  keypad: Keyboard,
  kinetic: Zap,
  layer: Layers,
  repack: Boxes,
  tactick: CheckSquare,
  toodle: Timer,
  toolkit: Wrench,
  twoday: CalendarDays,
  twodrive: FolderOpen,
  twomail: Mail,
  "two-router": Route,
};

export function pluginIcon(id: string): LucideIcon {
  return icons[id] ?? Puzzle;
}

export const AppsIcon = LayoutGrid;
