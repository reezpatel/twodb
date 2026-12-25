//! Google Calendar, both ways, with everything that can go wrong in between.
use crate::{accounts::{begin, set_up, state_of}, calendar::{at, delete, event, guest, save, shown}, *};
use serde_json::{Value, json};
use twodb_sdk::Json;

const MAIL: &str = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send";
const CALENDARS: &str = "https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events";
const CONTACTS: &str = "https://www.googleapis.com/auth/contacts";

/// Signs in, and ticks only the boxes of `scope`.
pub async fn connect(t: &T, who: &Caller<'_>, me: &str, account: Option<Id<AccountRow>>, calendars: bool, contacts: bool, scope: &str) -> AccountRow {
    world(me, |w| w.scope = Some(format!("openid https://www.googleapis.com/auth/userinfo.email {scope}")));
    let b = who.call(BeginAccount { account, calendars: Some(calendars), contacts: Some(contacts), ..begin() }).await.unwrap();
    assert_eq!((b.url.contains("calendar.events"), b.url.contains("auth%2Fcontacts")), (calendars, contacts));
    let a = who.call(FinishAccount { state: state_of(&b.url), code: format!("code:{me}") }).await.unwrap();
    t.work().await;
    a
}
/// Google with an account that has calendars and contacts, and one calendar without any events.
pub async fn google(t: &T, who: &Caller<'_>, me: &str) -> AccountRow {
    set_up(t).await;
    and_another(t, who, me).await
}
/// One more account, when Google is set up already.
async fn and_another(t: &T, who: &Caller<'_>, me: &str) -> AccountRow {
    one_calendar(me);
    world(me, |w| w.people.groups = vec![json!({ "resourceName": "contactGroups/7", "groupType": "USER_CONTACT_GROUP", "name": "Chess" })]);
    connect(t, who, me, None, true, true, &format!("{MAIL} {CALENDARS} {CONTACTS}")).await
}
fn one_calendar(me: &str) {
    world(me, |w| {
        w.calendar.calendars = vec![json!({ "id": me, "summary": "Me", "primary": true, "accessRole": "owner", "backgroundColor": "#112233", "timeZone": "Europe/Berlin", "defaultReminders": [{ "method": "popup", "minutes": 30 }] })];
    });
}
/// An event at Google.
fn there(title: &str, start: &str) -> Value {
    let time = |plus: i64| json!({ "dateTime": rfc(at(start) + plus * HOUR), "timeZone": "Europe/Berlin" });
    json!({ "summary": title, "start": time(0), "end": time(1) })
}
fn rfc(ms: i64) -> String {
    google_things::Things::stamp(ms)
}
fn change(me: &str, id: &str, new: Value) {
    world(me, |w| w.calendar.change(id, new));
}
/// Titles and times at Google, without what was deleted.
fn at_google(me: &str) -> Vec<String> {
    world(me, |w| {
        let all = w.calendar.events.values().filter(|v| v["status"] != "cancelled");
        let mut all: Vec<_> = all.map(|v| format!("{} {}", v["summary"].as_str().unwrap_or_default(), &v["start"]["dateTime"].as_str().unwrap_or("-----whole")[5..16].replace('T', " "))).collect();
        all.sort();
        all
    })
}
/// What was changed at Google since the last time: method and mails to guests.
fn writes(me: &str) -> Vec<String> {
    world(me, |w| {
        let all = w.calls.drain(..).filter(|c| c.contains("/calendar/") && !c.starts_with("GET"));
        all.map(|c| { let p: Vec<_> = c.split(' ').collect(); format!("{} {}", p[0], p.get(2).unwrap_or(&"")) }).collect()
    })
}
async fn sync(t: &T) {
    t.later(3 * MINUTE).await;
}
async fn id_of(t: &T, title: &str) -> Id<EventRow> {
    t.get(&format!("SELECT id FROM engage__event WHERE title = '{title}'")).await.parse().unwrap_or_else(|_| panic!("no {title}"))
}
async fn mine(who: &Caller<'_>) -> CalendarRow {
    who.call(Start {}).await.unwrap().calendars.into_iter().find(|c| c.name == "Me").unwrap()
}
const JANUARY: (&str, &str) = ("2026-01-01", "2026-02-01");

