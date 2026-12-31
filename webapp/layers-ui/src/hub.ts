import { hubPlugin } from "@twodb/app-kit/hub";
import { Workflow } from "lucide-react";
import { createElement, lazy } from "react";

/** Loaded only when Layers is opened in the hub. */
export const layers = hubPlugin({
  id: "layers",
  label: "Layers",
  about: "Diagrams drawn by agents",
  icon: createElement(Workflow),
  content: lazy(() => import("./LayersHub.tsx")),
});
