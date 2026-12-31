import { hubPlugin } from "@twodb/app-kit/hub";
import { Mail } from "lucide-react";
import { createElement, lazy } from "react";

/** Loaded only when Engage is opened in the hub. */
export const engage = hubPlugin({
  id: "engage",
  label: "Engage",
  about: "Mail, calendars, contacts and SMS, together",
  icon: createElement(Mail),
  content: lazy(() => import("./EngageHub.tsx")),
});
