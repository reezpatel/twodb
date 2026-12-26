import type { SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "@twodb/folio-ui";

/** Private windows may not allow it. Then the last page is not known. */
const quiet = <T>(run: () => T) => {
  try {
    return run();
  } catch {
    return undefined;
  }
};
export function folioHost(workspace: string, spaces: SpaceId[]): Host {
  const [space] = spaces;
  const key = `folio-page ${space}`;
  return {
    ...webHost<Methods, Area>(workspace, spaces, AREAS),
    addressOf: (page) => `${location.origin}/folio/${space}/${page}`,
    last: { get: () => quiet(() => localStorage.getItem(key)) || undefined, set: (page) => void quiet(() => localStorage.setItem(key, page)) },
  };
}
