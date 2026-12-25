import type { SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/unpack-ui";

export function unpackHost(workspace: string, spaces: SpaceId[]): Host {
  return webHost<Methods, Area>(workspace, spaces, AREAS);
}
