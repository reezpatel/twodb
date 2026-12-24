import { useQueryClient } from "@tanstack/react-query";
import { messageOf, useToasts } from "@twodb/app-kit";
import type { BoardRow, Overview, PreferenceRow } from "../api/tacktick.ts";
import { firstPreference, useTacktick } from "./context.tsx";
import { changed } from "./data.ts";

const START = ["start", "tacktick.start", {}];
let queue: Promise<unknown> = Promise.resolve();

/**
 * These rows are saved as a whole. So each change begins with the result of the one before, although the server has not
 * answered yet, and they arrive one after the other. Otherwise two quick ones would undo each other.
 */
function useSave() {
  const client = useQueryClient();
  const { toast } = useToasts();
  return async (make: (now: Overview) => { next: Overview; send: () => Promise<unknown> } | undefined, done?: string): Promise<void> => {
    const now = client.getQueryData<Overview>(START);
    const made = now && make(now);
    if (!made) return;
    void client.cancelQueries({ queryKey: START });
    client.setQueryData(START, made.next);
    const mine = queue.then(made.send);
    const all = (queue = mine.catch(() => {}));
    try {
      await mine;
      if (done) toast(done);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
    // Only the last one reads again; before that, the answer may be older than what is shown.
    if (all === queue) await changed(client, "tickets", "ticket", "notices");
  };
}
export function useSavePreference(): (part: Partial<PreferenceRow>) => void {
  const { host, me } = useTacktick();
  const save = useSave();
  return (part) =>
    void save((now) => {
      const preference = { ...(now.preference ?? firstPreference(me.user)), ...part };
      return { next: { ...now, preference }, send: () => host.call("tacktick.preference.save", { preference }) };
    });
}
/** For a board of the selected spaces; another one is saved as it was given. */
export function useSaveBoard(row: BoardRow): (part: Partial<BoardRow>, done?: string) => void {
  const { host } = useTacktick();
  const save = useSave();
  return (part, done) =>
    void save((now) => {
      const board = { ...(now.boards.find((b) => b.board.id === row.id)?.board ?? row), ...part };
      return { next: { ...now, boards: now.boards.map((b) => (b.board.id === row.id ? { ...b, board } : b)) }, send: () => host.call("tacktick.board.save", { board }) };
    }, done);
}
