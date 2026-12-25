//! Who is told about a new message or a call, also when no app is open, and with which words. It only decides; sending is up to
//! the caller.
use crate::{
    people,
    text::{mentions, plain, short},
};
use chrono::{DateTime, NaiveTime};
use chrono_tz::Tz;
use cord_api::*;
use twodb_contract::prelude::*;

/// What a device shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notification {
    pub user: UserId,
    pub kind: Kind,
    pub title: String,
    pub text: String,
    pub chat: Id<ChatRow>,
    pub thread: Option<Id<MessageRow>>,
    /// Several of a chat become one, with the newest text. It goes away once the user has read up to here.
    pub number: Option<i64>,
    pub call: Option<Id<CallRow>>,
    /// Without a sound: these are the quiet hours of the user.
    pub silent: bool,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Message,
    /// The user is named in it.
    Mention,
    /// In a thread the user follows, and not in the chat.
    Reply,
    /// It is urgent: the device has to ring.
    Ringing,
    /// Stops ringing. It has no text.
    RingingOver,
    MissedCall,
}

/// Somebody in the chat.
#[derive(Debug, Clone)]
pub struct Reader {
    pub user: UserId,
    pub preference: Option<PreferenceRow>,
    pub mine: Option<MyChatRow>,
    /// What is known about the thread of the message.
    pub thread: Option<MyThreadRow>,
    /// An app shows the chat, or the thread if it is a reply that is only there.
    pub looking: bool,
}
impl Reader {
    fn preference(&self) -> PreferenceRow {
        self.preference.clone().unwrap_or_else(|| people::standard(self.user))
    }
}
pub struct New<'a> {
    pub message: &'a MessageRow,
    pub chat: &'a ChatRow,
    /// The kinds and names of its files.
    pub files: &'a [(String, String)],
    /// Whether `<@all>` counts here.
    pub all: bool,
}

/// Whether the time is between the two, also over midnight.
fn is_quiet(p: &PreferenceRow, now: i64) -> bool {
    let time = |t: &Option<String>| t.as_ref().and_then(|t| NaiveTime::parse_from_str(t, "%H:%M").ok());
    let (Some(from), Some(to)) = (time(&p.quiet_from), time(&p.quiet_to)) else { return false };
    let zone = p.time_zone.parse().unwrap_or(Tz::UTC);
    let Some(clock) = DateTime::from_timestamp_millis(now).map(|t| t.with_timezone(&zone).time()) else { return false };
    if from <= to { from <= clock && clock < to } else { from <= clock || clock < to }
}

pub fn message(new: &New, readers: &[Reader], now: i64, name: impl Fn(UserId) -> Option<String>) -> Vec<Notification> {
    let m = new.message;
    let Some(number) = m.number.filter(|_| m.deleted_at.is_none() && ["text", "voice"].contains(&&*m.kind)) else { return vec![] };
    let in_chat = m.thread_id.is_none() || m.also_in_chat;
    let named = if m.forwarded { vec![] } else { mentions(&m.text) };
    let sender = name(m.sender_id).unwrap_or_else(|| "Somebody".into());
    let (group, mut content) = (new.chat.kind == "group", content(m, new.files, &name));
    if group {
        content = format!("{sender}: {content}");
    }
    let one = |r: &Reader| {
        let mentioned = new.all && !m.forwarded || named.contains(&r.user);
        let follows = r.thread.as_ref().is_some_and(|t| t.follows);
        let muted = r.mine.as_ref().is_some_and(|c| c.muted_until.is_some_and(|t| t > now) && !(mentioned && c.mentions));
        let read = if in_chat { r.mine.as_ref().map(|c| c.read) } else { r.thread.as_ref().map(|t| t.read) }.unwrap_or(0) >= number;
        if r.user == m.sender_id || r.looking || muted || read || !in_chat && !follows {
            return None;
        }
        let p = r.preference();
        let (title, text) = match &*p.preview {
            "nothing" => ("Cord".into(), "New message".into()),
            "name" => (if group { new.chat.title.clone() } else { sender.clone() }, "New message".into()),
            _ => (if group { new.chat.title.clone() } else { sender.clone() }, content.clone()),
        };
        let kind = if mentioned { Kind::Mention } else if in_chat { Kind::Message } else { Kind::Reply };
        Some(Notification { user: r.user, kind, title, text, chat: m.chat_id, thread: m.thread_id.filter(|_| !in_chat), number: Some(number), call: None, silent: is_quiet(&p, now) })
    };
    readers.iter().filter_map(one).collect()
}
fn content(m: &MessageRow, files: &[(String, String)], name: &impl Fn(UserId) -> Option<String>) -> String {
    if m.kind == "voice" {
        return "Voice message".into();
    }
    let text = short(&plain(&m.text, name), 200);
    if !text.is_empty() {
        return text;
    }
    let all = |start: &str| files.iter().all(|f| f.0.starts_with(start));
    match files {
        [] => "New message".into(),
        [(kind, _)] if kind.starts_with("image/") => "Picture".into(),
        [(kind, _)] if kind.starts_with("video/") => "Video".into(),
        [(_, name)] => format!("File: {}", short(name, 100)),
        _ if all("image/") => format!("{} pictures", files.len()),
        _ => format!("{} files", files.len()),
    }
}

