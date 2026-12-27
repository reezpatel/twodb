import type { SpaceId } from "@twodb/app-kit/lib";
import { onOpened, webHost, webPush } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/kinetic-ui";

export function kineticHost(workspace: string, spaces: SpaceId[]): Host {
  return { ...webHost<Methods, Area>(workspace, spaces, AREAS), addressOf: (path) => location.origin + path, push: webPush("kinetic", workspace), onOpen: (go) => onOpened("kinetic", workspace, go) };
}
