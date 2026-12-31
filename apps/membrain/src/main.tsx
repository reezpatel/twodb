import { startApp } from "@twodb/app-kit/native";
import { AREAS, hasUnsaved, Membrain, type Host } from "@twodb/membrain-ui";
import { MonitorCheck } from "lucide-react";
import { ALL_AREAS } from "./host.ts";
import { nativeMembrainHost } from "./native.ts";
import "./styles.css";

void startApp<Host>({
  name: "Membrain",
  about: "Nora, your Niris, and Glance surfaces — hub-connected, with no local model or agent runtime on this device.",
  usesSpaces: true,
  host: nativeMembrainHost,
  screen: ({ openAccount, spaces, ...props }) => (
    <Membrain
      {...props}
      allSpaces={spaces}
      links={[{ id: "account", label: "Workspaces and sign-in", icon: <MonitorCheck />, onSelect: openAccount }]}
    />
  ),
  unsaved: hasUnsaved,
  save: () => Promise.resolve(),
  onMenu: () => {},
  onLink: (link) => {
    const match = link.match(/^twodb-membrain:\/\/open(\/.*)$/);
    if (match?.[1]) location.assign(match[1]);
  },
});

if (JSON.stringify(AREAS) !== JSON.stringify(ALL_AREAS)) throw new Error("Membrain areas are out of sync.");
