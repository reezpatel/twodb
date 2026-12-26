import { isEmptyBlock, sameBlock, sameContent, type PageBlock } from "@twodb/blocks/page";

export interface Known {
  /** What is shown here. `undefined`: not there. The same for the others. */
  mine?: PageBlock;
  /** What the server had when it was asked the last time. */
  base?: PageBlock;
  /** What it has now. */
  theirs?: PageBlock;
  /** Sent from here without an answer, so the server may have it or not. `undefined`: it was deleted. */
  unsure: (PageBlock | undefined)[];
  /** The user has been asked about it and has not answered. */
  asked: boolean;
}
export interface Decision {
  /** What is shown from now on. */
  show?: PageBlock;
  ask?: true;
  /** It was deleted here, but comes back because somebody else wrote in it. */
  back?: true;
}
const same = (a: PageBlock | undefined, b: PageBlock | undefined) => (a && b ? sameBlock(a, b) : a === b);

/** Brings together one block of two people. Text that somebody wrote never goes away without a question. */
export function decide({ mine, base, theirs, unsure, asked }: Known): Decision {
  if (same(mine, theirs)) return { show: mine };
  // One's own save has arrived, only its answer has not. What is here is newer.
  if (unsure.some((b) => same(b, theirs))) return { show: mine };
  if (asked && mine && same(theirs, base)) return { show: mine, ask: true };
  // Nothing was written here. With something unsure, the server may have had more than `base`, and it was taken back here.
  const untouched = !asked && !unsure.length;
  if (untouched && same(mine, base)) return { show: theirs };
  if (!theirs) {
    // Only here, and the server never had it.
    if (!base && untouched) return { show: mine };
    if (mine && !isEmptyBlock(mine) && (!untouched || !base || !sameContent(mine, base))) return { show: mine, ask: true };
    return {};
  }
  if (!asked && base && sameContent(theirs, base)) return mine ? { show: theirs.depth === base.depth ? mine : { ...mine, depth: theirs.depth } } : {};
  if (!mine) return base ? { show: theirs, back: true } : { show: theirs };
  if (untouched && base && sameContent(mine, base)) return { show: { ...theirs, depth: mine.depth } };
  // Its id was made here and nothing else was ever sent, so whoever changed it had seen what is here.
  if (!base && !asked && unsure.length && unsure.every((b) => same(b, mine))) return { show: theirs };
  return { show: mine, ask: true };
}
