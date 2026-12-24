//! Runs commands. A command gets a process group of its own, and nothing of this group is left when the tool returns.
use crate::{Inner, go_on, place::For, text};
use agent_core::{Checked, Output, ToolCx};
use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    fs::FileType,
    io::Errno,
    process::{Pid, Signal, WaitId, WaitIdOptions, kill_process_group, waitid},
};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::VecDeque,
    fs::File,
    io::{self, PipeReader, Read, Write},
    os::unix::process::{CommandExt, ExitStatusExt},
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;

const USUAL: u64 = 120;
const LONGEST: u64 = 600;
/// Between asking a program to stop and forcing it.
const GRACE: Duration = Duration::from_secs(2);
/// After the end of the command, for the rest of the output.
const REST: Duration = Duration::from_millis(500);
const LOOK: Duration = Duration::from_millis(30);

#[derive(Deserialize)]
struct Input {
    command: String,
    timeout: Option<u64>,
    folder: Option<String>,
}

pub fn shell(t: &Inner, cx: &ToolCx, input: Value) -> Result<Output, String> {
    let i: Input = text::input(input)?;
    let folder = match &i.folder {
        None => t.places.root.clone(),
        Some(f) => {
            let spot = t.places.find(f, &cx.session, For::Reading)?;
            if spot.kind() != Some(FileType::Directory) {
                return Err(format!("There is no folder {f}. Nothing was run."));
            }
            spot.path
        }
    };
    let limit = Duration::from_secs(i.timeout.unwrap_or(USUAL).clamp(1, LONGEST));
    let mut kept = Kept::new(Some((t, cx)));
    let ran = run(t, &folder, &i.command, limit, &cx.cancel, &mut |b| kept.add(b))?;
    let mut out = text::plain(&kept.finish());
    if !out.is_empty() && !out.ends_with('\n') {
        out.push('\n');
    }
    let how = match ran.end {
        End::Exit(s) => match (s.code(), s.signal()) {
            (Some(0), _) if out.is_empty() => "No output. Exit code 0.".into(),
            (Some(code), _) => format!("Exit code {code}."),
            (None, signal) => format!("Ended by signal {}.", signal.unwrap_or_default()),
        },
        End::TimeOver => format!("Stopped, because it was not finished after {} seconds.", limit.as_secs()),
        End::Cancelled => "Cancelled. It was stopped.".into(),
    };
    let left = if ran.left { " Programs it left in the background were stopped." } else { "" };
    let outside = if ran.outside { " A program that it started apart (e.g. with `setsid`) still runs, and was not stopped." } else { "" };
    out.push_str(&format!("[{how}{left}{outside}]"));
    Ok(Output { failed: !matches!(ran.end, End::Exit(s) if s.success()), ..Output::text(out) })
}

/// For a poke: `None` if the command did not end with 0.
pub async fn check(t: Arc<Inner>, session: &str, command: &str, cancel: CancellationToken) -> Option<Checked> {
    let cx = ToolCx { session: session.into(), call: String::new(), cancel, progress: Arc::new(|_| {}) };
    let done = crate::blocking(t, cx, Value::String(command.into()), |t, cx, command| {
        let mut kept = Kept::new(None);
        let ran = run(t, &t.places.root, command.as_str().unwrap_or_default(), Duration::from_secs(USUAL), &cx.cancel, &mut |b| kept.add(b))?;
        let ok = matches!(ran.end, End::Exit(s) if s.success());
        Ok(ok.then(|| Checked { output: text::end(&text::plain(&kept.finish()), 4000).to_owned() }))
    });
    done.await.ok().flatten()
}

enum End {
    Exit(ExitStatus),
    TimeOver,
    Cancelled,
}
struct Ran {
    end: End,
    /// Something was still running in the background.
    left: bool,
    /// Something outside of the group still has our pipe.
    outside: bool,
}

fn run(t: &Inner, folder: &Path, command: &str, limit: Duration, cancel: &CancellationToken, out: &mut dyn FnMut(&[u8])) -> Result<Ran, String> {
    go_on(cancel)?;
    let (group, mut pipe) = start(t, folder, command).map_err(|e| format!("The command could not be started: {e}. Nothing was run."))?;
    let until = Instant::now() + limit;
    let mut open = true;
    let stopped = loop {
        open = open && pass_on(&mut pipe, out);
        if group.ended() {
            break None;
        }
        if cancel.is_cancelled() {
            break Some(End::Cancelled);
        }
        if Instant::now() >= until {
            break Some(End::TimeOver);
        }
        if !open {
            std::thread::sleep(LOOK);
        }
    };
    if stopped.is_none() {
        // What was written last may still be on its way, e.g. through `tee`.
        let until = Instant::now() + REST;
        while open && Instant::now() < until && !cancel.is_cancelled() {
            open = pass_on(&mut pipe, out);
        }
    }
    let left = stopped.is_none() && group.others();
    let status = group.stop(&mut || {
        open = open && pass_on(&mut pipe, out);
        if !open {
            std::thread::sleep(LOOK);
        }
    });
    // What is still in the pipe, but not for long: somebody outside of the group may still write.
    let until = Instant::now() + REST / 2;
    while Instant::now() < until {
        if !open {
            break;
        }
        open = pass_on(&mut pipe, out);
    }
    let end = match (stopped, status) {
        (Some(s), _) => s,
        (None, Some(s)) => End::Exit(s),
        (None, None) => return Err("The command ended, but it is not known how.".into()),
    };
    Ok(Ran { end, left, outside: open })
}

