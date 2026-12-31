import type { ToastTone } from "../../src";
import type { PageItem } from "./mock";

export interface ScreenProps {
  page: string;
  state: string | null;
  dialog: string | null;
  query: URLSearchParams;
  go: (path: string) => void;
  setQuery: (changes: Record<string, string | null>) => void;
  openDialog: (dialog: string | null) => void;
  toast: (message: string, tone?: ToastTone) => void;
}

export const flatten = (items: PageItem[]): PageItem[] => items.flatMap((item) => [item, ...flatten(item.children ?? [])]);