#[tokio::test]
async fn both_ways() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    change(&me, "early", there("Early", "2026-01-05 09:00"));
    let a = google(&t, &asha, &me).await;
    assert_eq!((a.calendars, a.contacts, &a.calendars_problem), (true, true, &None));
    let c = mine(&asha).await;
    assert_eq!((c.account_id, c.color.as_str(), c.time_zone.as_str(), c.read_only, c.for_everybody), (Some(a.id), "#112233", "Europe/Berlin", false, false));
    assert_eq!(asha.call(Start {}).await.unwrap().calendar_views[0].reminders.0, [30]);
    assert_eq!(shown(&asha, JANUARY.0, JANUARY.1).await, ["Early 01-05 09:00"]);
    let home = t.k.as_user("asha").in_space("home");
    assert_eq!((shown(&home, JANUARY.0, JANUARY.1).await.len(), home.call(Start {}).await.unwrap().calendars.len()), (0, 0), "it is where its account is");
    assert_eq!(writes(&me), Vec::<String>::new(), "nothing goes back");

    // From here.
    let e = save(&asha, EventRow { description: "d".into(), ..event(c.id, "Ours", "2026-01-06 09:00") }, Which::All).await.unwrap();
    sync(&t).await;
    assert_eq!((at_google(&me), writes(&me)), (vec!["Early 01-05 09:00".into(), "Ours 01-06 09:00".into()], vec!["POST none".to_string()]));
    // Google filled in what it knows better. It comes back, and that is the end of it.
    let now_ = asha.call(GetEvent { id: e.id }).await.unwrap();
    assert!(now_.uid.ends_with("@google.com") && now_.organizer.0.as_ref().unwrap().address == me);
    for _ in 0..3 {
        sync(&t).await;
    }
    assert_eq!((writes(&me), t.count("engage__push").await, t.count("engage__event").await), (vec![], 0, 2));
    save(&asha, EventRow { title: "Ours 2".into(), ..now_.clone() }, Which::All).await.unwrap();
    sync(&t).await;
    assert_eq!((at_google(&me).len(), writes(&me)), (2, vec!["PATCH none".to_string()]));

    // Changed and changed back: there is nothing to tell.
    let ours = asha.call(GetEvent { id: e.id }).await.unwrap();
    for title in ["Other", "Ours 2"] {
        save(&asha, EventRow { title: title.into(), ..ours.clone() }, Which::All).await.unwrap();
    }
    world(&me, |w| w.calls.clear());
    sync(&t).await;
    assert!(!world(&me, |w| w.calls.iter().any(|c| c.contains("/calendar/calendars/") && c.contains("/events/"))), "it was not even asked for");
    assert_eq!(t.count("engage__push").await, 0);

    // From there.
    let early = id_of(&t, "Early").await;
    change(&me, "early", json!({ "summary": "Changed", "description": "there" }));
    sync(&t).await;
    let now_ = asha.call(GetEvent { id: early }).await.unwrap();
    assert_eq!((now_.title.as_str(), now_.description.as_str()), ("Changed", "there"));
    sync(&t).await;
    assert_eq!(writes(&me), Vec::<String>::new());

    // Deleted on either side.
    delete(&asha, e.id, Which::All).await.unwrap();
    sync(&t).await;
    assert_eq!((at_google(&me), writes(&me)), (vec!["Changed 01-05 09:00".into()], vec!["DELETE none".to_string()]));
    change(&me, "early", json!({ "status": "cancelled" }));
    sync(&t).await;
    assert_eq!((t.count("engage__event").await, t.count("engage__remote_event").await, writes(&me)), (0, 0, vec![]));

    // A calendar that can only be read, and one that goes away.
    let reader = json!({ "id": "de#holiday@group", "summary": "Holidays", "accessRole": "reader", "timeZone": "UTC" });
    world(&me, |w| {
        w.calendar.calendars.push(reader.clone());
        w.calendar.others.entry("de#holiday@group".into()).or_default().change("h", there("New Year", "2026-01-01 00:00"));
    });
    sync(&t).await;
    let h = id_of(&t, "New Year").await;
    refused(delete(&asha, h, Which::All).await, "engage.read_only");
    refused(asha.call(ShareCalendar { id: c.id, everybody: true, with: vec![] }).await, "engage.read_only");
    refused(asha.call(DeleteCalendar { id: c.id }).await, "engage.read_only");
    world(&me, |w| { w.calendar.calendars.pop(); });
    sync(&t).await;
    assert_eq!((t.count("engage__event").await, t.count("engage__calendar").await), (0, 1));

    // Nor can an app share one of Google.
    let mut phone = t.k.device::<engage_api::Contract>("asha").await;
    phone.sync().await;
    t.bob().call(Start {}).await.unwrap();
    phone.insert(&CalendarMemberRow { calendar_id: c.id, user_id: user("bob"), color: None, shown: true, reminders: Json(vec![]) }, &[]);
    assert_eq!(phone.sync().await.refused[0].code, "engage.invalid");

    // Switched off and on again. Nothing is deleted at Google.
    save(&asha, event(c.id, "Stays", "2026-01-07 09:00"), Which::All).await.unwrap();
    sync(&t).await;
    let switch = |on| SaveAccount { id: a.id, name: None, color: None, signature: None, notify: None, calendars: Some(on), contacts: None };
    asha.call(switch(false)).await.unwrap();
    t.work().await;
    assert_eq!((t.count("engage__event").await, t.count("engage__calendar").await, at_google(&me)), (0, 0, vec!["Stays 01-07 09:00".to_string()]));
    asha.call(switch(true)).await.unwrap();
    t.work().await;
    assert_eq!(shown(&asha, JANUARY.0, JANUARY.1).await, ["Stays 01-07 09:00"]);
    asha.call(RemoveAccount { id: a.id }).await.unwrap();
    t.work().await;
    assert_eq!((t.count("engage__event").await, t.count("engage__source").await, t.count("engage__remote_event").await, t.count("engage__push").await, at_google(&me).len()), (0, 0, 0, 0, 1));
}

