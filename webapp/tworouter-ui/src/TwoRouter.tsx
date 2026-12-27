import { HostProvider } from "@twodb/app-kit";
import type { ContentProps } from "@twodb/app-kit/hub";
import { webHost } from "@twodb/app-kit/web";
import { useMemo } from "react";
import { Navigate, Route, Routes } from "react-router";
import type { Area, Methods } from "./host.ts";
import { ConnectionPage } from "./pages/ConnectionPage.tsx";
import { ConnectionsPage } from "./pages/ConnectionsPage.tsx";
import { TryPage } from "./pages/TryPage.tsx";
import { UsagePage } from "./pages/UsagePage.tsx";
import { PlaceProvider } from "./parts/place.tsx";

/** All of TwoRouter. Its addresses follow `base`; the route around it has to end with `/*`. */
export default function TwoRouter({ workspace, base, keysPage }: ContentProps) {
  // The same connections for all spaces, so none is chosen.
  const host = useMemo(() => webHost<Methods, Area>(workspace, [], ["connections", "models", "quotas", "usage"]), [workspace]);
  const place = useMemo(() => ({ base, keysPage }), [base, keysPage]);
  return (
    <HostProvider host={host}>
      <PlaceProvider value={place}>
        <Routes>
          <Route index element={<ConnectionsPage />} />
          <Route path="connections/:connection" element={<ConnectionPage />} />
          <Route path="usage" element={<UsagePage />} />
          <Route path="try" element={<TryPage />} />
          <Route path="*" element={<Navigate to={base} replace />} />
        </Routes>
      </PlaceProvider>
    </HostProvider>
  );
}
