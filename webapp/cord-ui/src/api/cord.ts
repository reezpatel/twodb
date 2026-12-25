// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Everything the list of chats needs, in one call. */
  "cord.start": { params: Start; result: Overview; error: never };
  /** Gives the chat with this person, and makes it if there is none. */
  "cord.chat.direct": { params: OpenDirect; result: ChatInfo; error: never };
  /** The caller chooses the id, so sending it again is safe. */
  "cord.chat.group": { params: CreateGroup; result: ChatInfo; error: never };
  "cord.chat.get": { params: GetChat; result: ChatInfo; error: never };
  /** Title, text, picture and who may write. */
  "cord.chat.save": { params: SaveChat; result: null; error: never };
  "cord.chat.add": { params: AddMembers; result: null; error: never };
  "cord.chat.remove": { params: RemoveMember; result: null; error: never };
  "cord.chat.set_admin": { params: SetAdmin; result: null; error: never };
  /** The chat then disappears from the user's devices. */
  "cord.chat.leave": { params: LeaveChat; result: null; error: never };
  /** Deletes a group for everybody. Admins only. Not with an API key. */
  "cord.chat.delete": { params: DeleteChat; result: null; error: never };
  /** Pinned, archived, muted, marked as unread, cleared. */
  "cord.chat.save_mine": { params: SaveMine; result: null; error: never };
  /** Pictures, documents or links of a chat, the newest first. */
  "cord.chat.media": { params: ListMedia; result: MessagePage; error: never };
  /** The newest first. With `around`, this message is in the middle, e.g. after a search. The oldest message of a thread is the one it hangs on. */
  "cord.message.list": { params: ListMessages; result: MessagePage; error: never };
  /** The caller chooses the ids, so sending it again is safe. Files follow with `kernel.file.upload_link`. */
  "cord.message.send": { params: SendMessage; result: MessageInfo; error: never };
  /** After the file of an attachment was sent and `kernel.file.finish` has worked: the others are told that it is there. */
  "cord.message.uploaded": { params: Uploaded; result: null; error: never };
  /** Only one's own. */
  "cord.message.edit": { params: EditMessage; result: null; error: never };
  /** For everybody. One's own, or any as an admin of the group. */
  "cord.message.delete": { params: DeleteMessage; result: null; error: never };
  "cord.message.react": { params: React; result: null; error: never };
  "cord.message.star": { params: Star; result: null; error: never };
  "cord.message.pin": { params: Pin; result: null; error: never };
  /** The caller chooses the `key`: the same one again does nothing. */
  "cord.message.forward": { params: Forward; result: null; error: never };
  /** Who got and who read one of one's own messages. Of a reply that is only in a thread, `read` is always 0: it is not known. */
  "cord.message.receipts": { params: GetReceipts; result: ReceiptRow[]; error: never };
  "cord.message.starred": { params: ListStarred; result: MessagePage; error: never };
  /** Everything up to this message was seen. In a thread, it counts for the thread only. */
  "cord.message.read": { params: MarkRead; result: null; error: never };
  /** These chats are on this device up to here: two ticks for those who wrote it. */
  "cord.message.arrived": { params: MarkArrived; result: null; error: never };
  /** The newest first. `text` may be empty if there is a `sender`. */
  "cord.search": { params: Search; result: MessagePage; error: never };
  /** The threads the user follows, the latest first. */
  "cord.thread.list": { params: ListThreads; result: MessagePage; error: never };
  "cord.thread.follow": { params: FollowThread; result: null; error: never };
  /** One's own line and picture. */
  "cord.person.save": { params: SavePerson; result: null; error: never };
  "cord.preference.save": { params: SavePreference; result: null; error: never };
  /** What happens now. An app has it open while it runs, and says with `Looking` when nobody sees it. The first piece is `Still`: from then on nothing is missed, so load what there is after it. `device` is any text that this app always gives. */
  "cord.live": { params: Live; piece: Happened; error: never };
  /** Which chat and which thread the user sees on this device, so there is no notification for them. Lasts until the next one, or until `cord.live` of this device ends. While it is `hidden`, e.g. behind another tab, the user does not count as online because of it. */
  "cord.live.looking": { params: Looking; result: null; error: never };
  /** While typing. What comes within 3 seconds after the last one is left out. */
  "cord.live.typing": { params: Typing; result: null; error: never };
  /** If the other person is calling at this moment, it takes their call. Not with an API key. */
  "cord.call.start": { params: StartCall; result: CallTicket; error: never };
  /** Takes the call on this device. It stops ringing on the others. Not with an API key. */
  "cord.call.answer": { params: AnswerCall; result: CallTicket; error: never };
  /** Declines while it rings, otherwise ends it. Not with an API key. */
  "cord.call.end": { params: EndCall; result: null; error: never };
  /** The newest first. */
  "cord.call.list": { params: ListCalls; result: CallPage; error: never };
}

