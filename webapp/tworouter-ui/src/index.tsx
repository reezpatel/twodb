import { hubPlugin } from "@twodb/app-kit/hub";
import { Route } from "lucide-react";
import { lazy } from "react";

/** For the hub. The screens are only loaded when somebody opens them. */
export const tworouter = hubPlugin({
  id: "tworouter",
  label: "TwoRouter",
  about: "One API for all your AI providers",
  icon: <Route />,
  content: lazy(() => import("./TwoRouter.tsx")),
});
