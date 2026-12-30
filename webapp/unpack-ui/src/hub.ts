import { hubPlugin } from "@twodb/app-kit/hub";
import { Boxes } from "lucide-react";
import { createElement, lazy } from "react";

/** Unpack inside the TwoDB hub. The native app uses the same screens with its offline host. */
export const unpack = hubPlugin({
  id: "unpack",
  label: "Unpack",
  about: "Everything you own, where it belongs, labels and stock",
  icon: createElement(Boxes),
  content: lazy(() => import("./UnpackHub.tsx")),
});
