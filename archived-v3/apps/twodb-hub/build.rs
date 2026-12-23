use std::path::Path;

fn main() {
    println!("cargo:rerun-if-changed=migrations/0001_initial.sql");
    println!("cargo:rerun-if-changed=web/dist");
    if !Path::new("web/dist/index.html").exists() {
        println!(
            "cargo:warning=web/dist/index.html is absent; using development fallback. Run pnpm --filter @twodb/hub-web build for production."
        );
    }
}
