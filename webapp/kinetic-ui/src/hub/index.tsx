import { hubPlugin } from "@twodb/app-kit/hub";
import { Zap } from "lucide-react";
import { lazy } from "react";

/** For the hub. The screens are only loaded when somebody opens them. */
export const kinetic = hubPlugin({
  id: "kinetic",
  label: "Kinetic",
  about: "Workflows that run by themselves",
  icon: <Zap />,
  content: lazy(() => import("./KineticHub.tsx")),
});
