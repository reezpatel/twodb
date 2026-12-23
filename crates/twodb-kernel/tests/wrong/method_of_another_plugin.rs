#[path = "../common/contracts.rs"]
mod contracts;
use contracts::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Second, inline = "id = 'second'\nversion = '0.1.0'\nrequires = ['example-api@^0.1']\nscope.spaces = 'none'");

impl Plugin for Second {
    fn register(r: &mut Registrar<Self>) {
        r.method(count);
    }
}
async fn count(_: Cx<Second>, _: example_api::CountItems) -> Result<u32, example_api::ExampleError> {
    Ok(1)
}
fn main() {}