#[tokio::test]
async fn a_series() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    google(&t, &asha, &me).await;
    let c = mine(&asha).await;
    let s = save(&asha, EventRow { repeats: Some("FREQ=DAILY;COUNT=5".into()), ..event(c.id, "Chess", "2026-01-05 09:00") }, Which::All).await.unwrap();
    // One day is changed and one left out before anything was sent.
    let one = EventRow { title: "Moved".into(), starts_at: at("2026-01-06 15:00"), ends_at: at("2026-01-06 16:00"), ..s.clone() };
    save(&asha, one, Which::OnlyThis { starts_at: at("2026-01-06 09:00") }).await.unwrap();
    delete(&asha, s.id, Which::OnlyThis { starts_at: at("2026-01-07 09:00") }).await.unwrap();
    // In one go: first the series, then its day.
    sync(&t).await;
    let all = ["Chess 01-05 09:00", "Moved 01-06 15:00", "Chess 01-08 09:00", "Chess 01-09 09:00"];
    assert_eq!((shown(&asha, JANUARY.0, JANUARY.1).await, at_google(&me)), (all.map(String::from).to_vec(), vec!["Chess 01-05 09:00".into(), "Moved 01-06 15:00".to_string()]));
    let (master, day) = world(&me, |w| {
        let master = w.calendar.events.values().find(|v| v["recurrence"].is_array()).unwrap();
        assert!(master["recurrence"].to_string().contains("20260107T100000"), "{}", master["recurrence"]);
        (master["id"].as_str().unwrap().to_string(), w.calendar.events.values().find(|v| v["summary"] == "Moved").unwrap()["id"].as_str().unwrap().to_string())
    });
    writes(&me);
    sync(&t).await;
    assert_eq!(writes(&me), Vec::<String>::new());

    // Google changes that day, leaves another one out, and brings that one back.
    change(&me, &day, json!({ "summary": "By Google" }));
    let other = format!("{master}_20260108T090000Z");
    let when = json!({ "dateTime": "2026-01-08T09:00:00Z", "timeZone": "Europe/Berlin" });
    change(&me, &other, json!({ "status": "cancelled", "recurringEventId": master, "originalStartTime": when }));
    sync(&t).await;
    assert_eq!(shown(&asha, JANUARY.0, JANUARY.1).await, ["Chess 01-05 09:00", "By Google 01-06 15:00", "Chess 01-09 09:00"]);
    change(&me, &other, json!({ "status": "confirmed", "summary": "Back", "start": when, "end": { "dateTime": "2026-01-08T10:00:00Z" } }));
    sync(&t).await;
    assert_eq!(shown(&asha, "2026-01-08", "2026-01-09").await, ["Back 01-08 09:00"]);
    assert_eq!(writes(&me), Vec::<String>::new());
    // The changed day is left out here; there, the series says so.
    delete(&asha, id_of(&t, "By Google").await, Which::All).await.unwrap();
    sync(&t).await;
    sync(&t).await;
    assert_eq!(shown(&asha, JANUARY.0, JANUARY.1).await, ["Chess 01-05 09:00", "Back 01-08 09:00", "Chess 01-09 09:00"]);
    assert!(!at_google(&me).iter().any(|e| e.contains("By Google")), "{:?}", at_google(&me));

    // The series ends earlier there, so the changed day is gone too.
    change(&me, &master, json!({ "recurrence": ["RRULE:FREQ=DAILY;COUNT=2"] }));
    sync(&t).await;
    assert_eq!(shown(&asha, JANUARY.0, JANUARY.1).await, ["Chess 01-05 09:00", "Chess 01-06 09:00"]);
    delete(&asha, s.id, Which::All).await.unwrap();
    sync(&t).await;
    assert_eq!((t.count("engage__event").await, world(&me, |w| w.calendar.events[&master]["status"].clone())), (0, json!("cancelled")));

    // A changed day comes on an earlier page than its series.
    let day = json!({ "recurringEventId": "zz", "originalStartTime": { "dateTime": "2026-01-13T09:00:00Z" } });
    let mut one = there("Later", "2026-01-13 11:00");
    one.as_object_mut().unwrap().extend(day.as_object().unwrap().clone());
    change(&me, "aa1", one);
    change(&me, "bb1", there("B", "2026-01-20 09:00"));
    change(&me, "cc1", there("C", "2026-01-21 09:00"));
    let mut series = there("Z", "2026-01-12 09:00");
    series["recurrence"] = json!(["RRULE:FREQ=DAILY;COUNT=2"]);
    change(&me, "zz", series);
    sync(&t).await;
    assert_eq!(shown(&asha, JANUARY.0, JANUARY.1).await, ["Z 01-12 09:00", "Later 01-13 11:00", "B 01-20 09:00", "C 01-21 09:00"]);
}

