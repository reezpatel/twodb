import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Publish, createMockHost, type SpaceId } from "@twodb/publish-ui";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";

const spaces = [
  { id: "space-product" as SpaceId, name: "Product" },
  { id: "space-marketing" as SpaceId, name: "Marketing" },
];
const host = createMockHost("visual", spaces);
const me = { is_owner: true, name: "Avery Stone", super_admin: true, user: "01VISUALUSER000000000000000" as never, workspace: "01VISUALWORKSPACE00000000000" as never, workspace_name: "TwoDB Studio" };
const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter basename="/publish">
      <Publish host={host} me={me} spaces={spaces} allSpaces={spaces} above={<div data-testid="visual-workspace">TwoDB Studio · Product + Marketing</div>} />
    </BrowserRouter>
  </QueryClientProvider>,
);
