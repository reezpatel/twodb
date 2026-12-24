import type { SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/engage-ui";

export function engageHost(workspace: string, spaces: SpaceId[]): Host {
  return {
    ...webHost<Methods, Area>(workspace, spaces, AREAS),
    handleMailto: "registerProtocolHandler" in navigator ? () => navigator.registerProtocolHandler("mailto", `${location.origin}/engage/mail/inbox?mailto=%s`) : undefined,
  };
}