#[tokio::test]
async fn changed_on_both_sides() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    for n in ["a", "b", "c", "d", "e"] {
        change(&me, &format!("{n}1"), there(n, "2026-01-05 09:00"));
    }
    google(&t, &asha, &me).await;
    let row = async |n: &str| asha.call(GetEvent { id: id_of(&t, n).await }).await.unwrap();
    let pause = async || tokio::time::sleep(Duration::from_millis(5)).await;
    let write = async |old: &EventRow, title: &str| save(&asha, EventRow { title: title.into(), ..old.clone() }, Which::All).await.unwrap();
    let (a, b, c, d, e) = (row("a").await, row("b").await, row("c").await, row("d").await, row("e").await);
    // Ours is the later one.
    change(&me, "a1", json!({ "summary": "a there" }));
    pause().await;
    write(&a, "a here").await;
    // Theirs is.
    write(&b, "b here").await;
    pause().await;
    change(&me, "b1", json!({ "summary": "b there" }));
    // Deleted there, changed here; and the other way round.
    change(&me, "c1", json!({ "status": "cancelled" }));
    write(&c, "c here").await;
    delete(&asha, d.id, Which::All).await.unwrap();
    pause().await;
    change(&me, "d1", json!({ "summary": "d there" }));
    // Deleted here last.
    change(&me, "e1", json!({ "summary": "e there" }));
    pause().await;
    delete(&asha, e.id, Which::All).await.unwrap();
    sync(&t).await;
    sync(&t).await;
    let all = ["a here 01-05 09:00", "b there 01-05 09:00", "c here 01-05 09:00", "d there 01-05 09:00"];
    let mut here = shown(&asha, JANUARY.0, JANUARY.1).await;
    here.sort();
    assert_eq!((here, at_google(&me)), (all.map(String::from).to_vec(), all.map(String::from).to_vec()));
    assert_eq!(t.count("engage__push").await, 0);

    // Only Google's own notes changed, e.g. its color: ours is sent, whatever the clocks say.
    let a = row("a here").await;
    write(&a, "a third").await;
    pause().await;
    change(&me, "a1", json!({ "colorId": "5" }));
    sync(&t).await;
    assert_eq!(at_google(&me)[0], "a third 01-05 09:00");

    // Changed there between our reading and our writing.
    world(&me, |w| w.says.push(("PATCH", 412, "conditionNotMet", 1)));
    let b = row("b there").await;
    write(&b, "b fourth").await;
    sync(&t).await;
    assert_eq!(at_google(&me)[1], "b fourth 01-05 09:00");
    // Both changed, but to the same: quiet.
    writes(&me);
    let b = row("b fourth").await;
    write(&b, "b same").await;
    change(&me, "b1", json!({ "summary": "b same" }));
    sync(&t).await;
    assert_eq!((writes(&me), t.count("engage__push").await), (vec![], 0));
}

