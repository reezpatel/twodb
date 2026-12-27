import { hubPlugin } from "@twodb/app-kit/hub";
import { Bot } from "lucide-react";
import { lazy } from "react";

/** For the hub. The screens are only loaded when somebody opens them. */
export const decode = hubPlugin({
  id: "decode",
  label: "Decode",
  about: "Coding agents on your machines",
  icon: <Bot />,
  content: lazy(() => import("./DecodeHub.tsx")),
});
