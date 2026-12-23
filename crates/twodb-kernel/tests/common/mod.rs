//! Two made-up plugins. They exist only in these tests.
#![allow(dead_code)]
pub mod contracts;

pub use contracts::*;
use example_api::*;
use second_api::*;
use std::time::Duration;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Example, "tests/common/example.toml");

impl Plugin for Example {
    fn register(r: &mut Registrar<Self>) {
        r.method(create);
        r.method(count);
        r.method(cleanup);
        r.method(who);
        r.method(crash);
        r.method(slow);
        r.method(in_a_circle);
        r.method(one_space);
    }
}

async fn create(cx: Cx<Example>, req: CreateItem) -> Result<Item, ExampleError> {
    match req.title.len() {
        0 => Err(ExampleError::TitleEmpty),
        1..=20 => Ok(Item { id: Id::new(), title: req.title, user: cx.user()? }),
        _ => Err(ExampleError::TitleTooLong { most: 20 }),
    }
}
async fn count(_: Cx<Example>, _: CountItems) -> Result<u32, ExampleError> {
    Ok(7)
}
async fn cleanup(cx: Cx<Example>, _: Cleanup) -> Result<()> {
    assert_eq!(cx.caller(), &Principal::System);
    assert_eq!(cx.user().unwrap_err().code, "user_required");
    Ok(())
}
async fn who(cx: Cx<Example>, _: WhoCalls) -> Result<String> {
    Ok(match cx.caller() {
        Principal::User(_) => "user".into(),
        Principal::ApiKey { .. } => "key".into(),
        Principal::Plugin(id) => format!("{id} for {}", cx.user()?),
        other => format!("{other:?}"),
    })
}
async fn crash(_: Cx<Example>, _: Crash) -> Result<()> {
    panic!("a secret path")
}
async fn slow(_: Cx<Example>, _: Slow) -> Result<()> {
    tokio::time::sleep(Duration::from_secs(3600)).await;
    Ok(())
}
async fn in_a_circle(cx: Cx<Example>, _: Loop) -> Result<()> {
    Ok(cx.call(Loop).await?)
}
async fn one_space(cx: Cx<Example>, _: OneSpace) -> Result<SpaceId> {
    Ok(cx.scope().spaces[0])
}

twodb_sdk::plugin!(Second, inline = r#"
    id = "second"
    version = "0.1.0"
    requires = ["example-api@^0.1"]
    scope.spaces = "multi"
"#);

impl Plugin for Second {
    fn register(r: &mut Registrar<Self>) {
        r.method(import);
        r.method(ask_who);
        r.method(each_space);
    }
}

async fn import(cx: Cx<Second>, req: Import) -> Result<Imported, SecondError> {
    if req.titles.is_empty() {
        return Err(SecondError::Nothing);
    }
    let (mut items, mut skipped) = (vec![], 0);
    for title in req.titles {
        match cx.call(CreateItem { title }).await {
            Ok(item) => items.push(item),
            Err(CallError::Method(ExampleError::TitleEmpty)) => skipped += 1,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(Imported { items, skipped, total: cx.call(CountItems).await? })
}
async fn ask_who(cx: Cx<Second>, _: AskWho) -> Result<String, SecondError> {
    Ok(cx.call(WhoCalls {}).await?)
}
async fn each_space(cx: Cx<Second>, _: EachSpace) -> Result<Vec<SpaceId>, SecondError> {
    assert_eq!(cx.in_spaces(&[Id::new()]).err().unwrap().code, "scope.space_not_selected");
    let mut found = vec![];
    for space in &cx.scope().spaces {
        found.push(cx.in_spaces(&[*space])?.call(OneSpace).await?);
    }
    Ok(found)
}
