//! The chat with Nora.
use crate::{model::{asked, last_message}, *};

#[tokio::test]
async fn a_conversation() {
    let t = T::new().await;
    let id = t.say_as("asha", "say Hello *Asha*").await;
    let all = t.messages().await;
    assert_eq!((all.len(), all[0].id, all[0].state, all[0].nora), (1, id, MessageState::Waiting, false));
    // Sent again after a lost connection.
    t.asha().call(Prompt { id, text: "say Hello *Asha*".into(), images: vec![], quote: None }).await.unwrap();
    t.jobs().await;
    let all = t.messages().await;
    assert_eq!(all.iter().map(|m| (m.number, m.nora, &*m.text, m.state)).collect::<Vec<_>>(), [(1, false, "say Hello *Asha*", MessageState::Taken), (2, true, "Hello *Asha*", MessageState::Taken)]);
    assert!(all[1].steps && !all[0].steps);
    // The model knows the time and who it is, and the chat does not show that.
    let q = asked("say Hello *Asha*");
    let last = last_message(&q[0]).to_string();
    assert!(last.contains("Asia/Kolkata") && last.contains(&format!("<@{}>", user("asha"))), "{last}");
    let system = q[0]["messages"][0]["content"].as_str().unwrap();
    for part in ["You are Nora", "- tacktick: ", "Spaces that you work in: Work.", "- Button: "] {
        assert!(system.contains(part), "{part}: {system}");
    }
    assert!(!system.contains("- membrain:") && !system.contains("- dispatch:"));

    let o = t.asha().call(Start { zone: "UTC".into() }).await.unwrap();
    assert_eq!((o.nora, o.nora_unread, o.has_model), (Status::Done, 1, true));
    t.asha().call(Seen { number: 99 }).await.unwrap();
    assert_eq!(t.asha().call(Start { zone: "UTC".into() }).await.unwrap().nora_unread, 0);
    // The zone of the first visit stays.
    assert_eq!(t.asha().call(GetSettings {}).await.unwrap().preference.zone, "Asia/Kolkata");
}

#[tokio::test]
async fn only_messages_no_steps() {
    let t = T::new().await;
    let all = t.say(&format!("both search_tools {}\n{}\nsay (done)", json!({ "query": "tickets" }), call("send_message", json!({ "text": "Found it.", "buttons": [{ "text": "More", "reply": "say more" }, { "text": "Site", "address": "https://twodb.io" }] })))).await;
    // Neither "Let me look." nor "(done)".
    assert_eq!(all.iter().map(|m| &*m.text).collect::<Vec<_>>(), ["Found it."]);
    let m = &all[0];

    let steps = t.hear("asha", OpenSteps { message: Some(m.id) }).await.unwrap();
    let text = serde_json::to_string(&steps).unwrap();
    for part in ["Let me look.", "Search tools", "tacktick.ticket.create", "Send message", "(done)"] {
        assert!(text.contains(part), "{part}: {text}");
    }
    assert!(matches!(steps.last(), Some(OpenPiece::Ready)));
    let turn = t.asha().call(GetTurn { message: Some(m.id) }).await.unwrap();
    assert_eq!((turn.rounds, turn.calls, turn.input, turn.output, &*turn.model, turn.ended.is_some()), (3, 2, 3000, 300, "fake/big", true));

    // Another turn is not in it.
    t.say("say Something else").await;
    let again = t.hear("asha", OpenSteps { message: Some(m.id) }).await.unwrap();
    assert_eq!(steps, again);
    assert!(!serde_json::to_string(&again).unwrap().contains("Something else"));

    // A button speaks for the user, once.
    for _ in 0..2 {
        t.asha().call(Press { id: Id::new(), message: m.id, button: 0 }).await.unwrap();
    }
    t.jobs().await;
    let all = t.messages().await;
    assert_eq!(all.iter().rev().take(2).map(|m| &*m.text).collect::<Vec<_>>(), ["more", "say more"]);
    assert_eq!(all[all.len() - 2].quote.as_ref().unwrap().text, "Found it.");
    assert_eq!(all.iter().find(|x| x.id == m.id).unwrap().buttons.iter().map(|b| b.state).collect::<Vec<_>>(), [PressState::Done, PressState::Ready]);
}

