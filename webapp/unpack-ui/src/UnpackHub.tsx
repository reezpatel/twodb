import { webHost } from "@twodb/app-kit/web";
import type { ContentProps } from "@twodb/app-kit/hub";
import { Unpack } from "./context.tsx";
import { AREAS, type Area, type Host, type Methods } from "./types.ts";

/** Browser storage stays online; Android supplies the same contract through nativeHost. */
export default function UnpackHub({ workspace, me, base }: ContentProps) {
  const host: Host = webHost<Methods, Area>(workspace, [], [...AREAS]);
  return <Unpack host={host} me={me} base={base} />;
}
