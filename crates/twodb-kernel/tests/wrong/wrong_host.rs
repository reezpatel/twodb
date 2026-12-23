#[path = "../common/contracts.rs"]
mod contracts;
use contracts::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Second, inline = "id = 'second'\nversion = '0.1.0'\nhosts = ['desktop']\nscope.spaces = 'none'");

impl Plugin for Second {
    fn register(_: &mut Registrar<Self>) {}
}

fn main() {
    let _ = twodb_kernel::Kernel::server().plugin::<Second>();
}
