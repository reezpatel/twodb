import type { Area } from "@twodb/keeper-ui";

/** Keep in sync with the production Keeper areas; the Rust watcher reports the table names. */
export function keeperAreas(): Area[] {
  return ["boards", "board", "bookmarks", "folders", "deleted", "profiles", "preferences", "transfers"];
}
