import type { ContentProps } from "@twodb/app-kit/hub";
import { messageOf, type Kernel, type Space, type SpaceId } from "@twodb/app-kit/lib";
import { onOpened, startWorker, webHost, webPush } from "@twodb/app-kit/web";
import { Alert, Page, Text } from "@twodb/blocks";
import { rpc } from "@twodb/session";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { AREAS, type Area, type Host, type Methods } from "../host.ts";
import { Kinetic } from "../Shell.tsx";

const kineticHost = (workspace: string, spaces: SpaceId[]): Host => ({
  ...webHost<Methods, Area>(workspace, spaces, AREAS),
  addressOf: (path) => location.origin + path,
  push: webPush("kinetic", workspace),
  onOpen: (go) => onOpened("kinetic", workspace, go),
});

/** Kinetic inside of the hub, with the projects of all spaces. */
export default function KineticHub({ workspace, me, base }: ContentProps) {
  useEffect(() => startWorker("kinetic"), []);
  const read = useQuery({ queryKey: ["spaces"], queryFn: () => rpc("kernel.spaces", {}, { workspace }) as Promise<Kernel.Space[]>, staleTime: 60_000 });
  const spaces = useMemo<Space[] | undefined>(() => read.data?.map(({ id, name }) => ({ id: id as SpaceId, name })), [read.data]);
  const ids = spaces?.map((s) => s.id).join(" ");
  // It stays the same as long as the spaces do.
  const host = useMemo(() => (ids === undefined ? undefined : kineticHost(workspace, ids.split(" ").filter(Boolean) as SpaceId[])), [workspace, ids]);
  if (host && spaces) return <Kinetic key={ids} host={host} me={me} spaces={spaces} base={base} />;
  return (
    <Page width="narrow">
      {read.error ? (
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void read.refetch() }}>
          {messageOf(read.error)}
        </Alert>
      ) : (
        <Text type="body-muted">Loading…</Text>
      )}
    </Page>
  );
}
