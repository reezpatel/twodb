import { hubPlugin } from "@twodb/app-kit/hub";
import { FileText } from "lucide-react";
import { createElement, lazy } from "react";

/** Loaded only when Folio is opened in the hub. */
export const folio = hubPlugin({
  id: "folio",
  label: "Folio",
  about: "Pages for notes, documents and databases",
  icon: createElement(FileText),
  content: lazy(() => import("./hub/FolioHub.tsx")),
});

