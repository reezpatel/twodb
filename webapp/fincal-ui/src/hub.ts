import { hubPlugin } from "@twodb/app-kit/hub";
import { IndianRupee } from "lucide-react";
import { createElement, lazy } from "react";

/** Fincal inside the TwoDB hub; the web host is online-only. */
export const fincal = hubPlugin({
  id: "fincal",
  label: "Fincal",
  about: "Household money, investments and plans",
  icon: createElement(IndianRupee),
  content: lazy(() => import("./FincalHub.tsx")),
});
