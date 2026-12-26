import { ask, nativeHost, startApp } from "@twodb/app-kit/native";
import { AREAS, Engage, hasUnsaved, isOrder, nameOfRow, saveAll, tellEngage, type Area, type Host, type Methods } from "@twodb/engage-ui";
import { MonitorCheck } from "lucide-react";
import "./styles.css";

void startApp<Host>({
  name: "Engage",
  about: "Mail, calendar and contacts, also without a network.",
  host: (home, spaces, o) => ({ ...nativeHost<Methods, Area>(home, spaces, AREAS, o), handleMailto: () => void ask("open_links_here").catch(o.onProblem) }),
  screen: ({ openAccount, ...props }) => <Engage {...props} dropToWrite links={[{ id: "account", label: "Workspaces and sync", icon: <MonitorCheck />, onSelect: openAccount }]} />,
  unsaved: hasUnsaved,
  save: saveAll,
  onMenu: (id) => isOrder(id) && tellEngage(id),
  onLink: (mailto) => tellEngage({ mailto }),
  describe: (r) => nameOfRow(r.at.table, r.row),
});