#[tokio::test]
async fn questions() {
    let t = T::new().await;
    let all = t.say("ask Which day?\nsay Then I know").await;
    let q = &all[0];
    assert_eq!((all.len(), &*q.text, q.question.as_ref().unwrap().text.as_str(), q.answers.is_none()), (1, "One thing.", "Which day?", true));
    assert_eq!(t.asha().call(Start { zone: "UTC".into() }).await.unwrap().nora, Status::Waiting);
    let given = vec![Answered { field: q.question.as_ref().unwrap().fields[0].id.clone(), chosen: vec!["yes".into()], own: String::new() }];
    assert_eq!(code(t.who("ben").call(Answer { message: q.id, answers: given.clone() }).await), "membrain.not_found");
    t.asha().call(Answer { message: q.id, answers: given.clone() }).await.unwrap();
    assert_eq!(code(t.asha().call(Answer { message: q.id, answers: vec![] }).await), "membrain.question_over");
    t.jobs().await;
    let all = t.messages().await;
    assert_eq!((&all[1].answers, &*all[2].text), (&Some(given), "Then I know"));

    // Whoever writes instead has skipped it.
    let q = t.say("ask And now?").await[0].id;
    t.say("say Never mind").await;
    let all = t.messages().await;
    assert_eq!(all.iter().find(|m| m.id == q).unwrap().answers, Some(vec![]));
    assert_eq!(all.last().unwrap().text, "Never mind");
}

#[tokio::test]
async fn what_waits_and_failures() {
    let t = T::new().await;
    let one = t.say_as("asha", "say one").await;
    let two = t.say_as("asha", "say two").await;
    let three = t.say_as("asha", "say three").await;
    assert_eq!(code(t.who("ben").call(ChangeMessage { id: one, text: None }).await), "membrain.not_found");
    t.asha().call(ChangeMessage { id: one, text: Some("say uno".into()) }).await.unwrap();
    t.asha().call(ChangeMessage { id: two, text: None }).await.unwrap();
    t.jobs().await;
    let all = t.messages().await;
    assert_eq!(all.iter().map(|m| m.state).collect::<Vec<_>>(), [MessageState::Taken, MessageState::Removed, MessageState::Taken, MessageState::Taken]);
    assert_eq!(all.last().unwrap().text, "uno");
    assert_eq!(code(t.asha().call(ChangeMessage { id: three, text: None }).await), "membrain.wrong");

    let all = t.say("fail").await;
    assert_eq!((all.len(), all[0].state), (1, MessageState::Failed));
    assert!(all[0].text.contains("I do not like this"), "{}", all[0].text);
    assert_eq!(t.say("say better").await[0].text, "better");
    // Nothing to say after a message is no failure, but nothing at all is.
    assert_eq!(t.say(&format!("{}\nempty\nempty", call("send_message", json!({ "text": "Sent" })))).await.iter().map(|m| (&*m.text, m.state)).collect::<Vec<_>>(), [("Sent", MessageState::Taken)]);
    assert_eq!(t.say("empty\nempty").await[0].state, MessageState::Failed);
}

#[tokio::test]
async fn the_stream() {
    let t = T::new().await;
    for i in 1..=5 {
        t.say(&format!("say {i}")).await;
    }
    let first = t.hear("asha", OpenNora { after: 0, most: 4 }).await.unwrap();
    let NoraPiece::Messages { messages, at } = &first[0] else { panic!("{first:?}") };
    assert_eq!(messages.iter().map(|m| m.number).collect::<Vec<_>>(), [7, 8, 9, 10]);
    assert_eq!(first[1], NoraPiece::Now { status: Status::Done, about: None, older: true });
    let p = t.asha().call(OlderMessages { before: 7, most: 4 }).await.unwrap();
    assert_eq!((p.messages.iter().map(|m| m.number).collect::<Vec<_>>(), p.older), (vec![3, 4, 5, 6], true));

    // Only what is new since then.
    t.say("say 6").await;
    let news = t.hear("asha", OpenNora { after: *at, most: 4 }).await.unwrap();
    let NoraPiece::Messages { messages, .. } = &news[0] else { panic!("{news:?}") };
    assert_eq!(messages.iter().map(|m| m.number).collect::<Vec<_>>(), [11, 12]);
    // A number that never was, e.g. after a backup.
    let news = t.hear("asha", OpenNora { after: 100_000, most: 4 }).await.unwrap();
    assert_eq!(news[0], NoraPiece::Again);
    assert!(matches!(&news[1], NoraPiece::Messages { messages, .. } if messages.len() == 4));
}

