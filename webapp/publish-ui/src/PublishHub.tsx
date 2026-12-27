import type { ContentProps } from "@twodb/app-kit/hub";
import { webHost } from "@twodb/app-kit/web";
import { Alert, Page, Text } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { messageOf, type Kernel, type Space, type SpaceId } from "@twodb/app-kit/lib";
import { useMemo } from "react";
import { Publish } from "./Shell.tsx";
import { scopedHost } from "./scope.ts";
import { AREAS, type Methods } from "./types.ts";

/** The hub's Router and plugin-scoped query client are supplied by PluginContent. */
export default function PublishHub({ workspace, me, base }: ContentProps) {
  const host = useMemo(() => webHost<Methods, Area>(workspace, [], AREAS), [workspace]);
  const spaces = useQuery({ queryKey: ["publish", "kernel.spaces", workspace], queryFn: async () => (await host.call("kernel.spaces", {})).map(({ id, name }: Kernel.Space) => ({ id: id as SpaceId, name }) satisfies Space) });
  if (spaces.data) return <Publish key={workspace} host={scopedHost(host, spaces.data)} me={me} spaces={spaces.data} base={base} />;
  return <Page width="narrow">{spaces.error ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void spaces.refetch() }}>The spaces could not be loaded. {messageOf(spaces.error)}</Alert> : <Text role="status">Loading the spaces of this workspace…</Text>}</Page>;
}
type Area = (typeof AREAS)[number];
