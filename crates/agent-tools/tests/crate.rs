mod common;
use common::*;
use std::process::Command;

/// Commands and files of the computer have no place in the server.
#[test]
fn not_in_the_server() {
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
    let args = ["tree", "-p", "twodb-server", "-e", "all", "--prefix", "none", "--offline", "--all-features"];
    let out = match Command::new(cargo).args(args).current_dir(folder).output() {
        Ok(o) => o,
        Err(e) => return eprintln!("skipped, as cargo is missing: {e}"),
    };
    let tree = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    has(&tree, "twodb-server v");
    lacks(&tree, "agent-tools");
}

#[test]
fn descriptions() {
    let (on, off) = (bench(), bench_with(|s| s.commands = false));
    for t in on.tools.all().iter().chain(&off.tools.all()) {
        let i = t.info();
        assert_eq!(i, t.info());
        assert!(i.input["type"] == "object" && !i.description.is_empty());
        for r in i.input["required"].as_array().unwrap() {
            assert!(i.input["properties"][r.as_str().unwrap()].is_object(), "{r}");
        }
        assert_eq!(t.reads_only(), !["edit", "write", "shell"].contains(&&i.name[..]));
    }
}