#[tokio::test]
async fn broken_connections() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    let a = google(&t, &asha, &me).await;
    let c = mine(&asha).await;
    let problem = async || asha.call(Start {}).await.unwrap().accounts[0].calendars_problem.clone();
    // The answer to a new event gets lost: there is one, not two.
    world(&me, |w| w.calendar.loses = "insert");
    save(&asha, event(c.id, "Once", "2026-01-05 09:00"), Which::All).await.unwrap();
    sync(&t).await;
    sync(&t).await;
    assert_eq!((at_google(&me).len(), t.count("engage__event").await, t.count("engage__push").await), (1, 1, 0));
    // Google is away for a while. Mail goes on, nothing is lost, and in the end the user hears of it.
    world(&me, |w| w.says.push(("/calendar/", 0, "", u32::MAX)));
    let e = save(&asha, event(c.id, "Waits", "2026-01-06 09:00"), Which::All).await.unwrap();
    world(&me, |w| w.put(Place::Inbox, THEN, false, mail("m1", "bob@else.example", &me, "Still here", "", "x")));
    sync(&t).await;
    assert_eq!((t.shown(&asha, "inbox").await, problem().await), (vec!["Still here:1*".to_string()], None));
    for _ in 0..6 {
        t.later(61 * MINUTE).await;
    }
    assert!(problem().await.unwrap().contains("cannot be reached"));
    assert_eq!(asha.call(Start {}).await.unwrap().accounts[0].state, "ready");
    let calls = world(&me, |w| w.calls.drain(..).count());
    assert!(calls < 200, "asked {calls} times");
    world(&me, |w| w.says.clear());
    t.later(61 * MINUTE).await;
    t.later(61 * MINUTE).await;
    assert_eq!((problem().await, at_google(&me).len()), (None, 2));

    // Google does not take a change. The event is again what it is there, and the user hears why.
    let e = asha.call(GetEvent { id: e.id }).await.unwrap();
    world(&me, |w| w.says.push(("PATCH", 403, "forbiddenForNonOrganizer", 1)));
    save(&asha, EventRow { title: "Refused".into(), ..e.clone() }, Which::All).await.unwrap();
    let other = asha.call(GetEvent { id: id_of(&t, "Once").await }).await.unwrap();
    save(&asha, EventRow { description: "This one works".into(), ..other }, Which::All).await.unwrap();
    sync(&t).await;
    let why = problem().await.unwrap();
    assert!(why.contains("Refused") && why.contains("forbiddenForNonOrganizer"), "{why}");
    assert_eq!((asha.call(GetEvent { id: e.id }).await.unwrap().title.as_str(), t.count("engage__push").await), ("Waits", 0));
    assert_eq!(problem().await, Some(why));
    save(&asha, EventRow { title: "Taken".into(), ..e.clone() }, Which::All).await.unwrap();
    sync(&t).await;
    sync(&t).await;
    assert_eq!((problem().await, at_google(&me)), (None, vec!["Once 01-05 09:00".into(), "Taken 01-06 09:00".to_string()]));
    // A new one that is refused does not stay as if it was there.
    world(&me, |w| w.says.push(("POST", 400, "badRequest", 1)));
    save(&asha, event(c.id, "Never", "2026-01-07 09:00"), Which::All).await.unwrap();
    sync(&t).await;
    assert!(problem().await.is_some());
    assert_eq!((t.count("engage__push").await, at_google(&me).len()), (0, 2));

    // One that breaks each time does not hold up the others.
    let broken = id_of(&t, "Taken").await;
    let remote = t.get(&format!("SELECT remote_id FROM engage__remote_event WHERE event_id = '{broken}'")).await;
    let path: &'static str = format!("PATCH /calendar/calendars/{}/events/{remote}", me.replace('@', "%40")).leak();
    world(&me, |w| w.says.push((path, 0, "", u32::MAX)));
    let e = asha.call(GetEvent { id: broken }).await.unwrap();
    save(&asha, EventRow { title: "Breaks".into(), ..e }, Which::All).await.unwrap();
    save(&asha, event(c.id, "Fine", "2026-01-08 09:00"), Which::All).await.unwrap();
    sync(&t).await;
    assert!(at_google(&me).iter().any(|e| e.starts_with("Fine")), "{:?}", at_google(&me));
    // It is tried less and less often.
    let tried = async || {
        world(&me, |w| w.calls.clear());
        for _ in 0..10 {
            t.later(3 * MINUTE).await;
        }
        world(&me, |w| w.calls.iter().filter(|c| c.starts_with("/calendar/")).count()) // those that broke
    };
    let (first, then) = (tried().await, tried().await);
    assert!((1..20).contains(&first) && then < first, "{first} times, then {then}");
    // What is new there does not wait for it.
    change(&me, "in", there("Comes in", "2026-01-08 12:00"));
    for _ in 0..3 {
        t.later(3 * MINUTE).await;
    }
    assert!(shown(&asha, "2026-01-08", "2026-01-09").await.contains(&"Comes in 01-08 12:00".to_string()));
    world(&me, |w| w.says.clear());

    // The access ends. The next sign-in goes on where it was.
    world(&me, |w| w.revoked = true);
    t.later(61 * MINUTE).await;
    assert_eq!(asha.call(Start {}).await.unwrap().accounts[0].state, "needs_sign_in");
    change(&me, "new1", there("Meanwhile", "2026-01-09 09:00"));
    world(&me, |w| w.revoked = false);
    connect(&t, &asha, &me, Some(a.id), true, true, &format!("{MAIL} {CALENDARS} {CONTACTS}")).await;
    t.later(61 * MINUTE).await;
    assert!(shown(&asha, "2026-01-09", "2026-01-10").await == ["Meanwhile 01-09 09:00"] && at_google(&me).iter().any(|e| e.starts_with("Breaks")));
}

