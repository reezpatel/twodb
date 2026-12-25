//! `decode-acp hold -- program ..` stands between us and a program that we start. It ends the program, with everything that one
//! started, as soon as our side of its input is closed. The system closes it too if we are killed, when nobody else is left to clean up.
use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    fs::{OFlags, fcntl_getfl, fcntl_setfl},
    io::Errno,
    process::{Pid, Signal, WaitId, WaitIdOptions, kill_process_group, waitid},
};
use std::{
    ffi::OsString,
    io::{self, ErrorKind, Write},
    ops::Range,
    os::unix::process::CommandExt,
    path::PathBuf,
    process::{ChildStdin, Command, Stdio},
    time::{Duration, Instant},
};

/// For ending by itself after its input was closed, and again after it was asked to.
const GRACE: Duration = Duration::from_secs(1);
const LOOK: Duration = Duration::from_millis(50);

/// This program, also if a newer one has taken its place on the disk.
pub fn program() -> io::Result<PathBuf> {
    if cfg!(target_os = "linux") { Ok("/proc/self/exe".into()) } else { std::env::current_exe() }
}

/// Gives the exit code.
pub fn hold(mut args: impl Iterator<Item = OsString>) -> u8 {
    let Some(program) = args.next() else { return 2 };
    let mut child = match Command::new(&program).args(args).process_group(0).stdin(Stdio::piped()).spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("{} cannot be started: {e}.", program.display());
            return 127;
        }
    };
    let id = Pid::from_child(&child);
    if let Some(to) = child.stdin.take() {
        pass_on(id, to);
    }
    wait_until(|| ended(id));
    // Its number stays ours until we wait for it below, so these can hit nobody else.
    let _ = kill_process_group(id, Signal::TERM);
    wait_until(|| !runs(id));
    let _ = kill_process_group(id, Signal::KILL);
    child.wait().ok().and_then(|s| s.code()).unwrap_or(1) as u8
}

fn wait_until(done: impl Fn() -> bool) {
    let until = Instant::now() + GRACE;
    while !done() && Instant::now() < until {
        std::thread::sleep(LOOK / 5);
    }
}
/// Looks without taking the exit code.
fn ended(id: Pid) -> bool {
    let seen = waitid(WaitId::Pid(id), WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT);
    !matches!(seen, Ok(None) | Err(Errno::INTR))
}
/// Whether anything of the group still runs.
#[cfg(target_os = "linux")]
fn runs(id: Pid) -> bool {
    let id = id.as_raw_nonzero().get();
    let Ok(all) = std::fs::read_dir("/proc") else { return true };
    all.flatten().filter_map(|e| e.file_name().to_str()?.parse::<i32>().ok()).any(|p| {
        let stat = std::fs::read(format!("/proc/{p}/stat")).unwrap_or_default();
        let stat = String::from_utf8_lossy(&stat);
        // `12 (name) S parent group ..`. The name can contain anything.
        let mut parts = stat.rsplit(')').next().unwrap_or_default().split_whitespace();
        let state = parts.next().unwrap_or_default();
        parts.nth(1).and_then(|g| g.parse().ok()) == Some(id) && !["Z", "X"].contains(&state)
    })
}
/// Here the system does not count programs that have ended.
#[cfg(not(target_os = "linux"))]
fn runs(id: Pid) -> bool {
    !ended(id) || rustix::process::test_kill_process_group(id).is_ok()
}

/// Copies our input to the program until one of the two is gone. Never waits for a program that does not read: it would hide that our
/// side was closed.
fn pass_on(id: Pid, to: ChildStdin) {
    if fcntl_getfl(&to).and_then(|f| fcntl_setfl(&to, f | OFlags::NONBLOCK)).is_err() {
        return;
    }
    let (from, mut to) = (io::stdin(), Some(to));
    let mut buf = vec![0; 64 * 1024];
    let mut rest: Range<usize> = 0..0;
    let mut closed: Option<Instant> = None;
    while !ended(id) && closed.is_none_or(|at| at.elapsed() < GRACE) {
        // Linux tells of the end in any case, a Mac only if it was asked.
        let mut look = vec![PollFd::new(&from, if rest.is_empty() { PollFlags::IN } else { PollFlags::HUP })];
        if let Some(to) = to.as_ref().filter(|_| !rest.is_empty()) {
            look.push(PollFd::new(to, PollFlags::OUT));
        }
        let _ = poll(&mut look, Some(&Timespec { tv_sec: 0, tv_nsec: LOOK.subsec_nanos() as _ }));
        let seen = look[0].revents();
        drop(look);
        if !rest.is_empty() {
            match to.as_mut().map(|to| to.write(&buf[rest.clone()])) {
                Some(Ok(n)) => rest.start += n,
                Some(Err(e)) if [ErrorKind::WouldBlock, ErrorKind::Interrupted].contains(&e.kind()) => {
                    if seen.contains(PollFlags::HUP) {
                        closed.get_or_insert_with(Instant::now);
                    }
                    // `poll` can return at once now.
                    std::thread::sleep(LOOK / 5);
                }
                // It reads no more, but may still work.
                _ => (to, rest) = (None, 0..0),
            }
        } else if !seen.is_empty() {
            // Not through the buffer of `Stdin`, which `poll` knows nothing of.
            match rustix::io::read(&from, &mut buf) {
                Ok(n) if n > 0 => rest = 0..n,
                Err(Errno::INTR | Errno::AGAIN) => {}
                _ => return,
            }
        }
    }
}