/** Available offline. */
export interface Tables {
  "cord.person": PersonRow;
  "cord.chat": ChatRow;
  "cord.member": MemberRow;
  "cord.message": MessageRow;
  "cord.reaction": ReactionRow;
  "cord.attachment": AttachmentRow;
  "cord.pin": PinRow;
  "cord.receipt": ReceiptRow;
  "cord.my_chat": MyChatRow;
  "cord.my_thread": MyThreadRow;
  "cord.star": StarRow;
  "cord.preference": PreferenceRow;
  "cord.call": CallRow;
}

export type AddMembers = {
  chat: Id<"ChatRow">;
  users: Id<"User">[];
};

/** Takes the call on this device. It stops ringing on the others. */
export type AnswerCall = {
  device: string;
  id: Id<"CallRow">;
};

export type Arrived = {
  chat: Id<"ChatRow">;
  number: number;
};

/** A picture, video, document or recording of a message. */
export type AttachmentRow = {
  /** Server: the file is in the storage, so others can open it. */
  arrived: boolean;
  chat_id: Id<"ChatRow">;
  file: Id<"File"> | null;
  height: number | null;
  id: Id<"AttachmentRow">;
  kind: string;
  message_id: Id<"MessageRow">;
  /** Of a video or recording. */
  millis: number | null;
  name: string;
  /** The order in the message, as text. */
  place: string;
  /** 30 to 100 characters: a blurred picture (ThumbHash), or the loudness of a recording. */
  preview: string;
  size: number;
  width: number | null;
};

/** A picture, video, document or recording of a message. */
export type AttachmentRowInput = {
  /** Server: the file is in the storage, so others can open it. */
  arrived: boolean;
  chat_id: Id<"ChatRow">;
  file?: Id<"File"> | null;
  height?: number | null;
  id: Id<"AttachmentRow">;
  kind: string;
  message_id: Id<"MessageRow">;
  /** Of a video or recording. */
  millis?: number | null;
  name: string;
  /** The order in the message, as text. */
  place: string;
  /** 30 to 100 characters: a blurred picture (ThumbHash), or the loudness of a recording. */
  preview: string;
  size: number;
  width?: number | null;
};

export type CallPage = {
  calls: CallRow[];
  next: string | null;
};

/** Only the server writes it. */
export type CallRow = {
  answered_at: number | null;
  by: Id<"User">;
  chat_id: Id<"ChatRow">;
  ended_at: number | null;
  id: Id<"CallRow">;
  started_at: number;
  /** ringing, running, ended, missed, declined, busy, cancelled, failed */
  state: string;
  video: boolean;
};

/** Lets one device into one call. */
export type CallTicket = {
  /** Of LiveKit */
  address: string;
  call: CallRow;
  token: string;
};