fn start(t: &Inner, folder: &Path, command: &str) -> io::Result<(Group, PipeReader)> {
    let try_with = |shell: &str, option: &str| {
        // One pipe for both, so the order stays.
        let (r, w) = io::pipe()?;
        let mut c = Command::new(shell);
        c.args([option, "--", command]).current_dir(folder).process_group(0);
        c.stdin(Stdio::null()).stdout(w.try_clone()?).stderr(w);
        // Nobody can turn pages or type a password.
        c.envs([("PAGER", "cat"), ("GIT_PAGER", "cat"), ("GIT_TERMINAL_PROMPT", "0"), ("TERM", "dumb")]);
        for name in &t.remove_env {
            c.env_remove(name);
        }
        let child = c.spawn()?;
        io::Result::Ok((Group { id: Pid::from_child(&child), child, done: false }, r))
    };
    match try_with("bash", "-lc") {
        Err(e) if e.kind() == io::ErrorKind::NotFound => try_with("sh", "-c"),
        r => r,
    }
}

fn ready(pipe: &PipeReader, wait: Duration) -> bool {
    let wait = Timespec { tv_sec: 0, tv_nsec: wait.subsec_nanos() as _ };
    matches!(poll(&mut [PollFd::new(pipe, PollFlags::IN)], Some(&wait)), Ok(n) if n > 0)
}
/// Waits a moment for output. `false`: nobody can write any more.
fn pass_on(pipe: &mut PipeReader, out: &mut dyn FnMut(&[u8])) -> bool {
    if !ready(pipe, LOOK) {
        // Also a chance to show what was held back.
        out(&[]);
        return true;
    }
    let mut buf = [0; 64 * 1024];
    match pipe.read(&mut buf) {
        Ok(0) => false,
        Ok(n) => {
            out(&buf[..n]);
            true
        }
        Err(e) => e.kind() == io::ErrorKind::Interrupted,
    }
}

/// A program and all it started, except what made a group of its own.
///
/// The number of the group belongs to us only as long as its first process was not waited for: after that, the system may give it to
/// somebody else. So this is the very last step, and no signal is sent after it.
struct Group {
    id: Pid,
    child: Child,
    done: bool,
}
impl Group {
    /// Looks without taking the exit code.
    fn ended(&self) -> bool {
        match waitid(WaitId::Pid(self.id), WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT) {
            Ok(s) => s.is_some(),
            Err(e) => e != Errno::INTR,
        }
    }
    /// `false`: something else in this program has waited for it, so the number may belong to somebody else.
    fn ours(&self) -> bool {
        let seen = waitid(WaitId::Pid(self.id), WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT);
        !matches!(seen, Err(Errno::CHILD))
    }
    fn signal(&self, s: Signal) {
        // 1 would mean every process there is.
        if !self.done && self.ours() && self.id.as_raw_nonzero().get() > 1 {
            let _ = kill_process_group(self.id, s);
        }
    }
    /// Whether anything but the first process still runs in the group.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn others(&self) -> bool {
        let id = self.id.as_raw_nonzero().get();
        let Ok(all) = std::fs::read_dir("/proc") else { return true };
        all.flatten().filter_map(|e| e.file_name().to_str()?.parse::<i32>().ok()).filter(|p| *p != id).any(|p| {
            let Ok(stat) = std::fs::read(format!("/proc/{p}/stat")) else { return false };
            let stat = String::from_utf8_lossy(&stat);
            // `12 (name) S parent group ..`. The name can contain anything.
            let mut parts = stat.rsplit(')').next().unwrap_or_default().split_whitespace();
            let state = parts.next().unwrap_or_default();
            parts.nth(1).and_then(|g| g.parse().ok()) == Some(id) && !["Z", "X"].contains(&state)
        })
    }
    /// The system does not count programs that have ended.
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    fn others(&self) -> bool {
        rustix::process::test_kill_process_group(self.id).is_ok()
    }
    fn runs(&self) -> bool {
        !self.ended() || self.others()
    }
    /// Stops whatever still runs, first kindly. `wait` waits a moment.
    fn stop(mut self, wait: &mut dyn FnMut()) -> Option<ExitStatus> {
        if self.runs() {
            self.signal(Signal::TERM);
            let until = Instant::now() + GRACE;
            while self.runs() && Instant::now() < until {
                wait();
            }
        }
        // Always, as something could have been missed.
        self.signal(Signal::KILL);
        let until = Instant::now() + GRACE;
        while self.runs() && Instant::now() < until {
            wait();
            self.signal(Signal::KILL);
        }
        if !self.ended() {
            return None;
        }
        self.done = true;
        self.child.wait().ok()
    }
}
/// Also if something in between panics.
impl Drop for Group {
    fn drop(&mut self) {
        self.signal(Signal::KILL);
        if !self.done {
            self.done = true;
            let _ = self.child.try_wait();
        }
    }
}

