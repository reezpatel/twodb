import { messageOf, type Kernel, type Space, type SpaceId } from "@twodb/app-kit/lib";
import type { ContentProps } from "@twodb/app-kit/hub";
import { startWorker, webHost, webPush } from "@twodb/app-kit/web";
import { Alert, Page, Text } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { rpc } from "@twodb/session";
import { useEffect, useMemo } from "react";
import { AREAS, type Area, type Host, type Methods } from "./host.ts";
import { Engage } from "./Shell.tsx";

/** Engage inside the hub. The standalone website and native app keep their existing hosts. */
export default function EngageHub({ workspace, me, base }: ContentProps) {
  useEffect(() => startWorker("engage"), []);
  const read = useQuery({ queryKey: ["spaces", workspace], queryFn: () => rpc("kernel.spaces", {}, { workspace }) as Promise<Kernel.Space[]>, staleTime: 60_000 });
  const spaces = useMemo<Space[] | undefined>(() => read.data?.map(({ id, name }) => ({ id: id as SpaceId, name })), [read.data]);
  const ids = spaces?.map((s) => s.id).join(" ");
  const host = useMemo<Host | undefined>(() => {
    if (ids === undefined) return undefined;
    const base = webHost<Methods & Pick<Kernel.Methods, "kernel.push.key" | "kernel.push.add" | "kernel.push.remove">, Area>(workspace, ids.split(" ").filter(Boolean) as SpaceId[], [...AREAS]);
    const push = webPush("engage", workspace);
    return { ...base, push: { ...push, stop: async () => { await push.stop(); return "off"; } } };
  }, [workspace, ids]);
  if (host && spaces) return <Engage key={ids} host={host} me={me} spaces={spaces} base={base} />;
  return <Page width="narrow">{read.error ? <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void read.refetch() }}>{messageOf(read.error)}</Alert> : <Text variant="muted">Loading…</Text>}</Page>;
}
