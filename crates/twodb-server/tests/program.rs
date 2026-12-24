//! The program itself, as Docker runs it.
use std::{
    io::{BufRead, BufReader},
    net::TcpListener,
    path::Path,
    process::{Child, Command, Output, Stdio},
};

fn twodb(folder: &Path, port: u16) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_twodb"));
    c.env_clear().env("TWODB_DATA_DIR", folder).env("TWODB_LISTEN", format!("127.0.0.1:{port}"));
    c.env("TWODB_PUBLIC_URL", format!("http://localhost:{port}")).env("TWODB_MASTER_KEY", "ab".repeat(32));
    c
}
/// Does not outlive a test that fails.
struct Running(Child);
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
    }
}
fn text(o: Output) -> (bool, String) {
    (o.status.success(), String::from_utf8(o.stdout).unwrap() + &String::from_utf8(o.stderr).unwrap())
}

#[test]
#[cfg(unix)]
fn start_look_and_stop() {
    let folder = tempfile::tempdir().unwrap();
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let run = |args: &[&str]| text(twodb(folder.path(), port).args(args).output().unwrap());

    let (ok, e) = text(twodb(folder.path(), port).env_remove("TWODB_MASTER_KEY").env("TWODB_BEHIND_PROXY", "yes").output().unwrap());
    assert!(!ok && e.contains("- TWODB_MASTER_KEY is missing") && e.contains("- TWODB_BEHIND_PROXY: "), "{e}");
    assert!(!run(&["health"]).0, "nothing runs yet");
    assert!(run(&["nonsense"]).1.contains("twodb admin <command>"));

    let mut server = Running(twodb(folder.path(), port).stdout(Stdio::piped()).spawn().unwrap());
    let mut log = BufReader::new(server.0.stdout.take().unwrap()).lines().map(Result::unwrap);
    let engage = log.find(|l| l.contains("engage is missing on this server")).expect("why Engage is not there");
    assert!(engage.contains("TWODB_S3_ENDPOINT"), "{engage}");
    let setup = log.find(|l| l.contains("setup code")).expect("the setup code");
    assert!(setup.contains(&format!("http://localhost:{port}")), "{setup}");
    assert_eq!(run(&["health"]), (true, String::new()));
    let (ok, e) = text(twodb(folder.path(), 1).output().unwrap());
    assert!(!ok && e.contains("another server"), "{e}");
    let file = folder.path().join("env");
    std::fs::write(&file, format!("# x\n\nTWODB_DATA_DIR = '{}'\nTWODB_LISTEN=1\nOIDC_NAME=Pocket (ID)\n", folder.path().display())).unwrap();
    let with_file = |c: &mut Command| text(c.args(["--env", file.to_str().unwrap(), "admin", "users"]).output().unwrap());
    assert_eq!(with_file(twodb(folder.path(), port).env_remove("TWODB_DATA_DIR")), (true, "There are no users yet.\n".into()));
    assert!(!with_file(twodb(Path::new("/nowhere"), port).env("X", "")).0, "the environment wins");
    assert!(run(&["--env", "/nowhere"]).1.contains("/nowhere"));
    assert!(run(&["restored"]).1.contains("another server"));
    // Also while the server runs.
    assert_eq!(run(&["admin", "users"]), (true, "There are no users yet.\n".into()));

    assert!(Command::new("kill").arg(server.0.id().to_string()).status().unwrap().success());
    assert!(server.0.wait().unwrap().success());
    assert!(log.last().unwrap().contains("stopped"));

    assert_eq!(run(&["restored"]).1.split_once('.').unwrap().0, "0 workspaces");
    let types = folder.path().join("types");
    assert_eq!(run(&["types", types.to_str().unwrap()]), (true, String::new()));
    assert!(std::fs::read_to_string(types.join("kernel.ts")).unwrap().contains("\"kernel.me\""));
}
