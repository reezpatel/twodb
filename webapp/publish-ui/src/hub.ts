import { hubPlugin } from "@twodb/app-kit/hub";
import { createElement, lazy } from "react";
import { Globe2 } from "lucide-react";

/** The complete Publish app inside the hub; the hub owns the ribbon and workspace. */
export const publish = hubPlugin({
  id: "publish",
  label: "Publish",
  about: "Static websites on your own domain",
  icon: createElement(Globe2),
  content: lazy(() => import("./PublishHub.tsx")),
});
