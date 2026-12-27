import type { ContentProps } from "@twodb/app-kit/hub";
import { messageOf, type Kernel, type Space, type SpaceId } from "@twodb/app-kit/lib";
import { startWorker } from "@twodb/app-kit/web";
import { Alert, Page, Text } from "@twodb/blocks";
import { rpc } from "@twodb/session";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { Decode } from "../Shell.tsx";
import { decodeHost } from "./host.ts";

/** Decode inside of the hub, with the folders of all spaces. */
export default function DecodeHub({ workspace, me, base }: ContentProps) {
  useEffect(() => startWorker("decode"), []);
  const read = useQuery({ queryKey: ["spaces"], queryFn: () => rpc("kernel.spaces", {}, { workspace }) as Promise<Kernel.Space[]>, staleTime: 60_000 });
  const spaces = useMemo<Space[] | undefined>(() => read.data?.map(({ id, name }) => ({ id: id as SpaceId, name })), [read.data]);
  const ids = spaces?.map((s) => s.id).join(" ");
  // The connections to the workers belong to it, so it stays the same as long as the spaces do.
  const host = useMemo(() => (ids === undefined ? undefined : decodeHost(workspace, ids.split(" ").filter(Boolean) as SpaceId[])), [workspace, ids]);
  if (host && spaces) return <Decode key={ids} host={host} me={me} spaces={spaces} base={base} />;
  return (
    <Page width="narrow">
      {read.error ? (
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void read.refetch() }}>{messageOf(read.error)}</Alert>
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </Page>
  );
}
