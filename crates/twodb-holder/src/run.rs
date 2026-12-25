//! One program with its output. It is the leader of a session of its own, so all that it starts can be found again.
use crate::{
    output::Output,
    speak::{Problem, Run, Size, Start, State},
};
use rustix::{
    fs::{OFlags, fcntl_getfl, fcntl_setfl},
    io::Errno,
    process::{Pid, Signal, WaitId, WaitIdOptions, kill_process_group, waitid},
    pty::{OpenptFlags, grantpt, openpt, ptsname, unlockpt},
    termios::{Winsize, tcsetwinsize},
};
use std::{
    collections::VecDeque,
    ffi::OsStr,
    fs,
    io::{self, Write},
    os::{
        fd::{AsFd, OwnedFd},
        unix::{ffi::OsStrExt, process::CommandExt},
    },
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::unix::AsyncFd,
    signal::unix::{SignalKind, signal},
    sync::{Notify, watch},
    time::{Instant, sleep, sleep_until, timeout_at},
};

/// Between asking and forcing.
const GRACE: Duration = Duration::from_secs(3);
/// After the end of the program, for the rest of its output.
const REST: Duration = Duration::from_millis(500);
/// Input that the program did not read yet.
const MOST_INPUT: usize = 1 << 20;
/// In the environment of each program, with the id of its run.
const MARK: &str = "TWODB_RUN";
const MOST_SHOWN: usize = 4000;
const PIECE: usize = 64 * 1024;

