import { open, type Particle } from "../particle";
import { Toasts, useToast } from "../parts/toasts";
import { CallView } from "./CallView";
import { ChatPane, GoneChat, NothingOpen, ThreadPane } from "./Conversation";
import { Dialogs } from "./Dialogs";
import { InfoPane, PersonPage } from "./Info";
import { root } from "./mock";
import { SearchPage, SettingsPage, StarredPage } from "./Pages";
import { Shell, type Area } from "./Shell";
import { CordContext, useChats, type Cord } from "./store";

function View({ path }: { path: string }) {
  return (
    <Toasts>
      <Screen path={path} />
    </Toasts>
  );
}

function Screen({ path }: { path: string }) {
  const [page = root, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const data = useChats();
  const toast = useToast();
  const [, , place = "", id, part, thread] = page.split("/");
  const area: Area = place === "threads" || place === "calls" ? place : ((query.get("list") as Area | null) ?? "chats");
  const setQuery: Cord["setQuery"] = (values) => {
    // The address may have changed since this was drawn.
    const [now, text = ""] = window.location.hash.slice(1).split("?");
    const q = new URLSearchParams(text);
    for (const [key, value] of Object.entries(values)) {
      if (value === null) q.delete(key);
      else q.set(key, value);
    }
    open(`${now || page}${q.size ? `?${q}` : ""}`);
  };
  const toChat: Cord["toChat"] = (chat, rest = "") => {
    const [sub = "", more = ""] = rest.split("?");
    const q = new URLSearchParams(more);
    if (area !== "chats") q.set("list", area);
    open(`${root}/chat/${chat}${sub}${q.size ? `?${q}` : ""}`);
  };
  const state = query.get("state");
  const cord: Cord = {
    ...data, page, query, state, dialog: query.get("dialog"), go: open, setQuery, toast, toChat, offline: state === "offline",
    call: (chat, video) => setQuery({ call: "out", with: chat, video: video ? "1" : null, size: null }),
  };

  const chat = place === "chat" ? data.chats.find((c) => c.id === id) : undefined;
  const inThread = !!chat && part === "thread" && chat.messages.some((m) => m.id === thread);
  const side = !chat ? undefined : part === "info" ? <InfoPane key={chat.id} chat={chat} /> : inThread ? <ThreadPane chat={chat} thread={thread!} /> : undefined;
  const main =
    place === "chat" ? (chat ? <ChatPane chat={chat} /> : <GoneChat />)
    : place === "starred" ? <StarredPage />
    : place === "search" ? <SearchPage />
    : place === "settings" ? <SettingsPage />
    : place === "person" ? <PersonPage id={id ?? ""} />
    : <NothingOpen area={area} />;
  return (
    <CordContext value={cord}>
      <Shell area={area} chat={chat?.id} thread={inThread ? thread : undefined} on={side ? "side" : ["", "threads", "calls"].includes(place) ? "list" : "main"} main={main} side={side} />
      <Dialogs chat={chat} />
      <CallView />
    </CordContext>
  );
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `${root}${path}`, label, group: name }));
const launch = "/chat/launch";
const sofia = "/chat/sofia";

export const cord: Particle = {
  id: "cord",
  name: "Cord",
  View,
  screens: [
    ...group("Chats", [
      ["", "All chats"],
      ["?filter=unread", "Unread chats only"],
      ["?filter=groups", "Groups only"],
      ["?filter=archive", "Archive"],
      ["?dialog=new-chat", "New chat"],
      ["?dialog=new-group", "New group"],
      [`${launch}?dialog=clear`, "Clear a chat"],
      ["?state=empty", "No chats yet"],
      ["?state=loading", "Loading the chats"],
      ["?state=error", "Chats could not be loaded"],
      [`${launch}?state=offline`, "No connection"],
    ]),
    ...group("Conversation", [
      [launch, "Group chat"],
      [sofia, "Chat with one person"],
      [`${launch}?state=unread`, "New messages"],
      ["/chat/climbing", "Somebody is typing, muted"],
      ["/chat/news", "Only admins write"],
      ["/chat/noah", "Person left the workspace"],
      ["/chat/omar", "No messages yet"],
      ["/chat/notes", "Notes to myself"],
      [`${launch}?at=l5`, "Jump to a message"],
      [`${launch}?select=l7,l8`, "Several messages selected"],
      [`${launch}?view=dawn`, "Picture viewer"],
      [`${launch}?dialog=details&message=l6`, "Details, who has read it"],
      [`${launch}?dialog=forward&message=l7`, "Forward a message"],
      [`${launch}?dialog=delete-message&message=l9`, "Delete a message"],
      [`${launch}?state=failed`, "Message not sent"],
      [`${launch}?state=uploading`, "Files on their way"],
      [`${launch}?state=loading-messages`, "Loading messages"],
      [`${launch}?state=messages-error`, "Messages could not be loaded"],
      ["/chat/gone", "Chat is not there"],
    ]),
    ...group("Writing", [
      ["/chat/jonas", "Draft that was begun"],
      [`${launch}?compose=quote`, "Answer with a quote"],
      [`${sofia}?compose=edit`, "Change a message"],
      [`${launch}?compose=files`, "Files attached"],
      [`${sofia}?compose=voice`, "Record a voice message"],
      [`${sofia}?compose=emoji`, "Choose an emoji"],
    ]),
    ...group("Threads", [
      ["/threads", "Threads I follow"],
      ["/threads?filter=unread", "Unread threads"],
      [`${launch}/thread/l5`, "Thread beside its chat"],
      [`${launch}/thread/l5?list=threads`, "Thread opened from the list"],
      [`${launch}/thread/l7`, "Thread without replies"],
      ["/threads?state=empty", "No threads yet"],
    ]),
    ...group("Calls", [
      ["/calls", "Calls"],
      ["/calls?filter=missed", "Missed calls"],
      ["/calls?state=empty", "No calls yet"],
      [`${sofia}?call=in`, "Somebody calls"],
      [`${sofia}?call=in&video=1`, "Somebody calls with video"],
      [`${sofia}?call=out`, "Ringing at the other side"],
      [`${sofia}?call=on`, "Voice call"],
      [`${sofia}?call=on&video=1`, "Video call"],
      [`${sofia}?call=on&video=1&size=small`, "Small call window"],
      [`${sofia}?call=muted`, "The other side is muted"],
      [`${sofia}?call=poor&video=1`, "Bad connection"],
      [`${sofia}?call=back`, "Connecting again"],
      [`${sofia}?call=over`, "The call is over"],
    ]),
    ...group("About", [
      [`${launch}/info`, "Group, as an admin"],
      ["/chat/news/info", "Group, as a member"],
      [`${sofia}/info`, "Chat with one person"],
      ["/person/leo", "Person"],
      ["/person/noah", "Person who left"],
      [`${launch}/info?dialog=add-members`, "Add members"],
      [`${launch}/info?dialog=remove-member&person=leo`, "Remove a member"],
      [`${launch}/info?dialog=leave`, "Leave the group"],
      [`${launch}/info?dialog=delete-group`, "Delete the group"],
    ]),
    ...group("Find", [
      ["/search", "Search"],
      ["/search?text=harbour", "Search results"],
      ["/search?text=submarine", "Nothing found"],
      ["/search?in=launch&by=sofia", "In one chat, from one person"],
      ["/starred", "Starred messages"],
      ["/starred?state=empty", "Nothing has a star"],
    ]),
    ...group("Settings", [
      ["/settings", "Settings"],
      ["/settings?state=push-refused", "Notifications refused"],
      ["/settings?dialog=keys", "Keys"],
    ]),
  ],
};