/// Stopped at any point, there is never an event twice, and nothing is lost.
#[tokio::test]
async fn an_interruption() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    google(&t, &asha, &me).await;
    let c = mine(&asha).await;
    let mut n = 0;
    for steps in (2..70).step_by(4) {
        n += 1;
        let title = |w: &str| format!("{w}{n}");
        save(&asha, event(c.id, &title("here"), "2026-01-05 09:00"), Which::All).await.unwrap();
        change(&me, &title("there"), there(&title("there"), "2026-01-06 09:00"));
        if n > 1 {
            let old = asha.call(GetEvent { id: id_of(&t, &format!("here{}", n - 1)).await }).await.unwrap();
            save(&asha, EventRow { title: format!("done{}", n - 1), ..old }, Which::All).await.unwrap();
        }
        t.pass(3 * MINUTE).await;
        t.crash_after(steps).await;
        t.later(3 * MINUTE).await;
        t.later(3 * MINUTE).await;
        let mut here = shown(&asha, JANUARY.0, JANUARY.1).await;
        here.sort();
        assert_eq!((here.len(), here), (2 * n, at_google(&me)), "after {steps} steps");
        assert_eq!(t.count("engage__push").await, 0, "after {steps} steps");
    }
    // The cursor is forgotten, while something was deleted there.
    change(&me, "there1", json!({ "status": "cancelled" }));
    world(&me, |w| { w.calendar.events.remove("there1"); w.calendar.changed.retain(|i| i != "there1"); w.calendar.forgotten = usize::MAX; });
    writes(&me);
    sync(&t).await;
    assert_eq!((shown(&asha, JANUARY.0, JANUARY.1).await.len(), writes(&me).len()), (2 * n - 1, 0));
}

/// An account that is only for mail goes on, and can be allowed more.
#[tokio::test]
async fn permission() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    set_up(&t).await;
    one_calendar(&me);
    change(&me, "a1", there("A", "2026-01-05 09:00"));
    world(&me, |w| w.put(Place::Inbox, THEN, false, mail("m1", "bob@else.example", &me, "One", "", "x")));
    let account = async || asha.call(Start {}).await.unwrap().accounts.remove(0);
    // Without the box, a new account is one for mail.
    let a = connect(&t, &asha, &me, None, true, false, MAIL).await;
    assert_eq!((a.calendars, a.contacts, a.calendars_problem.as_deref(), t.shown(&asha, "inbox").await.len()), (false, false, None, 1));
    sync(&t).await;
    assert!(!world(&me, |w| w.calls.iter().any(|c| c.contains("/calendar") || c.contains("/people"))));
    let switch = |calendars, contacts| SaveAccount { id: a.id, name: None, color: None, signature: None, notify: None, calendars, contacts };
    refused(asha.call(switch(Some(true), None)).await, "engage.needs_permission");
    refused(asha.call(switch(None, Some(true))).await, "engage.needs_permission");
    let mut phone = t.k.device::<engage_api::Contract>("asha").await;
    phone.sync().await;
    phone.run("UPDATE engage__account SET calendars = 1");
    assert_eq!(phone.sync().await.refused[0].code, "engage.needs_permission");
    refused(t.bob().call(BeginAccount { account: Some(a.id), calendars: Some(true), ..begin() }).await, "engage.not_found");
    // Then with it.
    let a = connect(&t, &asha, &me, Some(a.id), true, false, &format!("{MAIL} {CALENDARS}")).await;
    assert_eq!((a.calendars, a.contacts, shown(&asha, JANUARY.0, JANUARY.1).await.len()), (true, false, 1));
    // Signing in again without saying more asks for what it has.
    let b = asha.call(BeginAccount { account: Some(a.id), ..begin() }).await.unwrap();
    assert!(b.url.contains("calendar.events") && !b.url.contains("auth%2Fcontacts"));
    // The box is left out the next time: what is here stays, and the user hears why nothing new comes.
    let a = connect(&t, &asha, &me, Some(a.id), true, false, MAIL).await;
    assert_eq!((a.calendars, a.calendars_problem.as_deref(), shown(&asha, JANUARY.0, JANUARY.1).await.len()), (true, Some("needs_permission"), 1));
    world(&me, |w| w.put(Place::Inbox, THEN + 1, false, mail("m2", "bob@else.example", &me, "Two", "", "x")));
    sync(&t).await;
    assert_eq!((account().await.state.as_str(), t.shown(&asha, "inbox").await.len()), ("ready", 2));
    connect(&t, &asha, &me, Some(a.id), true, false, &format!("{MAIL} {CALENDARS}")).await;
    assert_eq!(account().await.calendars_problem, None);

    // Google itself says no, e.g. as the user has taken it back there. Only calendars stop.
    world(&me, |w| w.says.push(("/calendar/", 403, "insufficientPermissions", 1)));
    sync(&t).await;
    assert_eq!((account().await.calendars_problem.as_deref(), account().await.state.as_str()), (Some("needs_permission"), "ready"));
    world(&me, |w| w.calls.clear());
    sync(&t).await;
    assert!(!world(&me, |w| w.calls.iter().any(|c| c.contains("/calendar"))), "it is not asked again");
    // IMAP has none.
    let other = t.account(&asha, &address("imap")).await;
    refused(asha.call(SaveAccount { id: other.id, ..switch(Some(true), None) }).await, "engage.invalid");
}

