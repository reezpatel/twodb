//! Two spaces know nothing of each other.
use crate::*;
use folio_api::Contract;
use std::collections::BTreeSet;
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_sdk::ContractInfo;

/// Answered with `folio.not_yet`. Whoever builds one has to take it out here and write its request below.
const LATER: [&str; 20] = [
    "folio.export.start", "folio.export.get",
    "folio.database.create", "folio.database.get", "folio.column.add", "folio.column.change", "folio.column.preview", "folio.column.convert", "folio.column.delete",
    "folio.column.undo", "folio.column.choices", "folio.view.save", "folio.view.delete",
    "folio.row.list", "folio.row.groups", "folio.row.save", "folio.row.trash", "folio.row.restore", "folio.formula.check", "folio.sql.run",
];
const LATER_TOO: [&str; 1] = ["folio.row.open"];

/// What is in one space. Both have the same, with other ids.
struct Side {
    a: P,
    b: P,
    trashed: P,
    text: BlockInfo,
    file: Id<Attached>,
    version: Id<PageVersion>,
    home: Id<Database>,
}
async fn side(t: &T, who: &Caller<'_>) -> Side {
    let home = who.call(Start {}).await.unwrap().home;
    let (a, b, trashed) = (t.page_in(who, "Plans", None).await, t.page_in(who, "Garden", None).await, t.page_in(who, "Old", None).await);
    who.call(TrashPages { ids: vec![trashed] }).await.unwrap();
    let file = Id::new();
    let link = who.call(AddFile { id: file, page: a, cell: None, name: "f".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
    t.k.files().upload(&link, *b"abc").unwrap();
    let text = block("text", "a0", line("secret words"));
    who.call(WriteBlocks { page: a, groups: vec![vec![add(&text)]] }).await.unwrap();
    let text = who.call(GetPage { id: a }).await.unwrap().blocks.remove(0);
    let version = who.call(ListVersions { page: a }).await.unwrap()[0].id;
    Side { a, b, trashed, text, file, version, home }
}
impl Side {
    /// All ids, in the same order on both sides.
    fn ids(&self) -> Vec<String> {
        vec![self.a.to_string(), self.b.to_string(), self.trashed.to_string(), self.text.id.to_string(), self.file.to_string(), self.version.to_string(), self.home.to_string()]
    }
    /// Requests that work in this space and have every id that is possible. New ids are those of `new`, for the caller to exchange too.
    fn requests(&self, method: &str) -> Vec<Value> {
        let (a, b, new) = (self.a, self.b, Id::<Page>::new());
        let write = |c: BlockChange| json!(WriteBlocks { page: a, groups: vec![vec![c]] });
        let content = |kind: &str, content: Value| write(add(&block(kind, "a5", content)));
        match method {
            "folio.page.create" => vec![json!(CreatePage { id: new, parent: Some(a), title: "x".into(), icon: "".into(), place: "a0".into() })],
            "folio.page.change" => vec![json!(ChangePage { id: a, title: Some("x".into()), icon: None, template: None })],
            "folio.page.preview_move" => vec![json!(PreviewMove { id: a, parent: Some(b) })],
            "folio.page.move" => vec![json!(MovePage { id: a, parent: Some(b), place: "a0".into(), agreed: 0 })],
            "folio.page.copy" => vec![json!(CopyPage { from: a, id: new, parent: Some(b), place: "a0".into(), rows: true })],
            "folio.page.get" => vec![json!(GetPage { id: a })],
            "folio.page.write" => vec![
                write(add(&block("text", "a5", line("x")))),
                write(edit(self.text.id, self.text.version, "x")),
                write(BlockChange::Move { id: self.text.id, place: "a5".into() }),
                write(BlockChange::Delete { id: self.text.id, version: self.text.version }),
                content("text", json!({ "text": [{ "page": b }] })),
                content("page", json!({ "page": b })),
                content("file", json!({ "file": self.file, "name": "f" })),
                content("image", json!({ "file": self.file, "name": "f" })),
                content("database", json!({ "database": self.home })),
                write(BlockChange::Edit { id: self.text.id, version: self.text.version, kind: "quote".into(), depth: 0, content: json!({ "text": [{ "page": b }] }) }),
            ],
            "folio.page.trash" => vec![json!(TrashPages { ids: vec![a, b] })],
            "folio.page.restore" => vec![json!(RestorePages { ids: vec![self.trashed] })],
            "folio.page.delete" => vec![json!(DeletePage { id: self.trashed })],
            "folio.favorite.set" => vec![json!(SetFavorite { page: a, place: Some("a0".into()) }), json!(SetFavorite { page: a, place: None })],
            "folio.page.backlinks" => vec![json!(Backlinks { id: a })],
            "folio.version.list" => vec![json!(ListVersions { page: a })],
            "folio.version.get" => vec![json!(GetVersion { id: self.version })],
            "folio.version.restore" => vec![json!(RestoreVersion { id: self.version })],
            "folio.file.add" => vec![json!(AddFile { id: Id::new(), page: a, cell: None, name: "g".into(), size: 3, kind: "text/plain".into() })],
            "folio.file.finish" => vec![json!(FinishFile { id: self.file })],
            "folio.file.link" => vec![json!(FileLink { id: self.file, image: None })],
            // These have no ids. What they give is looked at in the other tests here.
            "folio.start" | "folio.trash.list" | "folio.search" | "folio.live" => vec![],
            m => panic!("{m} is not tested with ids of another space. Add a request with each id it can have."),
        }
    }
}

/// Where the ids are in a request.
fn places(v: &Value, at: String, out: &mut Vec<String>) {
    match v {
        Value::String(s) if s.parse::<P>().is_ok() => out.push(at),
        Value::Array(a) => a.iter().enumerate().for_each(|(i, v)| places(v, format!("{at}/{i}"), out)),
        Value::Object(o) => o.iter().for_each(|(k, v)| places(v, format!("{at}/{k}"), out)),
        _ => {}
    }
}

async fn call(t: &T, method: &str, params: Value) -> Result<Value> {
    let spaces = vec![t.k.space("work").await];
    t.k.kernel().call_from_outside(OutsideCall { signed_in: SignedIn::User(user("asha")), workspace: t.k.workspace().id(), spaces, method, params }).await
}

#[tokio::test]
async fn each_id_of_each_method() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    let swap: BTreeMap<String, String> = own.ids().into_iter().zip(other.ids()).collect();
    let (before, mut tried) = (t.everything().await, 0);
    for m in Contract::METHODS {
        if LATER.contains(&m.name) || LATER_TOO.contains(&m.name) { continue; }
        for request in own.requests(m.name) {
            let mut at = vec![];
            places(&request, String::new(), &mut at);
            assert!(!at.is_empty());
            for at in at.iter().filter(|a| !a.ends_with("/edited_by")) {
                let id = request.pointer(at).unwrap().as_str().unwrap().to_string();
                let with = |id: String| { let mut r = request.clone(); *r.pointer_mut(at).unwrap() = json!(id); r };
                let what = format!("{} {at}", m.name);
                tried += 1;
                // An id for something new is exchanged for those of the same kind that exist over there. Different kinds are in different tables, so
                // they may be equal.
                let foreign = match swap.get(&id) {
                    Some(o) => vec![o.clone()],
                    None if m.name == "folio.file.add" => vec![other.file.to_string()],
                    None if m.name == "folio.page.write" => vec![other.text.id.to_string()],
                    None => [other.a, other.b, other.trashed].map(|p| p.to_string()).to_vec(),
                };
                for f in foreign {
                    let reply = call(&t, m.name, with(f)).await;
                    // Exactly like an id that exists nowhere. For new ids there is no such thing.
                    if swap.contains_key(&id) {
                        assert_eq!(json!(reply), json!(call(&t, m.name, with(P::new().to_string())).await), "{what}");
                    }
                    match reply {
                        Err(e) => assert_eq!(e.code, "folio.not_found", "{what}"),
                        Ok(v) if v[0]["Refused"]["code"] == "folio.not_found" => {}
                        // A block that is not on this page counts as deleted. So it is, no matter where else it is.
                        Ok(_) if m.name == "folio.page.write" && id == own.text.id.to_string() => {}
                        Ok(v) if !swap.contains_key(&id) => panic!("{what} accepts an id that is taken: {v}"),
                        Ok(v) => panic!("{what}: {v}"),
                    }
                    assert_eq!(t.everything().await, before, "{what} changed something");
                }
            }
        }
    }
    assert!(tried > 40, "{tried}");
    // So that the requests above are not refused for another reason: each of them works with its own ids.
    for m in Contract::METHODS.iter().filter(|m| !LATER.contains(&m.name) && !LATER_TOO.contains(&m.name)) {
        for n in 0..own.requests(m.name).len() {
            let t = T::start().await;
            let own = side(&t, &t.asha()).await;
            let v = call(&t, m.name, own.requests(m.name).remove(n)).await.unwrap_or_else(|e| panic!("{}: {e}", m.name));
            assert!(m.name != "folio.page.write" || v[0].get("Saved").is_some(), "{v}");
        }
    }
}

/// The list above is right: exactly these are not built.
#[tokio::test]
async fn what_comes_later() {
    let t = T::start().await;
    let own = side(&t, &t.asha()).await;
    let id = own.a;
    let column = json!({ "id": id, "name": "x", "settings": "Text", "place": "a0" });
    let mut left: BTreeSet<_> = LATER.into_iter().chain(LATER_TOO).collect();
    for m in Contract::METHODS {
        if !left.remove(m.name) { continue; }
        let all = json!({ "id": id, "page": id, "database": id, "column": id, "below": true, "today": "2026-12-31", "columns": [], "ids": [id], "agreed": 0, "to": "Text", "step": "Delete", "choices": [],
            "sort": [], "trashed": false, "count": 5, "totals": [], "add": [], "edit": [], "text": "1", "sql": "SELECT 1",
            "view": { "id": id, "name": "x", "kind": "Table", "sort": [], "columns": [], "place": "a0" } });
        let mut r = all.clone();
        match m.name {
            "folio.database.create" => r["page"] = json!(CreatePage { id, parent: None, title: "".into(), icon: "".into(), place: "a0".into() }),
            "folio.column.add" => r["column"] = column.clone(),
            "folio.export.start" => r["view"] = json!(null),
            _ => {}
        }
        refused(call(&t, m.name, r).await, "folio.not_yet");
    }
    assert!(left.is_empty(), "not in the contract: {left:?}");
}

#[tokio::test]
async fn lists_and_search() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    for (who, own, other) in [(t.asha(), &own, &other), (t.at_home(), &other, &own)] {
        let set = |page| SetFavorite { page, place: Some("a0".into()) };
        who.call(set(own.a)).await.unwrap();
        let all = [json!(who.call(Start {}).await.unwrap()), json!(who.call(ListTrash {}).await.unwrap()), json!(who.call(Search { typed: "secret".into(), count: 50 }).await.unwrap()),
            json!(who.call(Search { typed: "pl".into(), count: 50 }).await.unwrap())];
        for (n, v) in all.iter().enumerate() {
            let text = v.to_string();
            assert!(own.ids().iter().any(|i| text.contains(i)), "{n} has something");
            for i in other.ids() { assert!(!text.contains(&i), "{n}: {text}"); }
        }
    }
    // None or both.
    refused(t.k.as_user("asha").call(Start {}).await, "scope.space_required");
    refused(t.asha().in_space("home").call(Start {}).await, "scope.single_space_only");
    refused(t.asha().in_space("home").stream(Live {}).await.1, "scope.single_space_only");
}

/// Links that got in by mistake, e.g. with an older version, show nothing of the other space.
#[tokio::test]
async fn a_link_that_should_not_be_there() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    let b = t.put(own.b, "page", json!({ "page": own.a })).await;
    t.sql(&format!("UPDATE folio__block SET content = replace(content, '{0}', '{1}') WHERE id = '{b}'; UPDATE folio__page_link SET to_page = '{1}' WHERE block = '{b}'", own.a, other.a)).await;
    assert!(t.get(own.b).await.titles.is_empty());
    assert!(t.at_home().call(Backlinks { id: other.a }).await.unwrap().is_empty());
}

/// There are no databases yet, but the list of pages has them. Its SQL is our own, so the framework does not filter it.
#[tokio::test]
async fn a_database_of_the_other_space() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    t.sql(&format!("UPDATE folio__page SET kind = 'database', database_id = NULL WHERE id IN ('{}', '{}')", own.a, other.a)).await;
    let pages: Vec<_> = t.asha().call(Start {}).await.unwrap().pages.into_iter().map(|p| p.id).collect();
    assert!(pages.contains(&own.a) && !pages.contains(&other.a));
}
