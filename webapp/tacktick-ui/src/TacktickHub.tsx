import type { ContentProps } from "@twodb/app-kit/hub";
import { messageOf, type Kernel, type Space, type SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { Alert, Page, Text } from "@twodb/blocks";
import { rpc } from "@twodb/session";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { AREAS, type Area, type Host, type Methods } from "./host.ts";
import { Tacktick } from "./Shell.tsx";

const tacktickHost = (workspace: string, spaces: SpaceId[], base: string): Host => ({
  ...webHost<Methods, Area>(workspace, spaces, AREAS),
  addressOf: (page) => `${location.origin}${base}/${page}`,
});

/** All spaces of the workspace, with addresses below the hub's Tacktick route. */
export default function TacktickHub({ workspace, me, base }: ContentProps) {
  const read = useQuery({ queryKey: ["spaces", workspace], queryFn: () => rpc("kernel.spaces", {}, { workspace }) as Promise<Kernel.Space[]>, staleTime: 60_000 });
  const spaces = useMemo<Space[] | undefined>(() => read.data?.map(({ id, name }) => ({ id: id as SpaceId, name })), [read.data]);
  const ids = spaces?.map((space) => space.id).join(" ");
  const host = useMemo(() => ids === undefined ? undefined : tacktickHost(workspace, ids.split(" ").filter(Boolean) as SpaceId[], base), [workspace, ids, base]);
  if (host && spaces) return <Tacktick key={ids} host={host} me={me} spaces={spaces} allSpaces={spaces} base={base} />;
  return <Page width="narrow">{read.error ? <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void read.refetch() }}>{messageOf(read.error)}</Alert> : <Text variant="muted">Loading…</Text>}</Page>;
}

