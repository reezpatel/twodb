import type { Particle } from "../particle";
import { Dashboard, ItemsPage } from "./Inventory";
import { BinPage } from "./Bins";
import { ItemEditor, ItemPage } from "./Items";
import { PlaceEditor, PlacePage, PlacesPage } from "./Places";
import { BatchPage, PrintPage, SettingsPage } from "./OtherPages";
import { Dialogs, ResolvePage, Scanner } from "./Scanner";
import { Shell } from "./Shell";
import type { ScreenProps } from "./types";

function View({ path }: { path: string }) {
  const [page = "/unpack", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const state = query.get("state");
  const dialog = query.get("dialog");
  const go = (next: string) => { window.location.hash = next; };
  const setDialog = (next: string | null) => {
    const q = new URLSearchParams(query);
    if (next) q.set("dialog", next); else q.delete("dialog");
    go(`${page}${q.size ? `?${q}` : ""}`);
  };
  const props: ScreenProps = { state, dialog, query, go, setDialog };
  const parts = page.split("/").filter(Boolean);
  const child = parts[2];
  const sub = parts[3];
  let content: React.ReactNode;
  if (page === "/unpack") content = <Dashboard {...props} />;
  else if (parts[1] === "bins" && child) content = <BinPage {...props} id={child} />;
  else if (page === "/unpack/items/new") content = <ItemEditor {...props} />;
  else if (page === "/unpack/items") content = <ItemsPage {...props} />;
  else if (parts[1] === "items" && child) content = sub === "edit" ? <ItemEditor {...props} id={child} /> : <ItemPage {...props} id={child} />;
  else if (page === "/unpack/places/new") content = <PlaceEditor {...props} />;
  else if (page === "/unpack/places") content = <PlacesPage {...props} />;
  else if (parts[1] === "places" && child) content = sub === "edit" ? <PlaceEditor {...props} id={child} /> : <PlacePage {...props} id={child} />;
  else if (page === "/unpack/labels") content = <SettingsPage {...props} part="labels" />;
  else if (page === "/unpack/labels/print") content = <PrintPage {...props} />;
  else if (parts[1] === "labels" && parts[2] === "batch" && sub) content = <BatchPage {...props} id={sub} />;
  else if (page === "/unpack/activity") content = <SettingsPage {...props} part="activity" />;
  else if (parts[1] === "settings") content = <SettingsPage {...props} part={child} />;
  else if (parts[1] === "c") content = <ResolvePage {...props} code={child ?? "UNKNOWN"} />;
  else content = <ResolvePage {...props} state={state ?? "not-found"} code="Page not found" />;
  return <Shell path={path} state={state}>{content}{dialog?.startsWith("scan") || dialog === "scan-place" ? <Scanner {...props} /> : <Dialogs {...props} />}</Shell>;
}
const group = (name: string, rows: [string, string][]) => rows.map(([path, label]) => ({ path: `/unpack${path}`, label, group: name }));
export const unpack: Particle = {
  id: "unpack", name: "Unpack", View,
  screens: [
    ...group("Home", [["", "Inventory overview"], ["/bins/field-kit", "Bin details"], ["?state=empty", "First-use onboarding"], ["?state=loading", "Loading"], ["?state=error", "Failed"], ["?state=offline", "Offline"]]),
    ...group("Items", [["/items", "Grid"], ["/items?view=table", "Table"], ["/items?category=electronics", "Category"], ["/items?low=1", "Low stock"], ["/items?unplaced=1", "Unplaced"], ["/items?q=none", "No matches"], ["/items?selected=1", "Bulk actions"], ["/items?state=empty", "Empty inventory"], ["/items?state=loading", "Loading"], ["/items?state=error", "Failed"], ["/items?state=offline", "Offline"]]),
    ...group("Item", [["/items/resistors", "Details"], ["/items/pla", "Fractional stock"], ["/items/esp32", "Unlabeled"], ["/items/gone", "Not found"], ["/items/resistors?state=loading", "Loading"], ["/items/resistors?dialog=quantity", "Set quantity"], ["/items/resistors?dialog=move", "Move"], ["/items/resistors?dialog=replace-label", "Replace label"], ["/items/resistors?dialog=delete", "Delete"]]),
    ...group("Item editor", [["/items/new", "New item"], ["/items/new?code=K7QM2X", "Scanned label"], ["/items/new?category=cables", "Category template"], ["/items/new?loc=smd", "Prefilled place"], ["/items/resistors/edit", "Edit all fields"], ["/items/resistors/edit?state=failed", "Validation failure"], ["/items/resistors/edit?state=loading", "Loading"]]),
    ...group("Places", [["/places", "Rooms & racks"], ["/places?dialog=add-room", "Add room sheet"], ["/places?state=empty", "Empty"], ["/places?state=loading", "Loading"], ["/places/workshop", "Room details"], ["/places/workshop?dialog=add-rack", "Add rack sheet"], ["/places/rack-a", "Rack details"], ["/places/smd", "Partition details"], ["/places/gone", "Not found"], ["/places/new", "New room"], ["/places/new?parent=workshop&kind=rack", "Build rack"], ["/places/rack-a/edit", "Edit rack"], ["/places/smd/edit", "Edit partition"], ["/places/smd/edit?dialog=delete", "Delete and re-home"]]),
    ...group("Labels", [["/labels", "Generate and history"], ["/labels?state=loading", "Loading"], ["/labels/batch/workshop", "Unused labels"], ["/labels/batch/workshop?used=1", "All assigned and free"], ["/labels/print", "A4 print studio"], ["/labels/print?layout=roll-50", "Thermal roll"], ["/labels/print?state=offset", "Skip used positions"], ["/labels/print?state=code-only", "Code only"]]),
    ...group("Scanner", [["?dialog=scan", "Find"], ["?dialog=scan-putaway", "Put away"], ["?dialog=scan-stock-in", "Stock in"], ["?dialog=scan-stock-out", "Stock out"], ["?dialog=scan&state=denied", "Permission denied"], ["?dialog=scan&state=empty", "No scans yet"], ["?dialog=scan&state=manual", "Manual entry"], ["/c/K7QM2X", "Resolved item/place"], ["/c/UNKNOWN", "Unknown code"]]),
    ...group("Activity and data", [["/activity", "Activity"], ["/activity?state=empty", "Empty activity"], ["/activity?state=loading-more", "Loading older"], ["/settings", "Import and export"], ["/settings?state=preview", "CSV preview"], ["/settings?state=errors", "CSV errors"], ["/settings?state=loading", "Loading"], ["/missing", "Unknown route"]]),
  ],
};