export type ChatInfo = {
  chat: ChatRow;
  last: (MessageInfo | null);
  members: MemberRow[];
  /** One of the unread ones mentions the user. */
  mentioned: boolean;
  mine: (MyChatRow | null);
  /** The pinned messages, the latest pin first. */
  pins: Quote[];
  /** How far the others are. `read` is 0 if they or the user do not want it to be seen. */
  receipts: ReceiptRow[];
  unread: number;
};

export type ChatRow = {
  about: string;
  created_at: number;
  created_by: Id<"User">;
  /** A direct chat: `Id::derived` from both people, so there is only one, also if both begin it offline. */
  id: Id<"ChatRow">;
  /** direct, group. Never changes. */
  kind: string;
  /** Direct chats only: both people, the smaller id first. Never changes. */
  one: Id<"User"> | null;
  picture: Id<"File"> | null;
  /** Groups only. */
  title: string;
  two: Id<"User"> | null;
  /** all, admins */
  who_writes: string;
};

export type ChatRowInput = {
  about: string;
  created_at: number;
  created_by: Id<"User">;
  /** A direct chat: `Id::derived` from both people, so there is only one, also if both begin it offline. */
  id: Id<"ChatRow">;
  /** direct, group. Never changes. */
  kind: string;
  /** Direct chats only: both people, the smaller id first. Never changes. */
  one?: Id<"User"> | null;
  picture?: Id<"File"> | null;
  /** Groups only. */
  title: string;
  two?: Id<"User"> | null;
  /** all, admins */
  who_writes: string;
};

/** The caller chooses the id, so sending it again is safe. */
export type CreateGroup = {
  id: Id<"ChatRow">;
  members: Id<"User">[];
  title: string;
};

/** Deletes a group for everybody. Admins only. */
export type DeleteChat = {
  chat: Id<"ChatRow">;
};

/** For everybody. One's own, or any as an admin of the group. */
export type DeleteMessage = {
  id: Id<"MessageRow">;
};

/** Only one's own. */
export type EditMessage = {
  id: Id<"MessageRow">;
  text: string;
};

/** Declines while it rings, otherwise ends it. */
export type EndCall = {
  id: Id<"CallRow">;
  /** ended, declined, busy, failed */
  why: string;
};

export type FollowThread = {
  message: Id<"MessageRow">;
  on: boolean;
};

/** The caller chooses the `key`: the same one again does nothing. */
export type Forward = {
  key: string;
  messages: Id<"MessageRow">[];
  to: Id<"ChatRow">[];
};

export type GetChat = {
  id: Id<"ChatRow">;
};

/** Who got and who read one of one's own messages. Of a reply that is only in a thread, `read` is always 0: it is not known. */
export type GetReceipts = {
  message: Id<"MessageRow">;
};

export type Happened = ({
  Changed: {
    chat: Id<"ChatRow">;
    message: Id<"MessageRow"> | null;
  };
} | {
  Receipt: {
    receipt: ReceiptRow;
  };
} | "ChangedElsewhere" | {
  Typing: {
    chat: Id<"ChatRow">;
    thread: Id<"MessageRow"> | null;
    user: Id<"User">;
  };
} | {
  Presence: {
    last_seen: number | null;
    online: boolean;
    user: Id<"User">;
  };
} | {
  Ringing: {
    call: CallRow;
  };
} | {
  CallChanged: {
    call: CallRow;
  };
} | "Missed" | "Still");

/** The chat then disappears from the user's devices. */
export type LeaveChat = {
  chat: Id<"ChatRow">;
};

/** The newest first. */
export type ListCalls = {
  after?: string | null;
  count: number;
  missed: boolean;
};

/** Pictures, documents or links of a chat, the newest first. */
export type ListMedia = {
  after?: string | null;
  chat: Id<"ChatRow">;
  count: number;
  /** pictures, files, links */
  kind: string;
};