/// The start and the end of the output. All of it goes into a file as soon as it is too long.
struct Kept<'a> {
    /// Without it, there is neither a file nor progress.
    to: Option<(&'a Inner, &'a ToolCx)>,
    first: Vec<u8>,
    last: VecDeque<u8>,
    total: u64,
    file: Option<Result<(File, PathBuf), String>>,
    /// Not shown yet.
    waiting: Vec<u8>,
    shown: Instant,
}
impl<'a> Kept<'a> {
    /// Enough for all characters that fit into a result.
    const EACH: usize = 4 * text::LIMIT;
    const MAX_FILE: u64 = 200_000_000;
    const PAUSE: Duration = Duration::from_millis(100);
    const MAX_WAITING: usize = 32 * 1024;

    fn new(to: Option<(&'a Inner, &'a ToolCx)>) -> Self {
        Kept { to, first: vec![], last: VecDeque::new(), total: 0, file: None, waiting: vec![], shown: Instant::now() }
    }
    fn add(&mut self, b: &[u8]) {
        if !b.is_empty() {
            if self.total + b.len() as u64 > Self::EACH as u64 {
                self.open();
            }
            let room = (Self::MAX_FILE.saturating_sub(self.total) as usize).min(b.len());
            self.write(&b[..room]);
            self.total += b.len() as u64;
            let n = b.len().min(Self::EACH - self.first.len());
            self.first.extend_from_slice(&b[..n]);
            self.last.extend(b);
            self.last.drain(..self.last.len().saturating_sub(Self::EACH));
            self.waiting.extend_from_slice(b);
        }
        self.show(false);
    }
    fn show(&mut self, all: bool) {
        let Some((_, cx)) = self.to else { return self.waiting.clear() };
        if self.waiting.is_empty() || (!all && self.shown.elapsed() < Self::PAUSE) {
            // Never more than somebody can read.
            self.waiting.drain(..self.waiting.len().saturating_sub(Self::MAX_WAITING));
            return;
        }
        self.waiting.drain(..self.waiting.len().saturating_sub(Self::MAX_WAITING));
        // The last character may have only half arrived.
        let cut = match std::str::from_utf8(&self.waiting) {
            Err(e) if !all && e.error_len().is_none() => e.valid_up_to(),
            _ => self.waiting.len(),
        };
        let rest = self.waiting.split_off(cut);
        let now = std::mem::replace(&mut self.waiting, rest);
        if !now.is_empty() {
            (cx.progress)(String::from_utf8_lossy(&now).into_owned());
            self.shown = Instant::now();
        }
    }
    /// Everything until now is still in `first`.
    fn open(&mut self) {
        let Some((t, cx)) = self.to.filter(|_| self.file.is_none()) else { return };
        self.file = Some(t.new_output(&cx.session, &cx.call).map_err(|e| e.to_string()));
        let first = std::mem::take(&mut self.first);
        self.write(&first);
        self.first = first;
    }
    fn write(&mut self, b: &[u8]) {
        if let Some(Ok((f, _))) = &mut self.file
            && let Err(e) = f.write_all(b)
        {
            self.file = Some(Err(e.to_string()));
        }
    }
    fn finish(&mut self) -> String {
        self.show(true);
        let first = String::from_utf8_lossy(&self.first).into_owned();
        if self.total <= Self::EACH as u64 && first.chars().count() <= text::LIMIT - 300 {
            return first;
        }
        self.open();
        let last = String::from_utf8_lossy(self.last.make_contiguous()).into_owned();
        let place = match &self.file {
            Some(Ok((_, p))) if self.total > Self::MAX_FILE => format!("The first {} MB are in {}", Self::MAX_FILE / 1_000_000, p.display()),
            Some(Ok((_, p))) => format!("All of it is in {}", p.display()),
            Some(Err(e)) => format!("It could not be saved: {e}"),
            None => "It was not saved".into(),
        };
        text::middle_out(&first, &last, &format!("[Here a part was left out. The output has {} bytes. {place}.]", self.total))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// After somebody else waited for the program, its number is not ours any more.
    #[test]
    fn no_signal_to_a_number_of_others() {
        let mut leader = Command::new("sh").args(["-c", "sleep 30 >/dev/null 2>&1 & echo $!"]).process_group(0).stdout(Stdio::piped()).spawn().unwrap();
        let id = Pid::from_child(&leader);
        let mut left = String::new();
        leader.stdout.take().unwrap().read_to_string(&mut left).unwrap();
        leader.wait().unwrap();
        drop(Group { id, child: leader, done: false });
        std::thread::sleep(Duration::from_millis(100));
        let left = Pid::from_raw(left.trim().parse().unwrap()).unwrap();
        // It is our own `sleep`, which would be gone by now.
        assert!(rustix::process::kill_process(left, Signal::KILL).is_ok());
    }
}
