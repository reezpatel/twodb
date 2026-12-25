#![doc = include_str!("../README.md")]
mod checks;
mod methods;
use twodb_sdk::prelude::*;
twodb_sdk::plugin!(Unpack, "../plugin.toml");
type Cx = twodb_sdk::prelude::Cx<Unpack>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Unpack>;
impl Plugin for Unpack {
    fn register(r: &mut Registrar<Self>) {
        checks::register(r);
        methods::register(r);
    }
}
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
