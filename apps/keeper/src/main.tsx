import { startApp } from "@twodb/app-kit/native";
import { Keeper, type Host } from "@twodb/keeper-ui";
import { MonitorCheck } from "lucide-react";
import { keeperHost } from "./native.ts";
import { PinScreenshot } from "./PinScreenshot.tsx";
import "./styles.css";

void startApp<Host>({
  name: "Keeper",
  about: "Your bookmarks, reading lists and shared boards, also without a network.",
  usesSpaces: false,
  accountTools: import.meta.env.TAURI_ENV_PLATFORM === "android" ? <PinScreenshot /> : null,
  host: (home, spaces, options) => keeperHost(home, spaces, options),
  screen: ({ openAccount, ...props }) => <Keeper {...props} links={[{ id: "account", label: "Workspaces and sync", icon: <MonitorCheck />, onSelect: openAccount }]} />,
  unsaved: () => false,
  save: () => Promise.resolve(),
  onMenu: () => {},
  onLink: (link) => {
    const url = new URL(link);
    if (url.protocol !== "keeper:") return;
    if (url.host === "quick-add") {
      window.dispatchEvent(new Event("keeper:quick-add"));
    } else if (url.host === "board" && url.pathname.length > 1) location.assign(`/boards${url.pathname}`);
  },
});
