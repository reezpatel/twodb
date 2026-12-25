//! `decode-acp hold` alone.
mod common;
use common::*;
use std::{io::{Read, Write}, process::{Child, Command, Stdio}, time::{Duration, Instant}};

fn hold(script: &str) -> Child {
    Command::new(PROGRAM).args(["hold", "--", "sh", "-c", script]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap()
}
fn output(mut c: Child) -> String {
    let mut out = String::new();
    c.stdout.take().unwrap().read_to_string(&mut out).unwrap();
    out
}

#[test]
fn passes_everything_on() {
    let mut c = hold("cat; echo end; exit 7");
    let mut to = c.stdin.take().unwrap();
    let text = "0123456789abcde\n".repeat(100_000);
    let sent = text.clone();
    let write = std::thread::spawn(move || to.write_all(sent.as_bytes()).unwrap());
    let mut out = String::new();
    c.stdout.take().unwrap().read_to_string(&mut out).unwrap();
    write.join().unwrap();
    assert!(out == text + "end\n");
    assert_eq!(c.wait().unwrap().code(), Some(7));
}

#[test]
fn ends_with_its_program() {
    // Our side stays open.
    let mut c = hold("sleep 60 >/dev/null 2>&1 & echo $!; exit 3");
    let _to = c.stdin.take();
    let start = Instant::now();
    let status = wait_for(|| c.try_wait().unwrap());
    assert!(status.code() == Some(3) && start.elapsed() < Duration::from_secs(3), "{status}, {:?}", start.elapsed());
    let left = output(c);
    assert!(!runs(&left));
}

#[test]
fn a_program_that_never_reads() {
    let mut c = hold("trap '' TERM; echo $$; while :; do sleep 0.1; done");
    let mut to = c.stdin.take().unwrap();
    // Fills all pipes.
    rustix::fs::fcntl_setfl(&to, rustix::fs::OFlags::NONBLOCK).unwrap();
    let until = Instant::now() + Duration::from_secs(1);
    while Instant::now() < until {
        let _ = to.write(&[b'x'; 4096]);
    }
    let start = Instant::now();
    drop(to);
    wait_for(|| c.try_wait().unwrap());
    assert!(start.elapsed() < Duration::from_secs(4), "{:?}", start.elapsed());
    assert!(!runs(&output(c)));
}

#[test]
fn a_program_that_closes_its_input_goes_on() {
    let mut c = hold("exec 0<&-; echo ready; sleep 1; echo worked");
    let mut to = c.stdin.take().unwrap();
    std::thread::sleep(Duration::from_millis(300));
    let _ = to.write_all(b"x");
    std::thread::sleep(Duration::from_millis(200));
    let _ = to.write_all(b"y");
    assert_eq!(output(c), "ready\nworked\n");
    drop(to);
}

#[test]
fn a_program_that_is_not_there() {
    let out = Command::new(PROGRAM).args(["hold", "--", "no-such-program"]).stdin(Stdio::null()).output().unwrap();
    assert_eq!(out.status.code(), Some(127));
    assert!(String::from_utf8_lossy(&out.stderr).contains("no-such-program cannot be started"));
}
