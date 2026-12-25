//! Agents in plugins run without asking anybody, so nothing in the server may give them a shell or files: every member would have them.
use std::process::Command;

#[test]
fn the_server_has_no_tools_for_the_machine() {
    let tree = |of: &str| {
        let out = Command::new(env!("CARGO")).args(["tree", "--offline", "--locked", "-e", "normal", "--prefix", "none", "-f", "{p}", "-p", of]).current_dir(env!("CARGO_MANIFEST_DIR")).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    };
    let has = |all: &str, name: &str| all.lines().any(|l| l.split(' ').next() == Some(name));
    // So that a new name of the crate does not make this test useless.
    assert!(has(&tree("decode-acp"), "agent-tools"));
    let server = tree("twodb-server");
    assert!(has(&server, "twodb-kernel"));
    for never in ["agent-tools", "decode-acp", "twodb-holder", "twodb-worker"] {
        assert!(!has(&server, never), "{never} is in the server");
    }
    assert!(!has(&tree("twodb-agent"), "agent-tools"), "a plugin with a chat would bring it");
}
