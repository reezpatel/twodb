import type { SpaceId } from "@twodb/app-kit/lib";
import { onOpened, webHost, webPush } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/membrain-ui";

export function membrainHost(workspace: string, spaces: SpaceId[]): Host {
  return { ...webHost<Methods, Area>(workspace, spaces, AREAS), push: webPush("membrain", workspace), onOpen: (go) => onOpened("membrain", workspace, go) };
}
