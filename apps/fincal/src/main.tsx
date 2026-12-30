import { nativeHost, startApp } from "@twodb/app-kit/native";
import { AREAS, Fincal, type Area, type Host, type Methods } from "@twodb/fincal-ui";
import { MonitorCheck } from "lucide-react";
import "./styles.css";

void startApp<Host>({
  name: "Fincal",
  about: "Your household's money, investments and plans, also without a network.",
  usesSpaces: false,
  host: (home, spaces, options) => nativeHost<Methods, Area>(home, spaces, AREAS, options),
  screen: ({ openAccount, ...props }) => <Fincal {...props} phone links={[{ id: "account", label: "Workspaces and sync", icon: <MonitorCheck />, onSelect: openAccount }]} />,
  unsaved: () => false,
  save: () => Promise.resolve(),
  onMenu: () => {},
  onLink: (link) => {
    if (link.startsWith("twodb-fincal://add-transaction")) location.assign("/?dialog=transaction");
    else if (link.startsWith("/engage/")) location.assign(link);
  },
});
