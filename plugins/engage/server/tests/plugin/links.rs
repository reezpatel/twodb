//! Calendars that are followed by their link.
use crate::{calendar::{delete, event, save, shown}, made_up::internet, *};

fn file(events: &[(&str, &str, &str, &str)]) -> String {
    let all = events.iter().map(|(uid, title, start, more)| format!("BEGIN:VEVENT\r\nUID:{uid}\r\nDTSTAMP:20260101T000000Z\r\nSUMMARY:{title}\r\nDTSTART:{start}\r\nDURATION:PT1H\r\n{more}END:VEVENT\r\n"));
    format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Team\r\nX-WR-TIMEZONE:Asia/Tokyo\r\n{}END:VCALENDAR\r\n", all.collect::<String>())
}

#[tokio::test]
async fn a_link() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("ics"));
    let url = format!("{}/ics/{me}", internet());
    let add = |url: &str| AddCalendarLink { url: url.into(), name: None, color: "#112233".into() };
    refused(asha.call(add("example")).await, "engage.invalid");
    refused(asha.call(add(&format!("{}/page", internet()))).await, "engage.not_a_calendar");
    refused(asha.call(add("http://10.0.0.1/x.ics")).await, "engage.not_a_calendar");
    world(&me, |w| w.ics = "nothing".into());
    refused(asha.call(add(&url)).await, "engage.not_a_calendar");
    world(&me, |w| w.ics_says = Some(500));
    refused(asha.call(add(&url)).await, "engage.cannot_connect");
    assert_eq!(t.count("engage__calendar").await, 0);

    let series = "RRULE:FREQ=DAILY;COUNT=3\r\n";
    let changed = "RECURRENCE-ID:20260106T090000Z\r\n";
    world(&me, |w| (w.ics_says, w.ics) = (None, file(&[("a", "Alpha", "20260105T080000Z", ""), ("s", "Series", "20260105T090000Z", series), ("s", "Changed", "20260106T100000Z", changed)])));
    let c = asha.call(add(&url)).await.unwrap();
    assert_eq!((c.name.as_str(), c.time_zone.as_str(), c.read_only, c.from_link, c.problem.as_deref(), c.checked_at.is_some()), ("Team", "Asia/Tokyo", true, true, None, true));
    let all = ["Alpha 01-05 08:00", "Series 01-05 09:00", "Changed 01-06 10:00", "Series 01-07 09:00"];
    let january = ("2026-01-01", "2026-02-01");
    assert_eq!(shown(&asha, january.0, january.1).await, all);
    assert_eq!(shown(&t.bob(), january.0, january.1).await.len(), 0);
    assert!(!log().contains(&format!("/ics/{me}")), "the link is a secret");
    assert_eq!(t.count(&format!("_kernel_kv WHERE instr(value, CAST('/ics/{me}' AS BLOB)) > 0")).await, 0);

    // Nobody changes it here.
    let id: Id<EventRow> = t.get("SELECT id FROM engage__event WHERE title = 'Alpha'").await.parse().unwrap();
    refused(delete(&asha, id, Which::All).await, "engage.read_only");
    refused(save(&asha, EventRow { title: "X".into(), ..asha.call(GetEvent { id }).await.unwrap() }, Which::All).await, "engage.read_only");
    refused(save(&asha, event(c.id, "New", "2026-01-05 09:00"), Which::All).await, "engage.read_only");
    let mut phone = t.k.device::<engage_api::Contract>("asha").await;
    phone.sync().await;
    phone.run("UPDATE engage__event SET title = 'X'");
    assert_eq!(phone.sync().await.refused[0].code, "engage.read_only");

    // Not before an hour; then only what is different.
    let asked = || world(&me, |w| w.calls.len());
    let before = asked();
    for _ in 0..3 {
        t.later(10 * MINUTE).await;
    }
    assert_eq!(asked(), before);
    world(&me, |w| w.ics = file(&[("b", "Beta", "20260105T080000Z", ""), ("s", "Series", "20260105T090000Z", series)]));
    t.later(31 * MINUTE).await;
    assert_eq!(shown(&asha, january.0, january.1).await, ["Beta 01-05 08:00", "Series 01-05 09:00", "Series 01-06 09:00", "Series 01-07 09:00"]);
    assert_eq!(asked(), before + 1);
    // What is there stays if the link breaks, and the user sees why.
    for (says, word) in [(Some(404), "no calendar"), (Some(500), "problem"), (Some(0), "reached"), (None, "web page")] {
        world(&me, |w| (w.ics_says, w.ics) = (says, "<html>".into()));
        t.later(61 * MINUTE).await;
        let problem = t.get("SELECT problem FROM engage__calendar").await;
        assert!(problem.contains(word) && !problem.contains("http"), "{problem}");
    }
    assert_eq!(shown(&asha, january.0, january.1).await.len(), 4);
    world(&me, |w| (w.ics_says, w.ics) = (None, file(&[("b", "Gamma", "20260105T080000Z", "")])));
    t.later(61 * MINUTE).await;
    assert_eq!((shown(&asha, january.0, january.1).await, t.get("SELECT problem FROM engage__calendar").await), (vec!["Gamma 01-05 08:00".to_string()], "null".into()));

    asha.call(DeleteCalendar { id: c.id }).await.unwrap();
    t.work().await;
    let before = asked();
    t.later(61 * MINUTE).await;
    assert_eq!((asked(), t.count("engage__event").await, t.count("engage__remote_event").await, t.count("engage__source").await), (before, 0, 0, 0));
    assert_eq!(t.count("_kernel_kv WHERE key LIKE 'link/%'").await, 0);
}

/// Everything is made up for after an interruption at any point.
#[tokio::test]
async fn an_interruption() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("ics"));
    let days = |n: usize, word: &str| (0..n).map(|i| format!("BEGIN:VEVENT\r\nUID:{i}\r\nSUMMARY:{word}\r\nDTSTART:20260105T080000Z\r\nEND:VEVENT\r\n")).collect::<String>();
    let set = |n: usize, word: &str| world(&me, |w| w.ics = format!("BEGIN:VCALENDAR\r\n{}END:VCALENDAR\r\n", days(n, word)));
    set(700, "first");
    asha.call(AddCalendarLink { url: format!("{}/ics/{me}", internet()), name: Some("Mine".into()), color: "#112233".into() }).await.unwrap();
    assert_eq!(t.count("engage__event WHERE title = 'first'").await, 700);
    for steps in [3, 6, 9, 12, 20, 40] {
        let word = format!("w{steps}");
        set(600 + steps, &word);
        t.pass(61 * MINUTE).await;
        t.crash_after(steps).await;
        t.work().await;
        t.later(61 * MINUTE).await;
        assert_eq!((t.count(&format!("engage__event WHERE title = '{word}'")).await, t.count("engage__event").await), (600 + steps as i64, 600 + steps as i64), "after {steps} steps");
    }
}
