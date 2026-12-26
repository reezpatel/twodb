use crate::*;
use tacktick_api as tt;

pub async fn board(t: &T, who: &str, space: &str, prefix: &str) -> Id<tt::BoardRow> {
    t.k.as_user(who).in_space(space).call(tt::CreateBoard { name: prefix.into(), prefix: prefix.into(), mode: "task".into() }).await.unwrap().board.id
}
pub async fn ticket(t: &T, who: &str, board: Id<tt::BoardRow>, title: &str) -> tt::TicketInfo {
    t.who(who).call(tt::CreateTicket { id: None, board: board.to_string(), title: title.into(), values: Default::default(), items: vec![] }).await.unwrap()
}
fn on(event: &str, when: Option<&str>) -> Trigger {
    trigger("start", On::Event { event: event.into(), when: when.map(Into::into) })
}

#[tokio::test]
async fn a_ticket_starts_it() {
    let t = T::new().await;
    let (work, home) = (board(&t, "ben", "Work", "WW").await, board(&t, "ben", "Home", "HH").await);
    let g = Graph { triggers: vec![on("tacktick.ticket_created", Some("'urgent' in trigger.ticket.title"))], ..chain(vec![action("say", "tacktick.ticket.comment", json!({ "ticket": "{{ trigger.name }}", "text": "Seen: {{ trigger.ticket.title }}" }))]) };
    let id = t.published(g).await;
    ticket(&t, "ben", work, "nothing").await;
    ticket(&t, "ben", home, "urgent, but elsewhere").await;
    let seen = ticket(&t, "ben", work, "urgent: roof").await;
    t.jobs().await;
    let runs = t.runs(id).await;
    assert_eq!((runs.len(), &*runs[0].by, runs[0].state), (1, "event", RunState::Done), "{runs:?}");
    let all = t.asha().call(tt::GetTicket { ticket: seen.ticket.id.to_string() }).await.unwrap().comments;
    // With the access of Asha, though Ben caused it.
    assert_eq!((all.len(), all[0].author_id, &*all[0].text), (1, user("asha"), "Seen: urgent: roof"));
}

#[tokio::test]
async fn it_never_starts_itself() {
    let t = T::new().await;
    let b = board(&t, "asha", "Work", "WW").await;
    let change = |name: &str| action(name, "tacktick.ticket.change", json!({ "ticket": "{{ trigger.name }}", "title": format!("{{{{ trigger.ticket.title }}}}{name}") }));
    let g = |name: &str| Graph { triggers: vec![on("tacktick.ticket_changed", None)], ..chain(vec![change(name)]) };
    let (one, two) = (t.published(g("a")).await, t.published(g("b")).await);
    let made = ticket(&t, "ben", b, "x").await;
    t.jobs().await;
    assert_eq!((t.runs(one).await.len(), t.runs(two).await.len()), (0, 0));
    t.who("ben").call(tt::ChangeTickets { tickets: vec![made.ticket.id.to_string()], title: Some("y".into()), values: Default::default(), archived: None }).await.unwrap();
    t.jobs().await;
    // Each begins once for Ben and once for the other one, then it is over.
    assert_eq!((t.runs(one).await.len(), t.runs(two).await.len()), (2, 2));
}

#[tokio::test]
async fn one_run_starts_another() {
    let t = T::new().await;
    let bad = t.published(chain(vec![does("bad", Does::Fail { text: "broken".into() })])).await;
    let g = Graph { triggers: vec![on("kinetic.run_ended", Some("trigger.run.state == 'failed'"))], ..chain(vec![set("a", json!("{{ trigger.workflow }}: {{ trigger.run.about }}"))]) };
    let watch = t.published(g).await;
    t.start(bad, Value::Null).await;
    t.try_draft(bad, Value::Null).await;
    t.jobs().await;
    let runs = t.runs(watch).await;
    assert_eq!(runs.len(), 1, "{runs:?}");
    assert_eq!(t.run(runs[0].id).await.output("a").await, json!("Test: broken"));
}

