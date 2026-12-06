import { useEffect } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { parseDrawRoute, spacePath } from "./lib/host-router.js";
import { KeypadProvider, useKeypad } from "./lib/keypad-context.js";
import { GardenShell } from "./shell/GardenShell.js";
import { RecordRoute } from "./doc/RecordRoute.js";
import { TrashPage } from "./trash/TrashPage.js";

export type { ConsolePluginContext };

/**
 * Keypad (Garden port). Space is a top-level entity, so Space-scoped pages name it in the path:
 *   `/space/:spaceId/all` → a Space's "All docs" · `/space/:spaceId/trash` → its trash
 *   `/<id>` → a page or database (its Space is intrinsic) · `?peek=<id>` opens the row peek anywhere
 * `/all` and `/trash` (old links) resolve to the active Space. Routing is the console's: the path arrives
 * through `context.routePath`.
 */
export function KeypadApp({ context, search }: { context: ConsolePluginContext; search: string }) {
  return (
    <KeypadProvider host={context} search={search}>
      <GardenShell>
        <RoutedPage />
      </GardenShell>
    </KeypadProvider>
  );
}

function RoutedPage() {
  const { router, activeSpaceId } = useKeypad();
  const route = parseDrawRoute(router.path);
  // "/" (and anything unknown) → the active Space's "All docs", like the legacy index redirect to "/all"
  useEffect(() => {
    if (route.name === "index") router.navigate(spacePath(activeSpaceId));
  }, [route.name, router, activeSpaceId]);
  switch (route.name) {
    case "all":
      return <RecordRoute all spaceId={activeSpaceId} />;
    case "trash":
      return <TrashPage />;
    case "space":
      return route.section === "trash" ? <TrashPage spaceId={route.spaceId} /> : <RecordRoute all spaceId={route.spaceId} />;
    case "record":
      return <RecordRoute key={route.id} id={route.id} />;
    default:
      return null;
  }
}