#[tokio::test]
async fn guests_at_google() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    google(&t, &asha, &me).await;
    let c = mine(&asha).await;
    let tell = |event: EventRow| SaveEvent { event, which: Which::All, tell_guests: true };
    let e = asha.call(tell(EventRow { guests: Json(vec![guest("bob@else.example")]), ..event(c.id, "Chess", "2030-01-05 09:00") })).await.unwrap();
    sync(&t).await;
    // Google sends the mails, not we.
    assert_eq!((writes(&me), t.count("engage__draft").await), (vec!["POST all".to_string()], 0));
    asha.call(DeleteEvent { id: e.id, which: Which::All, tell_guests: true }).await.unwrap();
    sync(&t).await;
    assert_eq!(writes(&me), ["DELETE all"]);

    // An invitation: the event comes from Google, and the mail leads to it, whichever is first.
    let ics = |uid: &str, title: &str| format!("BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:{uid}\r\nSUMMARY:{title}\r\nDTSTART:20300107T090000Z\r\nDTEND:20300107T100000Z\r\nORGANIZER:mailto:boss@else.example\r\nATTENDEE:mailto:{me}\r\nEND:VEVENT\r\nEND:VCALENDAR");
    let invite = |id: &str, uid: &str, title: &str| mail(id, "boss@else.example", &me, title, "MIME-Version: 1.0\r\nContent-Type: text/calendar; method=REQUEST\r\n", &ics(uid, title));
    let invited = |title: &str, uid: &str| {
        let mut v = there(title, "2030-01-07 09:00");
        v["iCalUID"] = uid.into();
        v["organizer"] = json!({ "email": "boss@else.example" });
        v["attendees"] = json!([{ "email": me, "self": true, "responseStatus": "needsAction" }]);
        v
    };
    t.mail(&me, 1, invite("i1", "p1@else", "Mail first")).await;
    assert_eq!(t.count("engage__event WHERE title = 'Mail first'").await, 0);
    change(&me, "p1", invited("Mail first", "p1@else"));
    change(&me, "p2", invited("Google first", "p2@else"));
    sync(&t).await;
    t.mail(&me, 2, invite("i2", "p2@else", "Google first")).await;
    for title in ["Mail first", "Google first"] {
        let id = t.thread(&asha, title).await.messages[0].invite.0.clone().unwrap().event_id;
        assert_eq!(id, Some(id_of(&t, title).await), "{title}");
        asha.call(AnswerInvite { id: id.unwrap(), answer: Answer::Yes, note: None }).await.unwrap();
    }
    writes(&me);
    sync(&t).await;
    assert_eq!((writes(&me), t.count("engage__draft").await), (vec!["PATCH all".to_string(); 2], 0));
    assert_eq!(world(&me, |w| w.calendar.events["p1"]["attendees"][0]["responseStatus"].clone()), json!("accepted"));

    // Moved between a calendar here and one at Google.
    let own = calendar::calendar(&asha, "Own", "asha").await;
    let e = save(&asha, event(c.id, "Wanders", "2026-01-05 09:00"), Which::All).await.unwrap();
    sync(&t).await;
    let there_ = |me: &str| at_google(me).iter().any(|e| e.starts_with("Wanders"));
    assert!(there_(&me));
    let e = asha.call(GetEvent { id: e.id }).await.unwrap();
    save(&asha, EventRow { calendar_id: own.id, ..e.clone() }, Which::All).await.unwrap();
    sync(&t).await;
    assert!(!there_(&me) && t.count("engage__event WHERE title = 'Wanders'").await == 1);
    save(&asha, EventRow { calendar_id: c.id, ..e }, Which::All).await.unwrap();
    sync(&t).await;
    sync(&t).await;
    assert!(there_(&me) && t.count("engage__event WHERE title = 'Wanders'").await == 1);
}

