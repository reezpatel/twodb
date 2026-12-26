import { startWebsite } from "@twodb/app-kit/web";
import { PublicDrive, TwoDrive } from "@twodb/twodrive-ui";
import { twodriveHost } from "./host.ts";
import "./styles.css";

if (location.pathname.startsWith("/twodrive/public/")) {
  document.querySelector<HTMLMetaElement>('meta[name="referrer"]')?.remove();
  const meta = document.createElement("meta"); meta.name = "referrer"; meta.content = "no-referrer"; document.head.append(meta);
  const root = document.getElementById("root")!;
  const { createRoot } = await import("react-dom/client");
  const { StrictMode } = await import("react");
  createRoot(root).render(<StrictMode><PublicDrive /></StrictMode>);
} else {
  startWebsite({ id: "twodrive", name: "TwoDrive", host: twodriveHost, screen: TwoDrive, spaces: false });
}
