import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Composer state that must outlive the view: the unsent text of a session and
 * the session's sent-message history (for terminal-style ↑/↓ recall).
 *
 * Both live in sessionStorage, keyed by session, so switching tabs/sessions or
 * reloading the page never loses a half-typed message — the same guarantee the
 * server-side steering queue gives to sent ones.
 */

const draftKey = (sessionId: string) => `decode.draft.${sessionId}`;
const historyKey = (sessionId: string) => `decode.draft-history.${sessionId}`;
const MAX_HISTORY = 100;

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null; // private mode / storage disabled
  }
}

function write(key: string, value: string): void {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    /* ignore quota / private mode */
  }
}

export function readDraft(sessionId: string): string {
  return read(draftKey(sessionId)) ?? "";
}

export function writeDraft(sessionId: string, text: string): void {
  write(draftKey(sessionId), text);
}

export function readHistory(sessionId: string): string[] {
  const raw = read(historyKey(sessionId));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
  } catch {
    return [];
  }
}

/** Append a sent message: no consecutive duplicates, oldest dropped past the cap. */
export function pushHistory(history: string[], text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return history;
  if (history[history.length - 1] === trimmed) return history;
  return [...history, trimmed].slice(-MAX_HISTORY);
}

export function writeHistory(sessionId: string, history: string[]): void {
  write(historyKey(sessionId), JSON.stringify(history));
}

/** The caret has no line above it (start of the text or on the first line). */
export function onFirstLine(value: string, caret: number): boolean {
  return !value.slice(0, Math.max(0, caret)).includes("\n");
}

/** The caret has no line below it (end of the text or on the last line). */
export function onLastLine(value: string, caret: number): boolean {
  return !value.slice(Math.max(0, caret)).includes("\n");
}

export interface Recall {
  /** Position in the history list; null = editing the live draft again. */
  index: number | null;
  value: string;
}

/** ↑ — one message further back. Null when there is nothing older to recall. */
export function recallPrev(history: string[], index: number | null): Recall | null {
  if (history.length === 0) return null;
  if (index === null) return { index: history.length - 1, value: history[history.length - 1]! };
  if (index <= 0) return null;
  return { index: index - 1, value: history[index - 1]! };
}

/** ↓ — one message further forward; past the newest, the draft you were typing comes back. */
export function recallNext(history: string[], index: number | null, stash: string): Recall | null {
  if (index === null) return null;
  const next = index + 1;
  if (next >= history.length) return { index: null, value: stash };
  return { index: next, value: history[next]! };
}

/**
 * Unsent composer text of one session. The value is restored from
 * sessionStorage when the session is (re)opened and saved on every keystroke.
 */
export function useComposerDraft(sessionId: string): [string, (next: string) => void] {
  const [draft, setDraft] = useState(() => readDraft(sessionId));
  /** Session the current draft belongs to: a session change must load, not save. */
  const ownerRef = useRef(sessionId);
  if (ownerRef.current !== sessionId) {
    // Render-phase switch (ChatView is keyed by session, so this is only a safety net): show the new session's own
    // message before it is painted, never the previous one's.
    ownerRef.current = sessionId;
    const stored = readDraft(sessionId);
    if (stored !== draft) setDraft(stored);
  }
  // One writer: every draft (typed, recalled, cleared on send) is persisted here.
  useEffect(() => {
    writeDraft(sessionId, draft);
  }, [sessionId, draft]);
  const update = useCallback((next: string) => setDraft(next), []);
  return [draft, update];
}

export interface ComposerHistory {
  /** Message the user is currently recalling, or null while typing a fresh one. */
  index: number | null;
  /** ↑ recall; returns true when the key was consumed. */
  prev(current: string, caret: number): boolean;
  /** ↓ recall; returns true when the key was consumed. */
  next(current: string, caret: number): boolean;
  /** Record a sent message and leave recall mode. */
  push(text: string): void;
  /** Fill an empty store from the session's own transcript (a first visit in this browser can still recall). */
  seed(texts: string[]): void;
  reset(): void;
}

/**
 * Terminal-style message recall: ↑ walks back through what was sent, ↓ walks
 * forward and finally restores the draft that was being typed.
 */
export function useComposerHistory(sessionId: string, apply: (text: string) => void): ComposerHistory {
  const historyRef = useRef<string[]>(readHistory(sessionId));
  const ownerRef = useRef(sessionId);
  if (ownerRef.current !== sessionId) {
    ownerRef.current = sessionId;
    historyRef.current = readHistory(sessionId);
  }
  const indexRef = useRef<number | null>(null);
  /** The text that was in the composer before recall started. */
  const stashRef = useRef("");
  /** The last text recall put in the composer — unchanged means the walk can continue. */
  const appliedRef = useRef("");

  const move = useCallback(
    (recall: Recall | null) => {
      if (!recall) return false;
      indexRef.current = recall.index;
      appliedRef.current = recall.value;
      apply(recall.value);
      return true;
    },
    [apply],
  );

  /** A recalled message the user has not touched yet: arrow keys keep walking the history instead of moving the
   *  caret through the recalled text (which would strand a multi-line message on its last line). */
  const untouched = (current: string) => indexRef.current !== null && current === appliedRef.current;

  return {
    get index() {
      return indexRef.current;
    },
    prev(current, caret) {
      // Otherwise only when there is no line above the caret: inside a multi-line draft ↑ is cursor movement.
      if (!onFirstLine(current, caret) && !untouched(current)) return false;
      if (indexRef.current === null) stashRef.current = current;
      return move(recallPrev(historyRef.current, indexRef.current));
    },
    next(current, caret) {
      if (indexRef.current === null) return false;
      if (!onLastLine(current, caret) && !untouched(current)) return false;
      return move(recallNext(historyRef.current, indexRef.current, stashRef.current));
    },
    push(text) {
      historyRef.current = pushHistory(historyRef.current, text);
      writeHistory(sessionId, historyRef.current);
      indexRef.current = null;
      stashRef.current = "";
      appliedRef.current = "";
    },
    seed(texts) {
      // Only a store with nothing in it is seeded: messages sent from this browser always win.
      if (historyRef.current.length > 0) return;
      let next: string[] = [];
      for (const t of texts) next = pushHistory(next, t);
      if (next.length === 0) return;
      historyRef.current = next;
      writeHistory(sessionId, next);
      appliedRef.current = "";
    },
    reset() {
      indexRef.current = null;
      stashRef.current = "";
      appliedRef.current = "";
    },
  };
}

