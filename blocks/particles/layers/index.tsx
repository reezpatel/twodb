import { open, type Particle } from "../particle";
import { BoardActions, BoardPage } from "./BoardPage";
import { BoardSide } from "./BoardSide";
import { BoardsPage } from "./BoardsPage";
import { Dialogs } from "./Dialogs";
import { GuestPage } from "./GuestPage";
import { boards } from "./mock";
import { SettingsPage } from "./SettingsPage";
import { root, Shell } from "./Shell";
import type { Query, ScreenProps } from "./types";

function View({ path }: { path: string }) {
  const [page = "", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const now: Query = { state: query.get("state"), dialog: query.get("dialog"), tab: query.get("tab"), item: query.get("item"), panel: query.get("panel"), note: query.get("note") };
  const props: ScreenProps = {
    ...now,
    go: (change) => {
      const next = Object.entries({ ...now, ...change }).filter((e): e is [string, string] => !!e[1]);
      open(page + (next.length ? `?${new URLSearchParams(next)}` : ""));
    },
  };
  const [, , place, id = ""] = page.split("/");
  if (place === "shared") return <GuestPage {...props} />;
  const board = place === "b" ? boards.find((b) => b.id === id) : undefined;
  const way = place === "b" ? [{ label: board?.name ?? "Not found" }] : [{ label: place === "archive" ? "Archive" : place === "settings" ? "Settings" : "Boards" }];
  return (
    <Shell active={page} way={way} onNew={() => props.go({ dialog: "new" })} aside={place === "b" ? <BoardSide key={`${page} ${now.state}`} id={id} {...props} /> : null} actions={place === "b" ? <BoardActions id={id} {...props} /> : null}>
      {/* Each state starts anew; a dialog or a tab leaves the page behind it as it is. */}
      {place === "b" ? <BoardPage key={`${page} ${now.state}`} id={id} {...props} /> : place === "settings" ? <SettingsPage /> : <BoardsPage key={`${page} ${now.state}`} archived={place === "archive"} {...props} />}
      <Dialogs {...props} board={id} />
    </Shell>
  );
}

const group = (group: string, base: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `${root}${base}${path}`, label, group }));
export const layers: Particle = {
  id: "layers",
  name: "Layers",
  View,
  screens: [
    ...group("Boards", "", [
      ["", "All boards"],
      ["?item=2", "Second page"],
      ["/archive", "Archive"],
      ["?state=empty", "No board yet"],
      ["?state=nothing", "Search finds nothing"],
      ["?state=loading", "Loading"],
      ["?state=error", "Failed"],
      ["?dialog=new", "New board"],
    ]),
    ...group("Settings", "/settings", [["", "Theme"]]),
    ...group("Board", "/b/shop", [
      ["", "With the chat"],
      ["?state=empty", "Empty board"],
      ["?item=architecture%3Acms", "Comments on a box"],
      ["?panel=off", "Only the drawings"],
      ["?state=archived", "In the archive"],
      ["?state=offline", "Offline"],
      ["?state=loading", "Loading"],
      ["?state=missing", "Does not exist"],
    ]),
    ...group("Chat", "/b/shop", [
      ["?tab=chat&panel=on", "Conversation"],
      ["?state=chat-empty&panel=on", "Nothing said yet"],
      ["?state=working&panel=on", "Agent is working"],
      ["?state=question&panel=on", "Agent asks"],
      ["?state=failed&panel=on", "Agent failed"],
      ["?state=no-model&panel=on", "No model yet"],
    ]),
    ...group("Beside", "/b/shop", [
      ["?note=architecture&panel=off", "Text of a diagram"],
      ["?tab=comments&panel=on", "Comments"],
      ["?tab=comments&state=no-comments&panel=on", "No comments"],
      ["?tab=changes&panel=on", "Changes"],
      ["?tab=changes&state=no-changes&panel=on", "No changes"],
    ]),
    ...group("Dialogs", "/b/shop", [
      ["?dialog=agent", "Set up the agent"],
      ["?dialog=clear", "Forget the conversation"],
      ["?dialog=share", "Share"],
      ["?dialog=export", "Export"],
      ["?dialog=rename", "Rename"],
      ["?dialog=spaces", "Spaces"],
      ["?dialog=delete", "Delete"],
    ]),
    ...group("Guest", "/shared", [
      ["", "Shared board"],
      ["?dialog=export", "Export"],
      ["?state=dead", "Link does not work"],
    ]),
  ],
};