/// While Google takes its time to answer, the user goes on.
#[tokio::test]
async fn changed_while_it_is_sent() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("cal"));
    google(&t, &asha, &me).await;
    let c = mine(&asha).await;
    // The job, and in the middle of it something else.
    let meanwhile = async |what: &'static str, then: &mut (dyn std::future::Future<Output = ()> + Unpin)| {
        world(&me, |w| (w.slow_answer, _) = (Some(what), w.calls.clear()));
        let wait = async {
            while !world(&me, |w| w.calls.iter().any(|c| c.starts_with(what))) {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            then.await;
        };
        tokio::join!(t.k.run_jobs(), wait);
        world(&me, |w| w.slow_answer = None);
    };
    let e = save(&asha, event(c.id, "One", "2026-01-05 09:00"), Which::All).await.unwrap();
    meanwhile("POST", &mut Box::pin(async { drop(save(&asha, EventRow { title: "Two".into(), ..e.clone() }, Which::All).await.unwrap()) })).await;
    sync(&t).await;
    assert_eq!((at_google(&me), shown(&asha, JANUARY.0, JANUARY.1).await), (vec!["Two 01-05 09:00".into()], vec!["Two 01-05 09:00".to_string()]));
    let e = asha.call(GetEvent { id: e.id }).await.unwrap();
    save(&asha, EventRow { title: "Three".into(), ..e.clone() }, Which::All).await.unwrap();
    meanwhile("PATCH", &mut Box::pin(async { drop(save(&asha, EventRow { title: "Four".into(), ..e.clone() }, Which::All).await.unwrap()) })).await;
    sync(&t).await;
    assert_eq!((at_google(&me), shown(&asha, JANUARY.0, JANUARY.1).await), (vec!["Four 01-05 09:00".into()], vec!["Four 01-05 09:00".to_string()]));
    // Deleted here, before anybody knew what it is called there.
    let e = save(&asha, event(c.id, "Short", "2026-01-06 09:00"), Which::All).await.unwrap();
    meanwhile("POST", &mut Box::pin(async { delete(&asha, e.id, Which::All).await.unwrap() })).await;
    sync(&t).await;
    assert_eq!((at_google(&me), t.count("engage__push").await, t.count("engage__remote_event").await), (vec!["Four 01-05 09:00".to_string()], 0, 1));
}

/// The same event in the calendars of two accounts: a mail leads to that of its own account.
#[tokio::test]
async fn an_invitation_to_both_accounts() {
    let t = T::start().await;
    let (asha, all) = (t.asha(), [address("cal"), address("cal")]);
    set_up(&t).await;
    for me in &all {
        let mut e = there("Party", "2030-01-07 19:00");
        e["iCalUID"] = "party@else".into();
        change(me, "party", e);
        and_another(&t, &asha, me).await;
    }
    for me in &all {
        let ics = crate::invites::vevent("party@else", 1, "Party", "20300107T190000Z", "boss@else.example", me, "");
        t.mail(me, 1, crate::invites::invitation(&format!("i-{me}"), "boss@else.example", me, "REQUEST", &ics)).await;
    }
    let of = "SELECT s.remote_id FROM engage__message m JOIN engage__account a ON a.id = m.account_id JOIN engage__event e ON e.id = json_extract(m.invite, '$.event_id') JOIN engage__source s ON s.id = e.calendar_id WHERE a.address =";
    for me in &all {
        assert_eq!(t.get(&format!("{of} '{me}'")).await, *me);
    }
    assert_eq!(t.count("engage__event").await, 2);
}
