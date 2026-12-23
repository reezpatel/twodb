mod example_api {
    use twodb_contract::prelude::*;
    contract!("example", jobs = [Index], events = [Created]);

    #[job("example.index")]
    pub struct Index;
    #[event("example.created")]
    pub struct Created;

    #[job("example.forgotten")]
    pub struct ForgottenJob;
    #[event("example.lost")]
    pub struct ForgottenEvent;
    #[job("example.typo", retries = 3)]
    pub struct Typo;
}
mod second_api {
    twodb_contract::contract!("second");
}
use example_api::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Second, inline = "id = 'second'\nversion = '0.1.0'\ncapabilities = ['queue', 'bus']\nscope.spaces = 'none'");
async fn not_required(cx: Cx<Second>) {
    let _ = cx.enqueue(Index).await;
}
async fn event_of_another_plugin(cx: Cx<Second>) {
    let _ = cx.emit(Created).await;
}

twodb_sdk::plugin!(Example, inline = "id = 'example'\nversion = '0.1.0'\nscope.spaces = 'none'");
impl Plugin for Example {
    fn register(r: &mut Registrar<Self>) {
        r.job(index); // `queue` is not declared
    }
}
async fn index(_: Cx<Example>, _: Index) -> Result<()> {
    Ok(())
}
fn main() {
    let _ = (not_required, event_of_another_plugin);
}
