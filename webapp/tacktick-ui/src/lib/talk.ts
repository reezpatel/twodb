/** Comments and what happened to a ticket, as one list. */
import type { ActivityRow, CommentRow } from "../api/tacktick.ts";

export type Entry = { at: number; comment: CommentRow } | { at: number; activity: ActivityRow };

/**
 * The newest first. If one of the lists has only the newest `most`, the other one is cut where it ends, so nothing seems to
 * be missing in between; `cut` then says that there is more.
 */
export function timeline(comments: CommentRow[], activity: ActivityRow[], most = Infinity): { entries: Entry[]; cut: boolean } {
  const ends = [comments.length >= most ? comments.at(-1)!.created_at : 0, activity.length >= most ? activity.at(-1)!.at : 0];
  const from = Math.max(...ends);
  const entries: Entry[] = [
    ...comments.map((comment) => ({ at: comment.created_at, comment })),
    // The comment itself is there already.
    ...activity.filter((a) => a.action !== "commented").map((a) => ({ at: a.at, activity: a })),
  ].filter((e) => e.at >= from);
  return { entries: entries.sort((a, b) => b.at - a.at), cut: from > 0 };
}