pub struct Held {
    folder: PathBuf,
    run: Mutex<Run>,
    pub output: Mutex<Output>,
    news: watch::Sender<News>,
    input: Mutex<Input>,
    more_input: Notify,
    stop: Notify,
    /// `None` for a job, and as soon as it is over.
    terminal: Mutex<Option<Arc<AsyncFd<OwnedFd>>>>,
}
#[derive(Clone, PartialEq)]
pub struct News {
    pub end: u64,
    pub size: Option<Size>,
    pub state: State,
}
#[derive(Default)]
struct Input {
    waiting: VecDeque<u8>,
    /// Nothing more comes, or nobody reads it.
    over: bool,
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Held {
    /// One from before.
    pub fn load(folder: PathBuf, keep: u64) -> io::Result<Self> {
        let mut run: Run = serde_json::from_slice(&fs::read(folder.join("run.json"))?)?;
        if run.state == State::Running {
            // It is shown as over, so it must be.
            end_leftover(&folder, &run.id);
            run.state = State::Lost { at: now() };
            save(&folder, &run)?;
        }
        let output = Output::open(&folder, keep)?;
        Ok(Self::new(folder, run, output, None, None))
    }
    fn new(folder: PathBuf, run: Run, output: Output, size: Option<Size>, terminal: Option<Arc<AsyncFd<OwnedFd>>>) -> Self {
        let news = watch::Sender::new(News { end: output.end(), size, state: run.state });
        let input = Mutex::new(Input { waiting: VecDeque::new(), over: run.state != State::Running });
        Held { folder, run: Mutex::new(run), output: Mutex::new(output), news, input, more_input: Notify::new(), stop: Notify::new(), terminal: Mutex::new(terminal) }
    }

    /// `folder` is a new one, only for this run.
    pub fn start(folder: PathBuf, keep: u64, s: Start) -> Result<Arc<Self>, Problem> {
        let wrong = |why: String| Problem::Wrong(format!("{why} Nothing was started."));
        if !Path::new(&s.folder).is_dir() {
            return Err(wrong(format!("There is no folder {}.", s.folder)));
        }
        let run = Run {
            id: s.id, terminal: s.terminal.is_some(), folder: s.folder, session: s.session, title: short(s.title), command: short(s.command), started: now(), state: State::Running,
        };
        // First: if we are killed after the start, it is known that there was something.
        save(&folder, &run)?;
        let mut c = Command::new(s.program.first().ok_or_else(|| wrong("The program is missing.".into()))?);
        c.args(&s.program[1..]).current_dir(&run.folder).env_clear().envs(s.env).env(MARK, &run.id);
        let started = |c: &mut Command| c.spawn().map_err(|e| wrong(format!("{} cannot be started: {e}.", s.program[0])));
        let terminal = s.terminal.is_some();
        // SAFETY: only calls to the system, which are allowed between `fork` and `exec`.
        unsafe {
            c.pre_exec(move || {
                rustix::process::setsid()?;
                if terminal {
                    rustix::process::ioctl_tiocsctty(rustix::stdio::stdin())?;
                }
                Ok(())
            })
        };
        // All that can fail comes before the start, so nothing runs that nobody holds.
        let output = Output::open(&folder, keep)?;
        let (child, from, to);
        if let Some(size) = s.terminal {
            let (ours, theirs) = open_terminal(size)?;
            c.stdin(theirs.try_clone()?).stdout(theirs.try_clone()?).stderr(theirs);
            from = Arc::new(ready(ours)?);
            to = from.clone();
            child = started(&mut c)?;
        } else {
            let ((r, theirs), (input, ours)) = (io::pipe()?, io::pipe()?);
            // One pipe for both, so the order stays.
            c.stdin(input).stdout(theirs.try_clone()?).stderr(theirs);
            (from, to) = (Arc::new(ready(r.into())?), Arc::new(ready(ours.into())?));
            child = started(&mut c)?;
        }
        // Otherwise our copies of their ends would keep the pipes open.
        drop(c);
        let _ = fs::write(folder.join("process"), child.id().to_string());
        #[cfg(not(target_os = "linux"))]
        let _ = fs::write(folder.join("began"), began(child.id() as i32));
        let held = Arc::new(Self::new(folder, run, output, s.terminal, terminal.then(|| from.clone())));
        tokio::spawn(held.clone().keep_writing(to));
        tokio::spawn(held.clone().hold(child, from));
        Ok(held)
    }

    pub fn run(&self) -> Run {
        lock(&self.run).clone()
    }
    pub fn news(&self) -> watch::Receiver<News> {
        self.news.subscribe()
    }
    pub fn write(&self, data: &[u8], end: bool) -> Result<(), Problem> {
        let mut input = lock(&self.input);
        if input.over {
            return Err(Problem::Wrong("It takes no input any more.".into()));
        }
        if end && self.run().terminal {
            return Err(Problem::Wrong("The input of a terminal cannot be closed.".into()));
        }
        if input.waiting.len() + data.len() > MOST_INPUT {
            return Err(Problem::Wrong("It does not read its input. Nothing was written.".into()));
        }
        input.waiting.extend(data);
        input.over = end;
        self.more_input.notify_one();
        Ok(())
    }
    pub fn resize(&self, size: Size) -> Result<(), Problem> {
        if !self.run().terminal {
            return Err(Problem::Wrong("This is not a terminal.".into()));
        }
        if let Some(t) = &*lock(&self.terminal) {
            tcsetwinsize(t.get_ref(), window(size)).map_err(io::Error::from)?;
            self.news.send_if_modified(|n| std::mem::replace(&mut n.size, Some(size)) != Some(size));
        }
        Ok(())
    }
    /// Returns when it has ended.
    pub async fn stop(&self) {
        self.stop.notify_one();
        let _ = self.news().wait_for(|n| n.state != State::Running).await;
    }
    /// Only after `stop`.
    pub fn delete(&self) -> io::Result<()> {
        fs::remove_dir_all(&self.folder)
    }

    async fn keep_writing(self: Arc<Self>, to: Arc<AsyncFd<OwnedFd>>) {
        loop {
            let (piece, over) = {
                let input = lock(&self.input);
                (input.waiting.iter().take(PIECE).copied().collect::<Vec<_>>(), input.over)
            };
            if piece.is_empty() {
                if over {
                    return;
                }
                self.more_input.notified().await;
                continue;
            }
            let Ok(mut ready) = to.writable().await else { return };
            match ready.try_io(|to| Ok(rustix::io::write(to, &piece)?)) {
                Ok(Ok(n)) => {
                    let mut input = lock(&self.input);
                    // It can have ended meanwhile, and then this is empty.
                    let n = n.min(input.waiting.len());
                    input.waiting.drain(..n);
                },
                Ok(Err(e)) if e.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => {}
                // It reads no more. `hold` still has a terminal.
                Ok(Err(_)) => {
                    *lock(&self.input) = Input { waiting: VecDeque::new(), over: true };
                    return;
                }
            }
        }
    }

    async fn hold(self: Arc<Self>, mut child: Child, from: Arc<AsyncFd<OwnedFd>>) {
        let id = Pid::from_child(&child);
        let terminal = self.run().terminal;
        let mut ended = signal(SignalKind::child()).ok();
        let mut from = Some(from);
        let (mut force, mut stopped) = (None, false);
        while !has_ended(id) {
            tokio::select! {
                _ = self.pass_on(&mut from) => {}
                // Also without a signal, e.g. for one that came before we listened.
                _ = async { match &mut ended { Some(s) => drop(s.recv().await), None => std::future::pending().await } } => {}
                _ = sleep(Duration::from_secs(1)) => {}
                _ = self.stop.notified(), if !stopped => {
                    stopped = true;
                    // Shells do not listen to TERM.
                    signal_all(id, if terminal { Signal::HUP } else { Signal::TERM });
                    force = Some(Instant::now() + GRACE);
                }
                _ = sleep_until(force.unwrap_or_else(Instant::now)), if force.is_some() => {
                    signal_all(id, Signal::KILL);
                    force = Some(Instant::now() + GRACE);
                }
            }
        }
        // What was written last may still be on its way, e.g. through `tee`.
        self.rest(&mut from, REST).await;
        // As in every terminal, what was started with `nohup` goes on after `exit`.
        if (stopped || !terminal) && others(id) {
            signal_all(id, Signal::TERM);
            let until = Instant::now() + GRACE;
            while others(id) && Instant::now() < until {
                let next = Instant::now() + Duration::from_millis(30);
                self.rest(&mut from, Duration::from_millis(30)).await;
                sleep_until(next).await;
            }
            signal_all(id, Signal::KILL);
            self.rest(&mut from, REST).await;
        }
        // Only now, so that its number was still ours until here.
        let code = child.wait().ok().and_then(|s| s.code());
        *lock(&self.terminal) = None;
        lock(&self.output).close();
        *lock(&self.input) = Input { waiting: VecDeque::new(), over: true };
        self.more_input.notify_one();
        let run = {
            let mut run = lock(&self.run);
            run.state = State::Ended { at: now(), code };
            run.clone()
        };
        if let Err(e) = save(&self.folder, &run) {
            eprintln!("The end of {} cannot be saved: {e}.", run.id);
        }
        self.news.send_modify(|n| n.state = run.state);
    }
    /// Until its end, but not for longer: somebody else may still have it open.
    async fn rest(&self, from: &mut Option<Arc<AsyncFd<OwnedFd>>>, time: Duration) {
        let until = Instant::now() + time;
        while from.is_some() && Instant::now() < until && timeout_at(until, self.pass_on(from)).await.is_ok() {}
    }
    /// One piece from the program into the output. Never returns after the end.
    async fn pass_on(&self, from: &mut Option<Arc<AsyncFd<OwnedFd>>>) {
        let Some(f) = from else { return std::future::pending().await };
        let mut data = vec![0; PIECE];
        let got = match f.readable().await {
            Ok(mut ready) => match ready.try_io(|f| Ok(rustix::io::read(f, &mut data)?)) {
                Err(_) => return,
                Ok(Err(e)) if e.kind() == io::ErrorKind::Interrupted => return,
                Ok(got) => got,
            },
            Err(e) => Err(e),
        };
        match got {
            Ok(n) if n > 0 => {
                let end = {
                    let mut o = lock(&self.output);
                    if let Err(e) = o.add(&data[..n]) {
                        eprintln!("Output cannot be saved: {e}.");
                    }
                    o.end()
                };
                self.news.send_modify(|n| n.end = end);
            }
            // A terminal ends with an error.
            _ => *from = None,
        }
    }
}

/// Only for showing it.
fn short(text: String) -> String {
    if text.len() <= MOST_SHOWN { text } else { format!("{}..", &text[..text.floor_char_boundary(MOST_SHOWN)]) }
}
fn save(folder: &Path, run: &Run) -> io::Result<()> {
    let new = folder.join("run.new");
    let mut f = fs::File::create(&new)?;
    f.write_all(&serde_json::to_vec(run)?)?;
    f.sync_all()?;
    fs::rename(new, folder.join("run.json"))
}

fn window(size: Size) -> Winsize {
    Winsize { ws_col: size.columns.max(1), ws_row: size.rows.max(1), ws_xpixel: 0, ws_ypixel: 0 }
}
/// Our side and the one of the program.
fn open_terminal(size: Size) -> io::Result<(OwnedFd, OwnedFd)> {
    let ours = openpt(OpenptFlags::RDWR | OpenptFlags::NOCTTY)?;
    rustix::io::fcntl_setfd(&ours, rustix::io::FdFlags::CLOEXEC)?;
    grantpt(&ours)?;
    unlockpt(&ours)?;
    let name = ptsname(&ours, vec![])?;
    let theirs = rustix::fs::open(Path::new(OsStr::from_bytes(name.as_bytes())), OFlags::RDWR | OFlags::NOCTTY | OFlags::CLOEXEC, rustix::fs::Mode::empty())?;
    tcsetwinsize(&ours, window(size))?;
    Ok((ours, theirs))
}
fn ready(fd: OwnedFd) -> io::Result<AsyncFd<OwnedFd>> {
    fcntl_setfl(fd.as_fd(), fcntl_getfl(&fd)? | OFlags::NONBLOCK)?;
    // SAFETY: an `OwnedFd` stays the same and open until it is dropped, and nobody gets it by `&mut`.
    Ok(unsafe { AsyncFd::register(fd) }?)
}

/// Looks without taking the exit code.
fn has_ended(id: Pid) -> bool {
    let seen = waitid(WaitId::Pid(id), WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT);
    !matches!(seen, Ok(None) | Err(Errno::INTR))
}
/// The group of the program, and the groups that it made, e.g. those of a shell in a terminal.
fn signal_all(id: Pid, signal: Signal) {
    let _ = kill_process_group(id, signal);
    for group in groups(id).into_iter().filter_map(Pid::from_raw).filter(|g| *g != id) {
        let _ = kill_process_group(group, signal);
    }
}
fn others(id: Pid) -> bool {
    !groups(id).is_empty()
}
/// Of a holder that was ended by force. The number could belong to somebody else by now, so the mark has to be there too.
fn end_leftover(folder: &Path, run: &str) {
    let Some(id) = fs::read_to_string(folder.join("process")).ok().and_then(|p| Pid::from_raw(p.parse().ok()?)) else { return };
    let mark = format!("{MARK}={run}");
    let all = members(id);
    #[cfg(target_os = "linux")]
    let ours = |p| has(p, &mark);
    // Here nobody can see the environment of programs that belong to the system, so one with the mark is enough for its session. So is
    // the time when the first one began.
    #[cfg(not(target_os = "linux"))]
    let ours = {
        let first = began(id.as_raw_nonzero().get());
        let same = !first.is_empty() && fs::read_to_string(folder.join("began")).is_ok_and(|t| t == first);
        let ours = same || all.iter().any(|m| has(m.0, &mark));
        move |_: i32| ours
    };
    for (p, _) in all {
        if ours(p)
            && let Some(p) = Pid::from_raw(p)
        {
            let _ = rustix::process::kill_process(p, Signal::KILL);
        }
    }
}
fn groups(session: Pid) -> std::collections::BTreeSet<i32> {
    members(session).into_iter().map(|m| m.1).collect()
}
/// Whether this is in the environment of the program.
#[cfg(target_os = "linux")]
fn has(p: i32, mark: &str) -> bool {
    fs::read(format!("/proc/{p}/environ")).is_ok_and(|e| e.split(|b| *b == 0).any(|v| v == mark.as_bytes()))
}
#[cfg(not(target_os = "linux"))]
fn has(p: i32, mark: &str) -> bool {
    ps(&["-wwE", "-o", "command=", "-p", &p.to_string()]).split_whitespace().any(|v| v == mark)
}
#[cfg(not(target_os = "linux"))]
fn ps(args: &[&str]) -> String {
    let o = std::process::Command::new("/bin/ps").args(args).envs([("LC_ALL", "C"), ("TZ", "UTC")]).stdin(std::process::Stdio::null()).output();
    o.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
}
#[cfg(not(target_os = "linux"))]
fn began(p: i32) -> String {
    ps(&["-o", "lstart=", "-p", &p.to_string()])
}
#[cfg(not(target_os = "linux"))]
fn members(session: Pid) -> Vec<(i32, i32)> {
    let text = ps(&["-axo", "pid=,pgid=,stat="]);
    let of = |l: &str| {
        let parts: Vec<_> = l.split_whitespace().collect();
        let [p, group, state] = parts[..] else { return None };
        let p: i32 = p.parse().ok()?;
        let its = rustix::process::getsid(Pid::from_raw(p)).ok()?;
        (its == session && !state.starts_with('Z')).then_some((p, group.parse().ok()?))
    };
    text.lines().filter_map(of).collect()
}
/// What runs in this session, each with its group.
#[cfg(target_os = "linux")]
fn members(session: Pid) -> Vec<(i32, i32)> {
    let session = session.as_raw_nonzero().get();
    let Ok(all) = fs::read_dir("/proc") else { return vec![] };
    let of = |p: i32| {
        let stat = fs::read(format!("/proc/{p}/stat")).ok()?;
        let stat = String::from_utf8_lossy(&stat).into_owned();
        // `12 (name) S parent group session ..`. The name can contain anything.
        let parts: Vec<_> = stat.rsplit(')').next()?.split_whitespace().take(4).collect();
        let [state, _, group, its] = parts[..] else { return None };
        (its.parse() == Ok(session) && !["Z", "X"].contains(&state)).then_some((p, group.parse().ok()?))
    };
    all.flatten().filter_map(|e| of(e.file_name().to_str()?.parse().ok()?)).collect()
}
