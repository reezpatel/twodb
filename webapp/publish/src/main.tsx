import { startWebsite } from "@twodb/app-kit/web";
import { hasUnsavedPublishConfig, Publish, type Host } from "@twodb/publish-ui";
import { publishHost } from "./host.ts";
import "./styles.css";

// Optional isolated component harness in Vite development only. Production
// always starts the signed-in app-kit website with the real host.
if (import.meta.env.DEV && (new URLSearchParams(location.search).get("visual") === "1" || sessionStorage.getItem("publish-visual") === "1")) {
  sessionStorage.setItem("publish-visual", "1");
  void import("./visual.tsx");
} else {
  // Runtime app-kit supports multi-space selection. Its current shared Website
  // type has not added `true` yet, so keep this compatibility cast local.
  startWebsite({ id: "publish", name: "Publish", host: publishHost, unsaved: hasUnsavedPublishConfig, screen: Publish, spaces: true } as unknown as Parameters<typeof startWebsite<Host>>[0]);
}
