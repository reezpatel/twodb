import { useQuery, useQueryClient } from "@tanstack/react-query";
import { dayAt, firstWeekday, isZone, localZone, newId, shows, type Day, type Me, type Member, type Shows, type Space, type SpaceId } from "@twodb/app-kit";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { BoardSetup, Overview, PreferenceRow } from "../api/tacktick.ts";
import type { Host } from "../host.ts";
import { dayName } from "../lib/days.ts";
import { changed, useHost } from "./data.ts";

export interface Tacktick {
  host: Host;
  me: Me;
  /** The selected ones. */
  spaces: Space[];
  allSpaces: Space[];
  start: Overview;
  /** The boards of the selected spaces that are not archived. */
  boards: BoardSetup[];
  people: Member[];
  nameOf: (user: string) => string;
  /** The time zone of the user, and which day it is there. */
  zone: string;
  today: Day;
  /** 0 is Sunday. */
  weekStarts: number;
  show: Shows;
  /** `Today`, `Friday`, `24 Dec` */
  day: (d: Day) => string;
}
const Context = createContext<Tacktick | null>(null);
/** Everything the menus know. Only below `TacktickProvider`. */
export const useTacktick = () => useContext(Context)!;

/** What is usual, until something is saved. */
export const firstPreference = (user: string): PreferenceRow => ({ id: newId<"PreferenceRow">(), owner_id: user, default_board: null, time_zone: localZone(), week_starts: "monday", morning: null, notify_assigned: true, notify_comments: true });

/** The day changes at midnight, also while the page is open. */
function useToday(zone: string): Day {
  const [today, setToday] = useState(() => dayAt(Date.now(), zone));
  useEffect(() => {
    const look = () => setToday(dayAt(Date.now(), zone));
    look();
    const timer = setInterval(look, 15_000);
    return () => clearInterval(timer);
  }, [zone]);
  return today;
}

export function TacktickProvider({ me, spaces, allSpaces, start, people, children }: Pick<Tacktick, "me" | "spaces" | "allSpaces" | "start" | "people"> & { children: ReactNode }) {
  const host = useHost();
  const wanted = start.preference?.time_zone;
  const zone = wanted && isZone(wanted) ? wanted : localZone();
  const today = useToday(zone);
  // Without a time zone, the server counts what is due today in UTC, and the menu would show other numbers than the lists.
  const client = useQueryClient();
  const isNew = !start.preference;
  useEffect(() => {
    if (isNew) void host.call("tacktick.preference.save", { preference: firstPreference(me.user) }).then(() => changed(client), () => {});
  }, [isNew, host, me.user, client]);
  const value = useMemo<Tacktick>(() => {
    const show = shows(zone);
    const names = new Map(people.map((p) => [p.user as string, p.name]));
    return {
      host, me, spaces, allSpaces, start, people, zone, today, show,
      boards: start.boards.filter((b) => !b.board.archived),
      nameOf: (user) => names.get(user) ?? "Somebody who left",
      weekStarts: firstWeekday(start.preference?.week_starts),
      day: (d) => dayName(d, today, show.shortDay),
    };
  }, [host, me, spaces, allSpaces, start, people, zone, today]);
  return <Context value={value}>{children}</Context>;
}

/**
 * A board by its id or short name. A ticket can be on a board of a space that is not selected, e.g. if a notice leads to
 * it; such boards are only read then. `undefined` while it is not known yet, `null` if there is none.
 */
export function useSetup(name: string | undefined): BoardSetup | null | undefined {
  const { host, start, allSpaces, spaces } = useTacktick();
  const find = (all: BoardSetup[] | undefined) => all?.find((b) => b.board.id === name || b.board.prefix === name?.toUpperCase());
  const here = find(start.boards);
  const more = !!name && !here && allSpaces.length > spaces.length;
  const all = useQuery({ queryKey: ["start", "all spaces"], queryFn: () => host.call("tacktick.start", {}, allSpaces.map((s): SpaceId => s.id)), enabled: more });
  return here ?? (more && all.isPending ? undefined : (find(all.data?.boards) ?? null));
}
