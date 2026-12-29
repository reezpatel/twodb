use std::path::Path;
fn main() {
    let files = twodb_server::typescript::files(&[twodb_server::typescript::of::<fincal_api::Contract>()]);
    let folder = Path::new("webapp/fincal-ui/src/api");
    for (name, text) in files {
        if name != "kernel.ts" {
            std::fs::write(folder.join(name), text).unwrap();
        }
    }
}