#[tokio::test]
async fn waiting_for_an_event() {
    let t = T::new().await;
    let b = board(&t, "asha", "Work", "WW").await;
    let wait = does("closed", Does::Wait { until: Until::Event { event: "tacktick.ticket_closed".into(), when: Some("event.ticket.id == steps.made.ticket.id".into()), seconds: 3600 } });
    let mut g = chain(vec![action("made", "tacktick.ticket.create", json!({ "board": b, "title": "Please" })), wait, set("end", json!("{{ steps.closed.ticket.title }}")), set("late", json!("late"))]);
    g.lines.pop();
    g.lines.push(line("_closed", Some("late"), "_late"));
    let id = t.published(g).await;
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    let close = async |name: String| t.who("ben").call(tt::ChangeTickets { tickets: vec![name], title: None, values: tt::Values { status: Some("Done".into()), ..Default::default() }, archived: None }).await.unwrap();
    let other = ticket(&t, "ben", b, "Another").await;
    close(other.ticket.id.to_string()).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert_eq!(r.state(), RunState::Waiting);
    let made = r.output("made").await["ticket"]["id"].as_str().unwrap().to_string();
    close(made).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.output("end").await), (RunState::Done, json!("Please")));
    // Nobody closes it.
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    t.pass(3601).await;
    assert_eq!(t.run(run).await.output("late").await, json!("late"));
}

fn every_hour(late: Late) -> Graph {
    Graph { triggers: vec![trigger("start", On::Schedule { cron: "0 * * * *".into(), zone: "Asia/Kolkata".into(), late })], ..chain(vec![set("a", json!("{{ trigger.at }}"))]) }
}
#[tokio::test]
async fn schedules() {
    let t = T::new().await;
    let (once, skip) = (t.published(every_hour(Late::RunOnce)).await, t.published(every_hour(Late::Skip)).await);
    let next = t.asha().call(GetWorkflow { id: once }).await.unwrap().info.next_at.unwrap();
    // Half an hour past in UTC is a full hour in India.
    assert_eq!(next / 60_000 % 60, 30);
    let now = t.k.kernel().now();
    t.pass(((next - now) / 1000 + 1) as u64).await;
    assert_eq!((t.runs(once).await.len(), t.runs(skip).await.len()), (1, 1));
    // Off for a day: once afterwards, or not at all.
    t.pass(24 * 3600 + 1200).await;
    assert_eq!((t.runs(once).await.len(), t.runs(skip).await.len()), (2, 1));
    // Switched off, nothing happens; published again, it goes on.
    t.asha().call(SetActive { id: once, active: false }).await.unwrap();
    assert_eq!(t.asha().call(GetWorkflow { id: once }).await.unwrap().info.next_at, None);
    t.pass(7200).await;
    assert_eq!(t.runs(once).await.len(), 2);
    t.asha().call(SetActive { id: once, active: true }).await.unwrap();
    t.pass(3601).await;
    assert_eq!(t.runs(once).await.len(), 3);
    let five = t.asha().call(NextTimes { cron: "0 9 * * MON".into(), zone: "Europe/Berlin".into() }).await.unwrap();
    assert!(five.len() == 5 && five.windows(2).all(|w| w[1] > w[0]));
    refused(t.asha().call(NextTimes { cron: "0 9 31 2 *".into(), zone: "UTC".into() }).await, "kinetic.wrong");
}

mod hooks {
    use super::*;
    use hmac::{Hmac, Mac};
    use twodb_sdk::{HttpRequest, http_types::{HeaderMap, Method}};