/// What the devices of the person who is called should do now. Calls also ring in quiet hours and in a muted chat.
pub fn call(call: &CallRow, reader: &Reader, name: Option<String>) -> Option<Notification> {
    if reader.user == call.by {
        return None;
    }
    let p = reader.preference();
    let title = name.filter(|_| p.preview != "nothing").unwrap_or_else(|| "Cord".into());
    let what = if call.video { "video call" } else { "call" };
    let (kind, title, text, silent) = match &*call.state {
        "ringing" => (Kind::Ringing, title, format!("Incoming {what}"), false),
        // The caller gave up, or this person was in another call.
        "missed" | "cancelled" | "busy" => (Kind::MissedCall, title, format!("Missed {what}"), is_quiet(&p, call.ended_at.unwrap_or(call.started_at))),
        _ => (Kind::RingingOver, String::new(), String::new(), true),
    };
    Some(Notification { user: reader.user, kind, title, text, chat: call.chat_id, thread: None, number: None, call: Some(call.id), silent })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chats::new_mine;

    const NOW: i64 = 1_767_225_600_000; // 1 January 2026, 0:00 in UTC
    fn who(n: u8) -> UserId {
        Id::from_bytes([n; 16])
    }
    fn name(u: UserId) -> Option<String> {
        ["", "Asha", "Ben", "Cleo"].get(u.to_bytes()[0] as usize).map(|n| n.to_string())
    }
    fn chat(kind: &str) -> ChatRow {
        ChatRow { id: Id::derived("t", "chat"), kind: kind.into(), one: None, two: None, title: "Home".into(), about: String::new(), picture: None, who_writes: "all".into(), created_by: who(1), created_at: 0 }
    }
    fn text(text: &str) -> MessageRow {
        MessageRow {
            id: Id::derived("t", "m"), chat_id: Id::derived("t", "chat"), number: Some(7), thread_id: None, also_in_chat: false, quote_id: None, sender_id: who(1), kind: "text".into(), text: text.into(),
            call_id: None, notice: Json(None), forwarded: false, via: None, sent_at: 0, edited_at: None, deleted_at: None,
        }
    }
    fn reader(n: u8) -> Reader {
        Reader { user: who(n), preference: None, mine: None, thread: None, looking: false }
    }
    /// Who is told, and how.
    fn told(m: &MessageRow, readers: &[Reader]) -> Vec<(u8, Kind)> {
        message(&New { message: m, chat: &chat("group"), files: &[], all: m.text.contains("<@all>") }, readers, NOW, name).iter().map(|n| (n.user.to_bytes()[0], n.kind)).collect()
    }
    fn say(m: &MessageRow, kind: &str, preview: &str, files: &[(&str, &str)]) -> String {
        let files: Vec<_> = files.iter().map(|f| (f.0.to_string(), f.1.to_string())).collect();
        let r = Reader { preference: Some(PreferenceRow { preview: preview.into(), ..people::standard(who(2)) }), ..reader(2) };
        let n = message(&New { message: m, chat: &chat(kind), files: &files, all: false }, &[r], NOW, name).remove(0);
        format!("{}|{}", n.title, n.text)
    }

    #[test]
    fn everybody_but_the_sender() {
        assert_eq!(told(&text("hi"), &[reader(1), reader(2), reader(3)]), [(2, Kind::Message), (3, Kind::Message)]);
        for m in [
            MessageRow { kind: "notice".into(), ..text("x") },
            MessageRow { kind: "call".into(), ..text("x") },
            MessageRow { deleted_at: Some(1), ..text("") },
            MessageRow { number: None, ..text("x") },
        ] {
            assert_eq!(told(&m, &[reader(2)]), []);
        }
    }
    #[test]
    fn muted_read_and_looking() {
        let with = |f: fn(&mut MyChatRow)| {
            let mut c = new_mine(who(2), Id::derived("t", "chat"), 0);
            f(&mut c);
            Reader { mine: Some(c), ..reader(2) }
        };
        let (named, plain) = (text(&format!("<@{}>", who(2))), text("hi"));
        let all = text("<@all>");
        for (r, for_plain, for_named) in [
            (with(|_| {}), true, true),
            (with(|c| c.muted_until = Some(NOW + 1)), false, true),
            (with(|c| c.muted_until = Some(NOW)), true, true),
            (with(|c| (c.muted_until, c.mentions) = (Some(i64::MAX), false)), false, false),
            (with(|c| c.mentions = false), true, true),
            (with(|c| c.read = 7), false, false),
            (with(|c| c.read = 6), true, true),
            (with(|c| c.archived = true), true, true),
            (Reader { looking: true, ..reader(2) }, false, false),
        ] {
            assert_eq!(told(&plain, std::slice::from_ref(&r)), if for_plain { vec![(2, Kind::Message)] } else { vec![] }, "{r:?}");
            for m in [&named, &all] {
                assert_eq!(told(m, std::slice::from_ref(&r)), if for_named { vec![(2, Kind::Mention)] } else { vec![] }, "{r:?}");
            }
        }
        assert_eq!(told(&MessageRow { forwarded: true, ..named }, &[reader(2)]), [(2, Kind::Message)]);
        assert_eq!(told(&MessageRow { forwarded: true, ..all }, &[reader(2)]), [(2, Kind::Message)]);
    }
    #[test]
    fn threads() {
        let reply = MessageRow { thread_id: Some(Id::derived("t", "top")), ..text("yes") };
        let with = |follows, read| Reader { thread: Some(MyThreadRow { user_id: who(2), message_id: Id::derived("t", "top"), chat_id: reply.chat_id, follows, read }), ..reader(2) };
        assert_eq!(told(&reply, &[with(true, 0), reader(3)]), [(2, Kind::Reply)]);
        assert_eq!(told(&reply, &[with(false, 0)]), []);
        assert_eq!(told(&reply, &[with(true, 7)]), []);
        let both = MessageRow { also_in_chat: true, ..reply.clone() };
        assert_eq!(told(&both, &[with(false, 0), reader(3)]), [(2, Kind::Message), (3, Kind::Message)]);
        let place = |m| message(&New { message: m, chat: &chat("group"), files: &[], all: false }, &[with(true, 0)], NOW, name)[0].thread;
        assert_eq!((place(&reply), place(&both)), (reply.thread_id, None));
        let read_in_chat = Reader { mine: Some(new_mine(who(2), reply.chat_id, 9)), ..with(true, 0) };
        assert_eq!(told(&reply, std::slice::from_ref(&read_in_chat)), [(2, Kind::Reply)]);
        let muted = Reader { mine: Some(MyChatRow { muted_until: Some(i64::MAX), ..new_mine(who(2), reply.chat_id, 0) }), ..with(true, 0) };
        assert_eq!(told(&reply, &[muted]), []);
    }
    #[test]
    fn what_it_says() {
        let m = text(&format!("**Hi** <@{}>\nthere", who(3)));
        assert_eq!(say(&m, "group", "all", &[]), "Home|Asha: Hi @Cleo there");
        assert_eq!(say(&m, "direct", "all", &[]), "Asha|Hi @Cleo there");
        assert_eq!(say(&m, "group", "name", &[]), "Home|New message");
        assert_eq!(say(&m, "direct", "name", &[]), "Asha|New message");
        assert_eq!(say(&m, "direct", "nothing", &[]), "Cord|New message");
        let (p, v, d) = (("image/png", "a.png"), ("video/mp4", "b.mp4"), ("application/pdf", "Bill.pdf"));
        let empty = text("");
        for (files, wanted) in [(vec![p], "Picture"), (vec![v], "Video"), (vec![d], "File: Bill.pdf"), (vec![p, p], "2 pictures"), (vec![p, d], "2 files"), (vec![], "New message")] {
            assert_eq!(say(&empty, "direct", "all", &files), format!("Asha|{wanted}"));
        }
        assert_eq!(say(&MessageRow { kind: "voice".into(), ..text("") }, "direct", "all", &[("audio/webm", "x")]), "Asha|Voice message");
        assert_eq!(say(&text(&"x".repeat(5000)), "direct", "all", &[]).chars().count(), 205);
    }
    #[test]
    fn quiet_hours() {
        let p = |from: &str, to: &str, zone: &str| PreferenceRow { quiet_from: Some(from.into()), quiet_to: Some(to.into()), time_zone: zone.into(), ..people::standard(who(2)) };
        for (p, quiet) in [
            (p("22:00", "07:00", "UTC"), true),
            (p("00:00", "07:00", "UTC"), true),
            (p("22:00", "00:00", "UTC"), false),
            (p("08:00", "12:00", "UTC"), false),
            (p("08:00", "12:00", "Asia/Tokyo"), true), // 9:00
            (p("22:00", "05:30", "Asia/Kolkata"), false), // 5:30
            (p("22:00", "05:31", "Asia/Kolkata"), true),
            (people::standard(who(2)), false),
        ] {
            assert_eq!(is_quiet(&p, NOW), quiet, "{p:?}");
            let r = Reader { preference: Some(p), ..reader(2) };
            assert_eq!(message(&New { message: &text("x"), chat: &chat("group"), files: &[], all: false }, &[r], NOW, name)[0].silent, quiet);
        }
    }
    #[test]
    fn calls() {
        let row = |state: &str| CallRow { id: Id::derived("t", "c"), chat_id: Id::derived("t", "chat"), by: who(1), video: true, state: state.into(), started_at: NOW, answered_at: None, ended_at: None };
        let quiet = PreferenceRow { quiet_from: Some("22:00".into()), quiet_to: Some("07:00".into()), ..people::standard(who(2)) };
        let r = Reader { preference: Some(quiet.clone()), mine: Some(MyChatRow { muted_until: Some(i64::MAX), ..new_mine(who(2), Id::derived("t", "chat"), 0) }), ..reader(2) };
        let show = |state: &str| call(&row(state), &r, name(who(1))).map(|n| (n.kind, format!("{}|{}", n.title, n.text), n.silent)).unwrap();
        assert_eq!(show("ringing"), (Kind::Ringing, "Asha|Incoming video call".into(), false));
        for state in ["missed", "cancelled", "busy"] {
            assert_eq!(show(state), (Kind::MissedCall, "Asha|Missed video call".into(), true));
        }
        for state in ["running", "ended", "declined", "failed"] {
            assert_eq!(show(state).0, Kind::RingingOver);
        }
        assert_eq!(call(&row("ringing"), &reader(1), None), None);
        let hidden = Reader { preference: Some(PreferenceRow { preview: "nothing".into(), ..quiet }), ..reader(2) };
        let n = call(&CallRow { video: false, ..row("ringing") }, &hidden, name(who(1))).unwrap();
        assert_eq!((&*n.title, &*n.text), ("Cord", "Incoming call"));
    }
}
