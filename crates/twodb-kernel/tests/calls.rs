//! Calls between plugins, and calls from outside.
mod common;

use common::{Example, Second, example_api::*, second_api::*};
use serde_json::{Value, json};
use std::time::Duration;
use twodb_kernel::{Kernel, OutsideCall, SignedIn};
use twodb_sdk::{ContractInfo, Error, Id};
use twodb_sdk_test::{TestKernel, space, user};

fn both() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Example>().plugin::<Second>())
}

/// As an app sends it: the name of the method and JSON.
async fn raw(kernel: &Kernel, method: &str, params: Value) -> Result<Value, Error> {
    let signed_in = SignedIn::User(user("asha"));
    kernel.call_from_outside(OutsideCall { signed_in, workspace: Id::new(), spaces: vec![space("work")], method, params }).await
}

#[tokio::test]
async fn a_plugin_calls_another_and_gets_the_right_type() {
    let t = both();
    let titles = ["a", "", "b"].map(String::from).to_vec();
    let done: Imported = t.as_user("asha").in_space("work").call(Import { titles }).await.unwrap();
    assert_eq!(done.items.iter().map(|i| &*i.title).collect::<Vec<_>>(), ["a", "b"]);
    assert!(done.items.iter().all(|i| i.user == user("asha")), "the user follows the call");
    assert_eq!((done.skipped, done.total), (1, 7), "the typed error was handled and the internal method reached");
}

#[tokio::test]
async fn internal_methods_cannot_be_reached_from_outside() {
    let t = both();
    let internal = raw(t.kernel(), "example.count", Value::Null).await.unwrap_err();
    assert_eq!(internal.code, "method_not_found");
    let made_up = raw(t.kernel(), "example.xxxxx", Value::Null).await.unwrap_err();
    assert_eq!(internal.message.replace("count", "xxxxx"), made_up.message, "the answer must not show that it exists");
    // Also not with wrong parameters, or in another spelling.
    assert_eq!(raw(t.kernel(), "example.count", json!({"x": 1})).await.unwrap_err(), internal);
    for name in ["Example.count", "example.count ", "example/count", ""] {
        assert_eq!(raw(t.kernel(), name, Value::Null).await.unwrap_err().code, "method_not_found", "{name}");
    }
    assert_eq!(t.as_user("asha").in_space("work").inside().call(CountItems).await, Ok(7));
}

#[tokio::test]
async fn every_method_that_is_not_public_is_hidden() {
    let t = both();
    let all = [common::example_api::Contract::METHODS, common::second_api::Contract::METHODS].concat();
    for m in all {
        let call = raw(t.kernel(), m.name, json!({"title": "a", "titles": ["a"]}));
        let reply = tokio::time::timeout(Duration::from_millis(50), call).await; // one of them is slow
        let hidden = matches!(reply, Ok(Err(e)) if e.code == "method_not_found");
        assert_eq!(hidden, !m.public, "{}", m.name);
    }
}

#[tokio::test]
async fn json_from_outside() {
    let t = both();
    let item = raw(t.kernel(), "example.create", json!({"title": "a"})).await.unwrap();
    assert_eq!((&item["title"], &item["user"]), (&json!("a"), &json!(user("asha"))));
    assert_eq!(raw(t.kernel(), "example.create", json!({"title": 5})).await.unwrap_err().code, "invalid_params");
    assert_eq!(raw(t.kernel(), "example.create", Value::Null).await.unwrap_err().code, "invalid_params");
    // Without fields, all of these mean the same.
    for params in [Value::Null, json!({})] {
        assert_eq!(raw(t.kernel(), "example.who", params.clone()).await, Ok(json!("user")));
        assert_eq!(raw(t.kernel(), "second.ask_who", params).await.unwrap(), json!(format!("second for {}", user("asha"))));
    }
}

#[tokio::test]
async fn errors_as_the_caller_sees_them() {
    let t = both();
    let asha = t.as_user("asha").in_space("work");
    let e = asha.call(CreateItem { title: String::new() }).await.unwrap_err();
    assert_eq!((&*e.code, &*e.message, e.data), ("example.title_empty", "The title is empty.", None));
    // An error of the other plugin keeps its own code and data on the way through.
    let e = asha.call(Import { titles: vec!["x".repeat(21)] }).await.unwrap_err();
    assert_eq!((&*e.code, e.data), ("example.title_too_long", Some(json!({"most": 20}))));
    assert_eq!(asha.call(Import { titles: vec![] }).await.unwrap_err().code, "second.nothing");
}

#[tokio::test]
async fn the_kernel_says_who_calls() {
    let t = both();
    let asha = t.as_user("asha").in_space("work");
    assert_eq!(asha.call(WhoCalls {}).await.unwrap(), "user");
    assert_eq!(asha.call(AskWho).await.unwrap(), format!("second for {}", user("asha")));
    let signed_in = SignedIn::ApiKey { key: Id::new(), user: user("asha") };
    let call = OutsideCall { signed_in, workspace: t.workspace(), spaces: vec![space("work")], method: "example.who", params: Value::Null };
    assert_eq!(t.kernel().call_from_outside(call).await, Ok(json!("key")));
}

#[tokio::test]
async fn work_without_a_user() {
    let t = both();
    t.as_system().call(Cleanup).await.unwrap();
    assert_eq!(t.as_system().in_space("work").call(CountItems).await.unwrap_err().code, "user_required");
}

#[tokio::test]
async fn spaces_are_checked() {
    let t = both();
    let asha = t.as_user("asha");
    assert_eq!(asha.call(WhoCalls {}).await.unwrap_err().code, "scope.space_required");
    assert_eq!(asha.call(OneSpace).await.unwrap_err().code, "scope.space_required");
    let two = asha.in_space("work").in_space("home");
    assert_eq!(two.call(OneSpace).await.unwrap_err().code, "scope.single_space_only");
    assert_eq!(two.call(WhoCalls {}).await.unwrap(), "user");
    assert_eq!(two.call(EachSpace).await.unwrap(), [space("work"), space("home")]);
}

#[tokio::test]
async fn a_crash_stays_in_its_call() {
    let t = both();
    let asha = t.as_user("asha").in_space("work");
    let e = asha.call(Crash).await.unwrap_err();
    assert_eq!((&*e.code, e.detail), ("internal", None), "the caller does not get the reason");
    assert!(!e.message.contains("secret"));
    assert_eq!(asha.call(WhoCalls {}).await.unwrap(), "user");
}

#[tokio::test]
async fn calls_in_a_circle_end() {
    let e = both().as_user("asha").in_space("work").call(Loop).await.unwrap_err();
    assert_eq!(e.code, "internal");
}

#[tokio::test(start_paused = true)]
async fn a_slow_call_is_stopped() {
    let kernel = Kernel::server().plugin::<Example>().time_limit(Duration::from_secs(5)).start().unwrap();
    assert_eq!(raw(&kernel, "example.slow", Value::Null).await.unwrap_err().code, "timeout");
}
