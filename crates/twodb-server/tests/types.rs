//! The TypeScript types, checked and used by a real script. Needs `TSC` (the TypeScript compiler) and
//! Node 22.18 or later.
mod common;
use common::start;
use serde_json::json;
use std::{fs, path::Path, process::Command};
use twodb_kernel::Kernel;
use twodb_server::typescript;

fn run(c: &mut Command) -> String {
    let o = c.output().unwrap();
    let text = String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr);
    assert!(o.status.success(), "{text}");
    text
}

/// The websites have a copy of the types they use.
fn up_to_date(folder: &str, files: Vec<(String, String)>) {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../webapp").join(folder);
    for (name, new) in files {
        if std::env::var_os("UPDATE").is_some() {
            fs::write(folder.join(&name), &new).unwrap();
        }
        assert_eq!(fs::read_to_string(folder.join(&name)).unwrap(), new, "{name}: run this test with UPDATE=1");
    }
}
#[test]
fn the_types_of_the_hub_are_up_to_date() {
    // These have websites of their own, or bring their screens into the hub.
    let contracts: Vec<_> = twodb_server::plugins(Kernel::server())
        .contracts()
        .into_iter()
        .filter(|c| !["cord", "decode", "engage", "fincal", "folio", "kinetic", "layers", "membrain", "keeper", "tacktick", "tworouter", "unpack", "twodrive"].contains(&c.id))
        .collect();
    up_to_date("twodb-hub/src/api", typescript::files(&contracts));
}
/// What all apps share, and the contract of each. From the contract alone, so the screens do not need the plugin.
#[test]
fn the_types_of_the_apps_are_up_to_date() {
    up_to_date("app-kit/src/api", typescript::files(&[]));
    let apps = [
        ("cord-ui/src/api", typescript::of::<cord_api::Contract>()),
        ("decode-ui/src/api", typescript::of::<decode_api::Contract>()),
        ("agent-chat/src/api", typescript::of::<worker_api::Contract>()),
        ("engage-ui/src/api", typescript::of::<engage_api::Contract>()),
        ("fincal-ui/src/api", typescript::of::<fincal_api::Contract>()),
        ("folio-ui/src/api", typescript::of::<folio_api::Contract>()),
        ("kinetic-ui/src/api", typescript::of::<kinetic_api::Contract>()),
        ("layers-ui/src/api", typescript::of::<layers_api::Contract>()),
        ("membrain-ui/src/api", typescript::of::<membrain_api::Contract>()),
        ("keeper-ui/src/api", typescript::of::<keeper_api::Contract>()),
        ("tacktick-ui/src/api", typescript::of::<tacktick_api::Contract>()),
        ("tworouter-ui/src/api", typescript::of::<tworouter_api::Contract>()),
        ("unpack-ui/src/api", typescript::of::<unpack_api::Contract>()),
        ("twodrive-ui/src/api", typescript::of::<twodrive_api::Contract>()),
    ];
    for (folder, contract) in apps {
        up_to_date(folder, typescript::files(&[contract]).into_iter().filter(|f| f.0 != "kernel.ts").collect());
    }
}

#[test]
fn keeper_web_and_extension_wire_types_are_up_to_date() {
    let files = typescript::files(&[typescript::of::<keeper_api::Contract>()]);
    up_to_date("keeper-ui/src/api", files.clone());
    let web = files.into_iter().find(|(name, _)| name == "keeper.ts").unwrap().1;
    let generated = std::process::Command::new("node")
        .arg("webapp/keeper-extension/scripts/generate-contract.mjs")
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .output()
        .unwrap();
    assert!(generated.status.success(), "{}", String::from_utf8_lossy(&generated.stderr));
    let extension =
        fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../webapp/keeper-extension/src/api/keeper.generated.ts"))
            .unwrap();
    // The extension generator is deterministic; running the repository script also checks its
    // self-contained id/header transform rather than maintaining a second Rust-side copy.
    assert!(extension.starts_with("// Written by scripts/generate-contract.mjs from `twodb types` output. Do not edit.\n"));
    assert!(web.contains("description") && web.contains("request_hash"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_script_in_typescript() {
    let folder = tempfile::tempdir().unwrap();
    let contracts = common::plugins(Kernel::server()).contracts();
    typescript::write(&folder.path().join("types"), &contracts).unwrap();
    let text = fs::read_to_string(folder.path().join("types/example.ts")).unwrap();
    for hidden in ["example.hidden", "Broken"] {
        assert!(!text.contains(hidden), "{hidden} is not for the outside");
    }
    for wanted in ["/** Creates an item. Not twice. */", "/** At most 20 letters. */", "Only for super admins", "\"example.note\": NoteRow"]
    {
        assert!(text.contains(wanted), "{wanted} is not in\n{text}");
    }
    let Ok(tsc) = std::env::var("TSC") else { return eprintln!("skipped: TSC is not set") };
    fs::copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/script.ts"), folder.path().join("script.ts")).unwrap();
    fs::write(folder.path().join("package.json"), r#"{ "type": "module" }"#).unwrap();
    fs::write(folder.path().join("node.d.ts"), "declare const process: { argv: string[] };").unwrap();
    let options = [
        "--noEmit",
        "--strict",
        "--noUncheckedIndexedAccess",
        "--exactOptionalPropertyTypes",
        "--erasableSyntaxOnly",
        "--allowImportingTsExtensions",
        "--target",
        "es2024",
        "--module",
        "esnext",
        "--moduleResolution",
        "bundler",
        "--lib",
        "es2024,dom,dom.iterable,dom.asynciterable",
    ];
    run(Command::new(tsc).args(options).args(["script.ts", "node.d.ts"]).current_dir(folder.path()));

    let s = start(&[]).await;
    let key = s.call(&s.key, "kernel.api_key.create", json!({ "name": "Script" })).await.unwrap();
    let mut node = Command::new("node");
    node.arg(folder.path().join("script.ts")).args([&*s.url, key["key"].as_str().unwrap()]);
    let text = tokio::task::spawn_blocking(move || run(&mut node)).await.unwrap();
    assert!(text.contains("all fine"), "{text}");
}
