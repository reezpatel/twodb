import { startApp } from "@twodb/app-kit/native";
import { AREAS, TwoDrive, type Host } from "@twodb/twodrive-ui";
import { ALL_AREAS } from "./host.ts";
import { MonitorCheck } from "lucide-react";
import { nativeTwoDriveHost } from "./native.ts";
import "./styles.css";

void startApp<Host>({
  name: "TwoDrive",
  about: "Your workspace files, shared drives and mounts — online, with no local TwoDrive database or offline queue.",
  usesSpaces: false,
  host: nativeTwoDriveHost,
  screen: ({ openAccount, ...props }) => <TwoDrive {...props} links={[{ id: "account", label: "Workspaces and sign-in", icon: <MonitorCheck />, onSelect: openAccount }]} />,
  unsaved: () => false,
  save: () => Promise.resolve(),
  onMenu: () => {},
  onLink: (link) => {
    if (link.startsWith("twodb-twodrive://my-files")) location.assign("/");
  },
});


// The pure host tests cannot import the React barrel, so assert its area mirror here.
if (JSON.stringify(AREAS) !== JSON.stringify(ALL_AREAS)) throw new Error("TwoDrive areas are out of sync.");
