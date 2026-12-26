use crate::*;
use tokio::sync::mpsc;
use twodb_kernel::{OutsideCall, SignedIn};

/// An open window.
pub struct Window {
    from: mpsc::Receiver<Value>,
    task: tokio::task::JoinHandle<Result<()>>,
}
impl Window {
    pub async fn open(t: &T, who: &str, space: &str) -> Window {
        t.k.as_user(who).in_space(space).call(Start {}).await.unwrap();
        let (k, w, space) = (t.k.kernel().clone(), t.k.workspace().id(), t.k.space(space).await);
        let (to, from) = mpsc::channel(1);
        let who = user(who);
        let task = tokio::spawn(async move { k.stream_from_outside(OutsideCall { signed_in: SignedIn::User(who), workspace: w, spaces: vec![space], method: "folio.live", params: json!({}) }, to).await });
        let mut w = Window { from, task };
        assert_eq!(w.next().await, json!("Ready"));
        w
    }
    async fn next(&mut self) -> Value {
        tokio::time::timeout(Duration::from_secs(5), self.from.recv()).await.expect("some news").expect("it is open")
    }
    /// Whatever came until now.
    pub async fn all(&mut self) -> Vec<Value> {
        let mut all = vec![];
        while let Ok(Some(v)) = tokio::time::timeout(Duration::from_millis(150), self.from.recv()).await { all.push(v); }
        all
    }
}

#[tokio::test]
async fn only_what_is_in_this_space() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let h = t.page_in(&t.at_home(), "h", None).await;
    let (mut work, mut home, mut bob) = (Window::open(&t, "asha", "work").await, Window::open(&t, "asha", "home").await, Window::open(&t, "bob", "work").await);
    let b = t.say(p, "x").await;
    let news = [json!({ "Page": { "id": p, "blocks": [b] } })];
    assert_eq!((work.all().await, bob.all().await, home.all().await), (news.to_vec(), news.to_vec(), vec![]));
    // Private ones are only told to that person, and only in this space.
    t.asha().call(SetFavorite { page: p, place: Some("a0".into()) }).await.unwrap();
    assert_eq!((work.all().await, bob.all().await, home.all().await), (vec![json!("Tree")], vec![], vec![]));
    t.at_home().call(ChangePage { id: h, title: Some("h2".into()), icon: None, template: None }).await.unwrap();
    assert_eq!((work.all().await, bob.all().await, home.all().await), (vec![], vec![], vec![json!("Tree")]));
    for step in 0..5 {
        match step {
            0 => { t.page("q", Some(p)).await; }
            1 => t.asha().call(MovePage { id: p, parent: None, place: "a3".into(), agreed: 0 }).await.unwrap(),
            2 => { t.asha().call(CopyPage { from: p, id: Id::new(), parent: None, place: "a4".into(), rows: false, today: None }).await.unwrap(); }
            3 => t.asha().call(TrashPages { ids: vec![p] }).await.unwrap(),
            _ => t.asha().call(RestorePages { ids: vec![p] }).await.unwrap(),
        }
        assert_eq!((bob.all().await, home.all().await), (vec![json!("Tree")], vec![]), "{step}");
    }
    // What was refused, or changed nothing, is no news.
    t.write(p, vec![edit(b, 99, "y")]).await;
    t.asha().call(ChangePage { id: p, title: Some("p".into()), icon: None, template: None }).await.unwrap();
    assert!(bob.all().await.is_empty());
}

async fn ended(task: tokio::task::JoinHandle<Result<()>>) -> Result<()> {
    tokio::time::timeout(Duration::from_secs(10), task).await.expect("it ends").unwrap()
}
#[tokio::test]
async fn when_it_ends() {
    let t = T::start().await;
    let (mut home, mut bob) = (Window::open(&t, "asha", "home").await, Window::open(&t, "bob", "work").await);
    let id = t.k.space("home").await;
    t.k.workspace().delete_space(user("the owner"), id).await.unwrap();
    t.work().await;
    refused(ended(home.task).await, "folio.not_found");
    assert_eq!(home.from.recv().await, None);
    assert!(!bob.task.is_finished() && bob.all().await.is_empty());
    t.k.workspace().remove_member(user("the owner"), user("bob")).await.unwrap();
    t.work().await;
    refused(ended(bob.task).await, "folio.not_found");
}

#[tokio::test]
async fn it_says_that_it_is_still_there() {
    let t = T::start().await;
    let mut w = Window::open(&t, "asha", "work").await;
    tokio::time::pause();
    let began = tokio::time::Instant::now();
    for _ in 0..3 { assert_eq!(w.from.recv().await, Some(json!("StillHere"))); }
    let each = began.elapsed() / 3;
    assert!(each <= Duration::from_secs(25) && each > Duration::from_secs(5), "{each:?}");
}

/// A window that does not read for a while is told to load everything again.
#[tokio::test]
async fn too_slow() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let mut w = Window::open(&t, "bob", "work").await;
    for n in 0..300 { t.asha().call(ChangePage { id: p, title: Some(n.to_string()), icon: None, template: None }).await.unwrap(); }
    assert!(w.all().await.contains(&json!("LoadAgain")));
}
