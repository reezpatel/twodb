use crate::*;

#[tokio::test]
async fn members_of_the_workspace() {
    let t = T::start().await;
    let (g, d) = (t.group(&["cleo", "asha", "ben"]).await, t.direct("asha", "cleo").await);
    let m = t.say("cleo", g, "I was here").await;
    t.who("cleo").call(Star { message: m.id, on: true }).await.unwrap();
    // A new one is there without having opened the app.
    t.k.kernel().workspaces().set_user_name(user("eve"), "eve");
    t.k.workspace().add_member(user("the owner"), user("eve")).await.unwrap();
    t.work().await;
    assert_eq!(t.rows("SELECT name FROM cord__person WHERE name = 'eve'").await, ["eve"]);
    t.k.kernel().workspaces().set_user_name(user("eve"), "Eva");
    t.later(Duration::from_secs(3601)).await;
    assert_eq!(t.rows(&format!("SELECT name FROM cord__person WHERE id = '{}'", user("eve"))).await, ["Eva"]);

    // The only admin leaves the workspace: out of all chats, name and messages stay.
    t.k.workspace().remove_member(user("the owner"), user("cleo")).await.unwrap();
    t.work().await;
    let cleo = t.who("asha").call(Start {}).await.unwrap().people.into_iter().find(|p| p.id == user("cleo")).unwrap();
    assert!(cleo.name == "cleo" && !cleo.active);
    assert_eq!(t.chat("ben", g).await[3..], ["cleo: I was here", "cleo left", "cleo made asha admin"]);
    assert_eq!(t.info("asha", d).await.members.len(), 1);
    assert_eq!(t.count(&format!("member WHERE user_id = '{}'", user("cleo"))).await + t.count("star").await, 0);
    refused(t.who("asha").call(AddMembers { chat: g, users: vec![user("cleo")] }).await, "cord.not_found");
    t.say("asha", d, "are you there").await;

    // Back again: in the direct chat, not in the group.
    let mut phone = t.phone("cleo").await;
    t.work().await;
    phone.sync().await;
    assert_eq!(phone.all::<ChatRow>().iter().map(|c| c.id).collect::<Vec<_>>(), [d]);
    let info = t.info("cleo", d).await;
    assert_eq!((info.unread, info.members.len()), (0, 2));
    t.say("cleo", d, "I am").await;
}

/// Somebody opens a chat before the job for the new member ran.
#[tokio::test]
async fn at_once() {
    let t = T::start().await;
    for (n, who) in ["n1", "n2", "n3"].into_iter().enumerate() {
        t.k.kernel().workspaces().set_user_name(user(who), who);
        t.k.workspace().add_member(user("the owner"), user(who)).await.unwrap();
        match n {
            0 => drop(t.who("asha").call(OpenDirect { user: user(who) }).await.unwrap()),
            1 => drop(t.who("asha").call(CreateGroup { id: Id::new(), title: "x".into(), members: vec![user(who)] }).await.unwrap()),
            _ => {
                let g = t.group(&["asha"]).await;
                t.k.workspace().remove_member(user("the owner"), user(who)).await.unwrap();
                t.k.workspace().add_member(user("the owner"), user(who)).await.unwrap();
                t.who("asha").call(AddMembers { chat: g, users: vec![user(who)] }).await.unwrap();
            }
        }
    }
}

#[tokio::test]
async fn files_at_night() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let (m, n) = (message(g, "asha", ""), message(g, "asha", "with text"));
    let (forgotten, lost, lost_too) = (attachment(&m, "image/png", 3), attachment(&m, "image/png", 3), attachment(&n, "image/png", 3));
    let only = message(g, "asha", "");
    let alone = attachment(&only, "image/png", 3);
    t.who("asha").call(SendMessage { message: m.clone(), attachments: vec![forgotten.clone(), lost.clone()] }).await.unwrap();
    t.who("asha").call(SendMessage { message: n.clone(), attachments: vec![lost_too] }).await.unwrap();
    t.who("asha").call(SendMessage { message: only.clone(), attachments: vec![alone] }).await.unwrap();
    // The app was closed before it could say that the file is there.
    let link = t.k.kernel().upload_link(t.file("asha", &forgotten), 3, "image/png").await.unwrap();
    t.k.files().upload(&link, b"abc".to_vec()).unwrap();
    t.pass(6 * DAY).await;
    t.night().await;
    assert_eq!((t.count("attachment").await, t.count("attachment WHERE arrived").await), (4, 1));
    t.pass(2 * DAY).await;
    t.night().await;
    assert_eq!(t.rows("SELECT id FROM cord__attachment").await, [forgotten.id.to_string()]);
    assert_eq!(t.chat("ben", g).await[2..], ["asha: ", "asha: with text", "asha deleted"]);
}

#[tokio::test]
async fn what_is_left_over() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    t.say("asha", g, "x").await;
    t.who("asha").call(DeleteChat { chat: g }).await.unwrap();
    // The job was given up.
    t.sql("DELETE FROM _kernel_job WHERE name = 'cord.clear'").await;
    // An app sent a group without members.
    let mut phone = t.phone("asha").await;
    let empty = group_row("asha");
    phone.insert(&empty, &[]);
    phone.sync().await;
    let other = t.group(&["asha"]).await;
    let m = t.say("asha", other, "y").await;
    t.who("asha").call(Forward { key: "k".into(), messages: vec![m.id], to: vec![other] }).await.unwrap();
    t.night().await;
    assert_eq!((t.count("chat").await, t.count(&format!("message WHERE chat_id = '{g}'")).await, t.count("forwarded").await), (2, 0, 1));
    t.pass(2 * DAY).await;
    t.night().await;
    assert_eq!((t.count("chat").await, t.count("forwarded").await), (1, 1));
    t.pass(30 * DAY).await;
    t.night().await;
    assert_eq!((t.count("forwarded").await, t.chat("asha", other).await.len()), (0, 3));
}

/// Clearing cannot be undone, so it looks twice.
#[tokio::test]
async fn a_group_that_exists_is_never_cleared() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    t.say("asha", g, "important").await;
    t.sql(&format!("INSERT INTO cord__gone(id) VALUES('{g}')")).await;
    t.night().await;
    assert_eq!(t.chat("ben", g).await.last().unwrap(), "asha: important");
}
