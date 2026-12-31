import type { ContentProps } from "@twodb/app-kit/hub";
import { messageOf, type Kernel, type Space, type SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { Alert, Page, Text } from "@twodb/blocks";
import { rpc } from "@twodb/session";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { AREAS, type Area, type Host, type Methods } from "./host.ts";
import { Layers } from "./Shell.tsx";

const layersHost = (workspace: string, spaces: SpaceId[]): Host => ({
  ...webHost<Methods, Area>(workspace, spaces, AREAS),
  // Secret links are for people without an account, so they lead to a page outside of the hub.
  addressOf: (page) => `${location.origin}${page.startsWith("shared#") ? "" : `/w/${workspace}`}/layers${page ? `/${page}` : ""}`,
});

/** Layers inside of the hub, with the boards of all spaces. */
export default function LayersHub({ workspace, me, base }: ContentProps) {
  const read = useQuery({ queryKey: ["spaces", workspace], queryFn: () => rpc("kernel.spaces", {}, { workspace }) as Promise<Kernel.Space[]>, staleTime: 60_000 });
  const spaces = useMemo<Space[] | undefined>(() => read.data?.map(({ id, name }) => ({ id: id as SpaceId, name })), [read.data]);
  const ids = spaces?.map((s) => s.id).join(" ");
  // It stays the same as long as the spaces do.
  const host = useMemo(() => (ids === undefined ? undefined : layersHost(workspace, ids.split(" ").filter(Boolean) as SpaceId[])), [workspace, ids]);
  if (host && spaces) return <Layers key={ids} host={host} me={me} spaces={spaces} base={base} />;
  return (
    <Page width="narrow">
      {read.error ? (
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void read.refetch() }}>
          {messageOf(read.error)}
        </Alert>
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </Page>
  );
}