/** The newest first. With `around`, this message is in the middle, e.g. after a search. The oldest message of a thread is the one it hangs on. */
export type ListMessages = {
  after?: number | null;
  around?: Id<"MessageRow"> | null;
  before?: number | null;
  chat: Id<"ChatRow">;
  count: number;
  thread?: Id<"MessageRow"> | null;
};

export type ListStarred = {
  after?: string | null;
  count: number;
};

/** The threads the user follows, the latest first. */
export type ListThreads = {
  after?: string | null;
  count: number;
  unread: boolean;
};

/** What happens now. An app has it open while it runs, and says with `Looking` when nobody sees it. The first piece is `Still`: from then on nothing is missed, so load what there is after it. `device` is any text that this app always gives. */
export type Live = {
  device: string;
};

/** Which chat and which thread the user sees on this device, so there is no notification for them. Lasts until the next one, or until `cord.live` of this device ends. While it is `hidden`, e.g. behind another tab, the user does not count as online because of it. */
export type Looking = {
  chat?: Id<"ChatRow"> | null;
  device: string;
  hidden?: boolean;
  thread?: Id<"MessageRow"> | null;
};

/** These chats are on this device up to here: two ticks for those who wrote it. */
export type MarkArrived = {
  chats: Arrived[];
};

/** Everything up to this message was seen. In a thread, it counts for the thread only. */
export type MarkRead = {
  chat: Id<"ChatRow">;
  number: number;
  thread?: Id<"MessageRow"> | null;
};

/** Who is in a chat. Only they get its rows. */
export type MemberRow = {
  added_by: Id<"User">;
  /** Groups only. */
  admin: boolean;
  chat_id: Id<"ChatRow">;
  joined_at: number;
  /** A person or an agent. */
  user_id: Id<"User">;
};

export type MessageInfo = {
  attachments: AttachmentRow[];
  call: (CallRow | null);
  message: MessageRow;
  quote: (Quote | null);
  reactions: ReactionRow[];
  starred: boolean;
  thread: (ThreadInfo | null);
};

export type MessagePage = {
  messages: MessageInfo[];
  more_after: boolean;
  more_before: boolean;
  next: string | null;
};

/** Never deleted while the chat exists. A deleted message keeps its row, without text and files. */
export type MessageRow = {
  /** A reply in a thread that is shown in the chat too. */
  also_in_chat: boolean;
  call_id: Id<"CallRow"> | null;
  chat_id: Id<"ChatRow">;
  deleted_at: number | null;
  edited_at: number | null;
  forwarded: boolean;
  id: Id<"MessageRow">;
  /** text, voice, call, notice. The last two are written by the server. */
  kind: string;
  notice: (Notice | null);
  /** The order in the chat, threads included. Server: a message that was not sent yet has none. */
  number: number | null;
  /** Shown above the text. From the same chat. */
  quote_id: Id<"MessageRow"> | null;
  sender_id: Id<"User">;
  /** By the clock of the device. Only for showing it. */
  sent_at: number;
  /** Markdown, only bold, italic, strike, code, lists and links. A mention is `<@01K8..>`, or `<@all>`. */
  text: string;
  /** The message this thread hangs on. It cannot be in a thread itself. */
  thread_id: Id<"MessageRow"> | null;
  /** The plugin that wrote it for the sender, e.g. `tacktick`. Only the server sets it. */
  via: string | null;
};

