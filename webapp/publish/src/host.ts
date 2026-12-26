import type { SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, createMockHost, type Area, type Host, type Methods } from "@twodb/publish-ui";

/** Real production host. ?mock=1 is an explicit development-only stateful host. */
export function publishHost(workspace: string, spaces: SpaceId[]): Host {
  if (import.meta.env.DEV && new URLSearchParams(location.search).get("mock") === "1") {
    const selected = spaces.map((id, index) => ({ id, name: ["Product", "Marketing", "Labs"][index] ?? `Space ${index + 1}` }));
    return createMockHost(workspace, selected.length ? selected : [{ id: "space-product" as SpaceId, name: "Product" }, { id: "space-marketing" as SpaceId, name: "Marketing" }]);
  }
  return webHost<Methods, Area>(workspace, spaces, AREAS);
}
