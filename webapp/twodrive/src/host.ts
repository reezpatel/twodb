import type { SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/twodrive-ui";

/** Workspace-only online host; app-kit supplies an empty `spaces` array. */
export function twodriveHost(workspace: string, _spaces: SpaceId[]): Host {
  return webHost<Methods, Area>(workspace, [], AREAS);
}