/** Never deleted while the chat exists. A deleted message keeps its row, without text and files. */
export type MessageRowInput = {
  /** A reply in a thread that is shown in the chat too. */
  also_in_chat: boolean;
  call_id?: Id<"CallRow"> | null;
  chat_id: Id<"ChatRow">;
  deleted_at?: number | null;
  edited_at?: number | null;
  forwarded: boolean;
  id: Id<"MessageRow">;
  /** text, voice, call, notice. The last two are written by the server. */
  kind: string;
  notice: (Notice | null);
  /** The order in the chat, threads included. Server: a message that was not sent yet has none. */
  number?: number | null;
  /** Shown above the text. From the same chat. */
  quote_id?: Id<"MessageRow"> | null;
  sender_id: Id<"User">;
  /** By the clock of the device. Only for showing it. */
  sent_at: number;
  /** Markdown, only bold, italic, strike, code, lists and links. A mention is `<@01K8..>`, or `<@all>`. */
  text: string;
  /** The message this thread hangs on. It cannot be in a thread itself. */
  thread_id?: Id<"MessageRow"> | null;
  /** The plugin that wrote it for the sender, e.g. `tacktick`. Only the server sets it. */
  via?: string | null;
};

export type MyChatRow = {
  archived: boolean;
  chat_id: Id<"ChatRow">;
  /** Everything up to here is hidden: "Clear chat". */
  cleared: number;
  /** While it is muted, mentions still give a notification. */
  mentions: boolean;
  /** Far in the future: always. */
  muted_until: number | null;
  pinned: boolean;
  /** `number` of the last message seen in the chat, threads not included. */
  read: number;
  unread_mark: boolean;
  user_id: Id<"User">;
};

export type MyChatRowInput = {
  archived: boolean;
  chat_id: Id<"ChatRow">;
  /** Everything up to here is hidden: "Clear chat". */
  cleared: number;
  /** While it is muted, mentions still give a notification. */
  mentions: boolean;
  /** Far in the future: always. */
  muted_until?: number | null;
  pinned: boolean;
  /** `number` of the last message seen in the chat, threads not included. */
  read: number;
  unread_mark: boolean;
  user_id: Id<"User">;
};

/** A thread somebody follows: started it, wrote in it, was mentioned in it, or chose to. */
export type MyThreadRow = {
  chat_id: Id<"ChatRow">;
  follows: boolean;
  message_id: Id<"MessageRow">;
  read: number;
  user_id: Id<"User">;
};

/** What happened in the chat. */
export type Notice = ("Created" | "Left" | "Pictured" | {
  Added: {
    user: Id<"User">;
  };
} | {
  Removed: {
    user: Id<"User">;
  };
} | {
  Titled: {
    title: string;
  };
} | {
  MadeAdmin: {
    user: Id<"User">;
  };
} | {
  Pinned: {
    message: Id<"MessageRow">;
  };
});

/** Gives the chat with this person, and makes it if there is none. */
export type OpenDirect = {
  user: Id<"User">;
};

export type Overview = {
  /** Whether this server can do calls. */
  calls: boolean;
  chats: ChatInfo[];
  people: PersonRow[];
  preference: (PreferenceRow | null);
  /** Threads the user follows with something new. */
  threads: number;
};

/** Everybody who can be in a chat: people, and later agents. The server keeps it up to date. Who left the workspace stays, so old messages have a name. */
export type PersonRow = {
  /** One line, chosen by the person. */
  about: string;
  /** False after leaving the workspace, or once an agent is switched off. */
  active: boolean;
  /** Of the user. An agent gets an id of its own, which no user has. */
  id: Id<"User">;
  /** person, agent */
  kind: string;
  /** Who made the agent. */
  made_by: Id<"User"> | null;
  name: string;
  picture: Id<"File"> | null;
};

export type Pin = {
  message: Id<"MessageRow">;
  on: boolean;
};

/** Pinned for everybody in the chat. */
export type PinRow = {
  at: number;
  by: Id<"User">;
  chat_id: Id<"ChatRow">;
  message_id: Id<"MessageRow">;
};

export type PreferenceRow = {
  /** `Id::derived` from the user. */
  id: Id<"PreferenceRow">;
  /** The same for "is typing", "online" and "last seen". */
  presence: boolean;
  /** all, name, nothing: what a notification shows. */
  preview: string;
  /** `22:00` to `07:00`: messages without a sound. Calls ring. */
  quiet_from: string | null;
  quiet_to: string | null;
  /** Off: nobody sees whether one has read something, and one does not see it of others. */
  receipts: boolean;
  time_zone: string;
  user_id: Id<"User">;
};

