#![doc = include_str!("../README.md")]
mod checks;
mod methods;
mod store;
use twodb_sdk::prelude::*;
twodb_sdk::plugin!(Unpack, "../plugin.toml");
type Cx = twodb_sdk::prelude::Cx<Unpack>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Unpack>;
impl Plugin for Unpack {
    fn register(r: &mut Registrar<Self>) {
        checks::register(r);
        methods::register(r);
        // ScreenEdit of the first app wrote an absolute integer quantity. It never knew the added
        // fractional delta. Keep that delta in quantity_milli; the sync write itself remains additive.
        r.migration(unpack_core::migration::LEGACY_QUANTITY);
        for sql in unpack_core::migration::migrations(true) {
            r.migration(sql);
        }
    }
}
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