    async fn call(t: &T, address: &str, headers: &[(&'static str, String)], body: &str) -> (u16, Value) {
        call_of(t, address, headers, body.as_bytes().to_vec()).await
    }
    async fn call_of(t: &T, address: &str, headers: &[(&'static str, String)], body: Vec<u8>) -> (u16, Value) {
        use futures_util::StreamExt;
        let rest = address.strip_prefix(&format!("/api/hooks/kinetic/{}", t.k.workspace().id())).unwrap().to_string();
        let headers: HeaderMap = headers.iter().map(|(k, v)| (k.parse().unwrap(), v.parse().unwrap())).collect();
        let request = HttpRequest { method: Method::POST, path: rest, query: "a=1&b=x%20y".into(), headers, browser_credential: None, body: Box::pin(futures_util::stream::once(async { Ok(body.into()) })) };
        let mut r = t.k.kernel().webhook_from_outside("kinetic", t.k.workspace().id(), request).await.unwrap();
        let mut all = vec![];
        while let Some(p) = r.body.next().await {
            all.extend_from_slice(&p.unwrap());
        }
        (r.status.as_u16(), serde_json::from_slice(&all).unwrap())
    }
    fn hook(signed: Option<Signed>, once_by: Option<&str>) -> Graph {
        Graph { triggers: vec![trigger("start", On::Webhook { signed, once_by: once_by.map(Into::into) })], ..chain(vec![set("a", json!("{{ trigger }}"))]) }
    }
    async fn address(t: &T, id: Id<Workflow>) -> String {
        t.asha().call(GetWorkflow { id }).await.unwrap().webhooks["start"].clone()
    }

    #[tokio::test]
    async fn a_request_starts_it() {
        let t = T::new().await;
        let id = t.create(hook(None, None)).await;
        let url = address(&t, id).await;
        // Not published yet.
        assert_eq!(call(&t, &url, &[], "{}").await.0, 404);
        t.publish("asha", id).await;
        assert_eq!(address(&t, id).await, url);
        let (status, v) = call(&t, &url, &[("x-kind", "push".into())], r#"{"n":5}"#).await;
        assert_eq!(status, 202);
        t.jobs().await;
        let r = t.run(v["run"].as_str().unwrap().parse().unwrap()).await;
        let got = r.output("a").await;
        assert_eq!((got["body"].clone(), got["query"].clone(), got["headers"]["x-kind"].clone()), (json!({ "n": 5 }), json!({ "a": "1", "b": "x y" }), json!("push")));
        // Forms, and what is no text.
        let (_, v) = call(&t, &url, &[("content-type", "application/x-www-form-urlencoded".into())], "x=1&y=a+b").await;
        t.jobs().await;
        assert_eq!(t.run(v["run"].as_str().unwrap().parse().unwrap()).await.output("a").await["body"], json!({ "x": "1", "y": "a b" }));
        assert_eq!(call_of(&t, &url, &[], vec![0xff, 0xfe]).await.0, 202);
        assert_eq!(call_of(&t, &url, &[], vec![b'x'; (1 << 20) + 1]).await.0, 413);
        // Another address: the old one is dead.
        let new = t.asha().call(NewWebhook { workflow: id, trigger: "start".into() }).await.unwrap();
        assert_ne!(new, url);
        assert_eq!((call(&t, &url, &[], "{}").await.0, call(&t, &new, &[], "{}").await.0), (404, 202));
        t.asha().call(SetActive { id, active: false }).await.unwrap();
        assert_eq!(call(&t, &new, &[], "{}").await.0, 404);
    }

    #[tokio::test]
    async fn signed_and_once() {
        let t = T::new().await;
        let c = Id::new();
        t.asha().call(SaveCredential { id: c, name: "GitHub".into(), how: How::Plain, hosts: vec![], secret: Some("geheim".into()) }).await.unwrap();
        let id = t.published(hook(Some(Signed { header: "X-Hub-Signature-256".into(), prefix: "sha256=".into(), credential: c }), Some("X-Delivery"))).await;
        let url = address(&t, id).await;
        let sign = |body: &str, key: &str| {
            let mut m = Hmac::<sha2::Sha256>::new_from_slice(key.as_bytes()).unwrap();
            m.update(body.as_bytes());
            format!("sha256={}", m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect::<String>())
        };
        let go = async |signature: String, n: &str| call(&t, &url, &[("x-hub-signature-256", signature), ("x-delivery", n.into())], "{}").await;
        assert_eq!(call(&t, &url, &[], "{}").await.0, 404);
        assert_eq!(go(sign("{}", "wrong"), "1").await.0, 404);
        assert_eq!(go("sha256=zz".into(), "1").await.0, 404);
        let one = go(sign("{}", "geheim"), "1").await;
        let two = go(sign("{}", "geheim"), "1").await;
        assert_eq!((one.0, &one.1), (202, &two.1));
        t.jobs().await;
        assert_eq!(t.runs(id).await.len(), 1);
        go(sign("{}", "geheim"), "2").await;
        t.jobs().await;
        assert_eq!(t.runs(id).await.len(), 2);
    }

    #[tokio::test]
    async fn too_many() {
        let t = T::new().await;
        let id = t.published(hook(None, None)).await;
        let url = address(&t, id).await;
        let mut all = vec![];
        for _ in 0..62 {
            all.push(call(&t, &url, &[], "{}").await.0);
        }
        assert_eq!((all[59], all[60], all[61]), (202, 429, 429));
    }
}