export type PreferenceRowInput = {
  /** `Id::derived` from the user. */
  id: Id<"PreferenceRow">;
  /** The same for "is typing", "online" and "last seen". */
  presence: boolean;
  /** all, name, nothing: what a notification shows. */
  preview: string;
  /** `22:00` to `07:00`: messages without a sound. Calls ring. */
  quiet_from?: string | null;
  quiet_to?: string | null;
  /** Off: nobody sees whether one has read something, and one does not see it of others. */
  receipts: boolean;
  time_zone: string;
  user_id: Id<"User">;
};

/** Enough to show it, without loading the message. */
export type Quote = {
  deleted: boolean;
  id: Id<"MessageRow">;
  kind: string;
  sender: Id<"User">;
  text: string;
};

export type React = {
  emoji: string;
  message: Id<"MessageRow">;
  on: boolean;
};

/** One person can give several. */
export type ReactionRow = {
  at: number;
  /** Of the message. */
  chat_id: Id<"ChatRow">;
  emoji: string;
  message_id: Id<"MessageRow">;
  user_id: Id<"User">;
};

/** How far somebody is. One row for each person and chat, not for each message. */
export type ReceiptRow = {
  chat_id: Id<"ChatRow">;
  /** `number` of the last message that is on one of their devices. */
  delivered: number;
  /** In the chat, not in threads. Stays 0 for somebody who does not want others to know, see `PreferenceRow::receipts`. An app of such a person does not show those of others either. */
  read: number;
  user_id: Id<"User">;
};

export type RemoveMember = {
  chat: Id<"ChatRow">;
  user: Id<"User">;
};

/** Title, text, picture and who may write. */
export type SaveChat = {
  chat: ChatRowInput;
};

/** Pinned, archived, muted, marked as unread, cleared. */
export type SaveMine = {
  mine: MyChatRowInput;
};

/** One's own line and picture. */
export type SavePerson = {
  about: string;
  picture?: Id<"File"> | null;
};

export type SavePreference = {
  preference: PreferenceRowInput;
};

/** The newest first. `text` may be empty if there is a `sender`. */
export type Search = {
  after?: string | null;
  chat?: Id<"ChatRow"> | null;
  count: number;
  sender?: Id<"User"> | null;
  text: string;
};

/** The caller chooses the ids, so sending it again is safe. Files follow with `kernel.file.upload_link`. */
export type SendMessage = {
  attachments: AttachmentRowInput[];
  message: MessageRowInput;
};

export type SetAdmin = {
  admin: boolean;
  chat: Id<"ChatRow">;
  user: Id<"User">;
};

export type Star = {
  message: Id<"MessageRow">;
  on: boolean;
};

export type StarRow = {
  at: number;
  chat_id: Id<"ChatRow">;
  message_id: Id<"MessageRow">;
  user_id: Id<"User">;
};

/** Everything the list of chats needs, in one call. */
export type Start = Record<string, never>;

/** If the other person is calling at this moment, it takes their call. */
export type StartCall = {
  chat: Id<"ChatRow">;
  device: string;
  video: boolean;
};

export type ThreadInfo = {
  /** Whether the user follows it. `unread` is 0 if not. */
  follows: boolean;
  last_at: number;
  /** Up to 3 who wrote in it, the latest first. */
  people: Id<"User">[];
  replies: number;
  unread: number;
};

/** While typing. What comes within 3 seconds after the last one is left out. */
export type Typing = {
  chat: Id<"ChatRow">;
  thread?: Id<"MessageRow"> | null;
};

/** After the file of an attachment was sent and `kernel.file.finish` has worked: the others are told that it is there. */
export type Uploaded = {
  attachment: Id<"AttachmentRow">;
};
