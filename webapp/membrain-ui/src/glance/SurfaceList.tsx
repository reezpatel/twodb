import { Loaded, messageOf, useSettled, useToasts } from "@twodb/app-kit";
import { Button, ChoiceChips, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, IconButton, OpenRow, OpenRows, PaneHead, Stack } from "@twodb/blocks";
import { Archive, ArchiveRestore, Ellipsis, LayoutDashboard, Pin, PinOff } from "lucide-react";
import { useState } from "react";
import type { SurfaceInfo } from "../api/membrain.ts";
import { useShows } from "../parts/context.tsx";
import { useHost, useRead } from "../parts/data.ts";
import { SearchInput } from "../parts/Search.tsx";

const PAGE = 50;
type Which = "all" | "nora" | "archived";

export function SurfaceMenu({ of: s, size }: { of: SurfaceInfo; size?: "lg" }) {
  const host = useHost();
  const { toast } = useToasts();
  const set = (change: { pinned?: boolean; archived?: boolean }) => void host.call("membrain.glance.present", { surface: s.id, pinned: change.pinned ?? null, archived: change.archived ?? null }).catch((e) => toast(messageOf(e), { tone: "error" }));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`More about ${s.title}`} size={size}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}>
        <DropdownMenuItem onSelect={() => set({ pinned: !s.pinned })}>
          {s.pinned ? <PinOff /> : <Pin />} {s.pinned ? "Unpin" : "Pin"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => set({ archived: !s.archived })}>
          {s.archived ? <ArchiveRestore /> : <Archive />} {s.archived ? "Take out of the archive" : "Archive"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** All surfaces that Nora and her Niris have made. */
export function SurfaceList({ open, onOpen }: { open?: string; onOpen: (id: string) => void }) {
  const show = useShows();
  const [which, setWhich] = useState<Which>("all");
  const [text, setText] = useState("");
  const [most, setMost] = useState(PAGE);
  const search = useSettled(text);
  const list = useRead("surfaces", "membrain.glance.list", { owner: { kind: which === "nora" ? "nora" : "all" }, search, archived: which === "archived", most });
  return (
    <>
      <PaneHead level={1} title="Glance" about="Small screens that Nora and Niris made for you" />
      <Stack gap="sm" padding="sm" divider="bottom">
        <SearchInput label="Search in Glance" value={text} onChange={setText} />
        <ChoiceChips<Which> label="Which" value={which} onChange={setWhich} options={[{ value: "all", label: "All" }, { value: "nora", label: "Of Nora" }, { value: "archived", label: "Archived" }]} />
      </Stack>
      <Stack grow scroll="y">
        <Loaded of={list}>
          {({ surfaces, more }) =>
            surfaces.length ? (
              <>
                <OpenRows label="Surfaces">
                  {surfaces.map((s) => (
                    <OpenRow key={s.id} title={s.title} description={[s.niri?.name ?? "Nora", s.summary].filter(Boolean).join(" · ")} lines={2} media={s.pinned ? <Pin aria-label="Pinned" role="img" /> : <LayoutDashboard aria-hidden />} time={show.short(s.changed)} active={s.id === open} actions={<SurfaceMenu of={s} />} onOpen={() => onOpen(s.id)} />
                  ))}
                </OpenRows>
                {more ? (
                  <Stack align="center" padding="sm">
                    <Button variant="link" onClick={() => setMost(most + PAGE * 2)}>
                      Show more
                    </Button>
                  </Stack>
                ) : null}
              </>
            ) : (
              <EmptyState icon={<LayoutDashboard />} title={search ? "Nothing found" : which === "archived" ? "Nothing is archived" : "Nothing here yet"} description={search || which === "archived" ? undefined : "Ask Nora for something that you want to look at again, such as your open tickets as a list."} />
            )
          }
        </Loaded>
      </Stack>
    </>
  );
}
