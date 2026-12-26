import type { SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Host } from "@twodb/keeper-ui";
export function keeperHost(workspace: string, spaces: SpaceId[]): Host { return webHost(workspace, spaces, AREAS); }
