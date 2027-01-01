import { hubPlugin } from "@twodb/app-kit/hub";
import { createElement, lazy } from "react";
import unpackLogo from "./assets/logo.png";

/** Unpack inside the TwoDB hub. The native app uses the same screens with its offline host. */
export const unpack = hubPlugin({
  id: "unpack",
  label: "Unpack",
  about: "Everything you own, where it belongs, labels and stock",
  icon: createElement("img", { src: unpackLogo, alt: "", className: "size-5 rounded-sm object-cover" }),
  content: lazy(() => import("./UnpackHub.tsx")),
});
