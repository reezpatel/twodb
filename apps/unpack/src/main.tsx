import { nativeHost, startApp } from "@twodb/app-kit/native";
import { AREAS, Unpack, type Area, type Host, type Methods } from "@twodb/unpack-ui";
import { MonitorCheck } from "lucide-react";
import "./styles.css";
void startApp<Host>({
  name: "Unpack", about: "Everything you own, where it belongs, labels and stock — also without a network.", usesSpaces: false,
  host: (home, spaces, options) => nativeHost<Methods, Area>(home, spaces, [...AREAS], options),
  screen: (props) => <Unpack {...props} links={[{ id: "account", label: "Workspaces and sync", icon: <MonitorCheck />, onSelect: props.openAccount }]} />,
  unsaved: () => false, save: () => Promise.resolve(), onMenu: () => {},
  onLink: (link) => {
    const url = new URL(link);
    if (url.protocol !== "unpack:") return;
    if (url.host === "scan") location.assign("/?scan=1");
    else if (url.host === "c" && url.pathname.length > 1) location.assign(`/c${url.pathname}`);
  },
});
