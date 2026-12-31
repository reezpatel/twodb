import { hubPlugin } from "@twodb/app-kit/hub";
import { SquareKanban } from "lucide-react";
import { createElement, lazy } from "react";

/** Tacktick's screens are only loaded when the app is opened in the hub. */
export const tacktick = hubPlugin({
  id: "tacktick",
  label: "Tacktick",
  about: "Boards, tickets, todo lists and habits",
  icon: createElement(SquareKanban),
  content: lazy(() => import("./TacktickHub.tsx")),
});