#[tokio::test]
async fn images_and_quotes() {
    let t = T::new().await;
    let png = base64("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");
    let id: Id<Image> = Id::new();
    let add = |id, kind: &str, size| AddImage { id, name: "chart.png".into(), kind: kind.into(), size };
    assert_eq!(code(t.asha().call(add(id, "image/svg+xml", 10)).await), "membrain.wrong");
    let link = t.asha().call(add(id, "image/png", png.len() as u64)).await.unwrap();
    let prompt = |quote| Prompt { id: Id::new(), text: "say Nice".into(), images: vec![id], quote };
    assert_eq!(code(t.asha().call(prompt(None)).await), "membrain.wrong");
    t.k.files().upload(&link, png).unwrap();
    t.asha().call(ImageArrived { id }).await.unwrap();
    // Not that of somebody else.
    assert_eq!(code(t.who("ben").call(prompt(None)).await), "membrain.wrong");
    assert_eq!(code(t.who("ben").call(ImageLink { id, small: true }).await), "membrain.not_found");
    let said = t.say("say Look *here*").await[0].id;
    t.asha().call(prompt(Some(said))).await.unwrap();
    t.jobs().await;
    let all = t.messages().await;
    let m = &all[all.len() - 2];
    assert_eq!((&*m.images[0].name, m.quote.as_ref().unwrap().text.as_str(), m.quote.as_ref().unwrap().nora), ("chart.png", "Look here", true));
    let q = asked("Ids of the images");
    let last = last_message(q.iter().find(|q| last_message(q).to_string().contains(&id.to_string())).unwrap()).to_string();
    assert!(last.contains("data:image/") && last.contains("answers yours: \\\"Look here\\\""), "{last}");
    assert!(t.asha().call(ImageLink { id, small: true }).await.is_ok());
    // She can show it again.
    let all = t.say(&call("send_message", json!({ "text": "", "images": [id] }))).await;
    assert_eq!(all[0].images[0].id, id);
}
fn base64(s: &str) -> Vec<u8> {
    use ::base64::{Engine, prelude::BASE64_STANDARD};
    BASE64_STANDARD.decode(s).unwrap()
}

#[tokio::test]
async fn nobody_else() {
    let t = T::new().await;
    let m = t.say("say secret").await[0].id;
    assert!(t.messages_of("ben").await.is_empty());
    assert_eq!(code(t.hear("ben", OpenSteps { message: Some(m) }).await), "membrain.not_found");
    assert_eq!(code(t.who("ben").call(GetTurn { message: Some(m) }).await), "membrain.not_found");
    assert_eq!(code(t.who("ben").call(Press { id: Id::new(), message: m, button: 0 }).await), "membrain.not_found");
    // Both have a Nora, and neither hears of the other's.
    t.say_as("ben", "say hello Ben").await;
    t.jobs().await;
    assert_eq!(t.messages_of("ben").await.len(), 2);
    assert_eq!(t.messages().await.len(), 2);
}

#[tokio::test]
async fn notices() {
    let t = T::new().await;
    t.say(&format!("say See <@{}>", user("ben"))).await;
    t.k.wait(Duration::from_secs(3));
    t.jobs().await;
    let all = t.k.kernel().pushed();
    let text = format!("{all:?}");
    assert_eq!(all.len(), 1, "{text}");
    assert!(text.contains("Nora") && !text.contains("<@"), "{text}");
    t.preference(|p| p.notify_done = false).await;
    t.say("say Quiet").await;
    t.k.wait(Duration::from_secs(3));
    t.jobs().await;
    assert_eq!(t.k.kernel().pushed().len(), 1);
}
