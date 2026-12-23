//! What the kernel refuses to start with.
mod common;

use common::{Example, Second, example_api::{self, *}, second_api};
use twodb_kernel::Kernel;
use twodb_sdk::prelude::*;

fn problems(k: twodb_kernel::Builder<twodb_sdk::host::Server>) -> Vec<String> {
    k.start(tempfile::tempdir().unwrap().path()).err().map(|e| e.0).unwrap_or_default()
}

#[test]
fn the_order_does_not_matter() {
    assert!(problems(Kernel::server().plugin::<Second>().plugin::<Example>()).is_empty());
}

#[test]
fn a_required_plugin_is_missing() {
    assert_eq!(problems(Kernel::server().plugin::<Second>()), ["second requires example, which is missing"]);
}

#[test]
fn the_same_plugin_twice() {
    let found = problems(Kernel::server().plugin::<Example>().plugin::<Example>());
    assert_eq!(found[0], "example was added twice");
}

mod newer {
    use super::*;
    twodb_sdk::plugin!(Newer, inline = "id = 'second'\nversion = '0.1.0'\nrequires = ['example-api@^2']\nscope.spaces = 'none'");
    impl Plugin for Newer {
        fn register(_: &mut Registrar<Self>) {}
    }
}

#[test]
fn all_problems_are_listed() {
    let found = problems(Kernel::server().plugin::<Example>().plugin::<newer::Newer>());
    assert_eq!(found, [
        "second requires example-api ^2, but it is 0.1.0",
        "second.import is in the contract, but second does not register it",
        "second.ask_who is in the contract, but second does not register it",
        "second.each_space is in the contract, but second does not register it",
    ]);
}

mod twice {
    use super::*;
    twodb_sdk::plugin!(Twice, inline = "id = 'example'\nversion = '0.1.0'\nscope.spaces = 'none'");
    impl Plugin for Twice {
        fn register(r: &mut Registrar<Self>) {
            r.method(count);
            r.method(count);
        }
    }
    async fn count(_: Cx<Twice>, _: CountItems) -> Result<u32, ExampleError> {
        Ok(0)
    }
}

#[test]
fn a_method_registered_twice() {
    assert!(problems(Kernel::server().plugin::<twice::Twice>()).contains(&"example.count is registered twice".to_string()));
}
