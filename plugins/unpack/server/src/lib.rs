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
        r.migration(
            r#"CREATE TRIGGER IF NOT EXISTS unpack_legacy_quantity
            AFTER UPDATE OF quantity ON unpack__item
            WHEN OLD.quantity <> NEW.quantity AND OLD.quantity_milli = 0
            BEGIN
                UPDATE unpack__item SET quantity_milli = 0 WHERE id = NEW.id;
            END"#,
        );
    }
}
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
