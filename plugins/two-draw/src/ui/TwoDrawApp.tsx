import { useEffect } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { parseDrawRoute } from "./lib/host-router.js";
import { TwoDrawProvider, useTwoDraw } from "./lib/two-draw-context.js";
import { GardenShell } from "./shell/GardenShell.js";
import { RecordRoute } from "./doc/RecordRoute.js";
import { TrashPage } from "./trash/TrashPage.js";

export type { ConsolePluginContext };

/**
 * Two Draw (Garden port): `/all` → all docs · `/trash` → trash · `/<id>` → a page or database · `?peek=<id>` opens the
 * row peek anywhere. Routing is the console's: the path arrives through `context.routePath`.
 */
export function TwoDrawApp({ context, search }: { context: ConsolePluginContext; search: string }) {
  return (
    <TwoDrawProvider host={context} search={search}>
      <GardenShell>
        <RoutedPage />
      </GardenShell>
    </TwoDrawProvider>
  );
}

function RoutedPage() {
  const { router } = useTwoDraw();
  const route = parseDrawRoute(router.path);
  // "/" (and anything unknown) → /all, like the legacy `<Route index element={<Navigate to="/all" replace />} />`
  useEffect(() => {
    if (route.name === "index") router.navigate("/all");
  }, [route.name, router]);
  switch (route.name) {
    case "all":
      return <RecordRoute all />;
    case "trash":
      return <TrashPage />;
    case "record":
      return <RecordRoute key={route.id} id={route.id} />;
    default:
      return null;
  }
}
