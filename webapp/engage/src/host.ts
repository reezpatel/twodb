import type { Kernel, SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/engage-ui";
import { pushOf } from "./worker.ts";

export function engageHost(workspace: string, spaces: SpaceId[]): Host {
  const host = webHost<Methods & Pick<Kernel.Methods, "kernel.push.key" | "kernel.push.add" | "kernel.push.remove">, Area>(workspace, spaces, AREAS);
  return {
    ...host,
    push: pushOf(host),
    handleMailto: "registerProtocolHandler" in navigator ? () => navigator.registerProtocolHandler("mailto", `${location.origin}/engage/mail/inbox?mailto=%s`) : undefined,
  };
}
