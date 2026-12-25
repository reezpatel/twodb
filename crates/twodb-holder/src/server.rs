use crate::{
    run::Held,
    speak::{About, Piece, Problem, Reply, Request, Start, State, VERSION, read, send},
};
use lexopt::prelude::*;
use rustix::fs::{FlockOperation, flock};
use serde::Serialize;
use std::{
    collections::HashMap,
    ffi::OsString,
    fs, io,
    os::unix::fs::{DirBuilderExt, PermissionsExt},
    path::{Path, PathBuf},
    process::ExitCode,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, BufReader},
    net::{UnixListener, UnixStream},
    signal::unix::{SignalKind, signal},
    sync::Notify,
    task::JoinSet,
};

const HELP: &str = "\
Holds the terminals and background jobs of twodb-worker, which starts it when needed.

twodb-holder --data <folder>

  --data <folder>   its socket, and the runs with their output
  --keep <bytes>    of the output of each run (usual: 10 MB)
  --version, --help";
const KEEP: u64 = 10 << 20;
/// Ended ones, then the oldest are removed.
const MOST_ENDED: usize = 200;
const MOST_RUNNING: usize = 200;
const PIECE: usize = 64 * 1024;
const TIME_LIMIT: Duration = Duration::from_secs(10);

/// The whole program.
pub fn main(args: impl Iterator<Item = OsString>) -> ExitCode {
    let done = options(args).and_then(|o| match o {
        Some((data, keep)) => {
            // Apart from the terminal and the group of whoever started us. This fails only if we are apart already.
            let _ = rustix::process::setsid();
            let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
            rt.block_on(serve(data, keep)).map_err(|e| e.to_string())
        }
        None => Ok(()),
    });
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("twodb-holder: {e}");
            ExitCode::FAILURE
        }
    }
}
fn options(args: impl Iterator<Item = OsString>) -> Result<Option<(PathBuf, u64)>, String> {
    let (mut data, mut keep) = (None, KEEP);
    let mut p = lexopt::Parser::from_args(args.collect::<Vec<_>>());
    let wrong = |e: lexopt::Error| format!("{e}. See --help.");
    while let Some(arg) = p.next().map_err(wrong)? {
        match arg {
            Long("data") => data = Some(PathBuf::from(p.value().map_err(wrong)?)),
            Long("keep") => keep = p.value().and_then(|v| v.parse()).map_err(wrong)?,
            Short('h') | Long("help") => {
                println!("{HELP}");
                return Ok(None);
            }
            Short('V') | Long("version") => {
                println!("twodb-holder {} ({VERSION})", env!("CARGO_PKG_VERSION"));
                return Ok(None);
            }
            other => return Err(wrong(other.unexpected())),
        }
    }
    data.map(|d| Some((d, keep))).ok_or("--data is missing. See --help.".into())
}

struct Holder {
    socket: PathBuf,
    runs: PathBuf,
    keep: u64,
    held: Mutex<HashMap<String, Arc<Held>>>,
    /// No new runs any more.
    leaving: AtomicBool,
    leave: Notify,
}

async fn serve(data: PathBuf, keep: u64) -> io::Result<()> {
    let mut term = signal(SignalKind::terminate())?;
    let mut int = signal(SignalKind::interrupt())?;
    let runs = data.join("runs");
    fs::DirBuilder::new().recursive(true).mode(0o700).create(&runs)?;
    fs::set_permissions(&data, fs::Permissions::from_mode(0o700))?;
    let one = fs::File::create(data.join("lock"))?;
    if flock(&one, FlockOperation::NonBlockingLockExclusive).is_err() {
        // Two were started at the same time. The other one does it.
        return Ok(());
    }
    let socket = data.join("socket");
    let holder = Arc::new(Holder { socket: socket.clone(), held: Mutex::new(load(&runs, keep)?), runs, keep, leaving: false.into(), leave: Notify::new() });
    let _ = fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket)?;
    fs::set_permissions(&socket, fs::Permissions::from_mode(0o600))?;
    let mut tasks = JoinSet::new();
    loop {
        tokio::select! {
            c = listener.accept() => match c {
                Ok((c, _)) => drop(tasks.spawn(holder.clone().connection(c))),
                Err(e) => {
                    // Too many open files. It gets better when somebody goes.
                    eprintln!("No connection: {e}.");
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
            },
            Some(_) = tasks.join_next() => {}
            _ = holder.leave.notified() => break,
            _ = term.recv() => break,
            _ = int.recv() => break,
        }
    }
    // Nobody new, before the next holder can take over.
    holder.leaving.store(true, Relaxed);
    let _ = fs::remove_file(&socket);
    drop(listener);
    let mut ends = JoinSet::new();
    for held in holder.all() {
        ends.spawn(async move { held.stop().await });
    }
    ends.join_all().await;
    // Those who watch still hear how it ended.
    let _ = tokio::time::timeout(Duration::from_millis(500), tasks.join_all()).await;
    Ok(())
}
fn load(runs: &Path, keep: u64) -> io::Result<HashMap<String, Arc<Held>>> {
    let mut all = HashMap::new();
    for e in fs::read_dir(runs)? {
        let e = e?;
        match Held::load(e.path(), keep) {
            Ok(held) => drop(all.insert(held.run().id, Arc::new(held))),
            // We were ended before anything was started in it.
            Err(_) if !e.path().join("run.json").exists() => drop(fs::remove_dir_all(e.path())),
            Err(why) => eprintln!("{} cannot be read: {why}.", e.path().display()),
        }
    }
    Ok(all)
}

impl Holder {
    async fn connection(self: Arc<Self>, c: UnixStream) {
        let (from, mut to) = c.into_split();
        let mut from = BufReader::new(from);
        let Ok(Ok(Some(line))) = tokio::time::timeout(TIME_LIMIT, read(&mut from)).await else { return };
        let done = match serde_json::from_slice(&line) {
            Ok(Request::Watch { id, after }) => {
                let watch = self.watch(&id, after, &mut to);
                // Ends when the other side goes, also if there is no output.
                tokio::select! {
                    r = watch => r,
                    _ = from.read_u8() => return,
                }
            }
            Ok(r) => self.answer(r).await,
            Err(e) => Err(Problem::Wrong(format!("This holder does not understand it: {e}."))),
        };
        let _ = send(&mut to, &done.map_or_else(Reply::Problem, Reply::Ok)).await;
    }
    async fn answer(&self, r: Request) -> Result<serde_json::Value, Problem> {
        fn json(v: impl Serialize) -> Result<serde_json::Value, Problem> {
            serde_json::to_value(v).map_err(|e| Problem::Failed(e.to_string()))
        }
        match r {
            Request::About => json(About { version: VERSION, process: std::process::id(), running: self.running() as u32 }),
            Request::List => {
                let mut all: Vec<_> = self.all().iter().map(|h| h.run()).collect();
                all.sort_by(|a, b| (a.started, &a.id).cmp(&(b.started, &b.id)));
                json(all)
            }
            Request::Start(s) => json(self.start(s)?.run()),
            Request::Watch { .. } => unreachable!(),
            Request::Write { id, data, end } => json(self.get(&id)?.write(&data, end)?),
            Request::Resize { id, size } => json(self.get(&id)?.resize(size)?),
            Request::Stop { id } => json(self.get(&id)?.stop().await),
            Request::Remove { id } => {
                let held = self.get(&id)?;
                held.stop().await;
                self.forget(&held)?;
                json(())
            }
            Request::Leave if self.running() == 0 => {
                // Before the answer, so whoever has it does not come to us once more.
                self.leaving.store(true, Relaxed);
                fs::remove_file(&self.socket)?;
                self.leave.notify_one();
                json(())
            }
            Request::Leave => Err(Problem::Wrong("Something still runs.".into())),
        }
    }

    fn all(&self) -> Vec<Arc<Held>> {
        self.held.lock().unwrap().values().cloned().collect()
    }
    fn running(&self) -> usize {
        self.all().iter().filter(|h| h.run().state == State::Running).count()
    }
    fn get(&self, id: &str) -> Result<Arc<Held>, Problem> {
        self.held.lock().unwrap().get(id).cloned().ok_or(Problem::Missing)
    }
    fn forget(&self, held: &Held) -> io::Result<()> {
        held.delete()?;
        self.held.lock().unwrap().remove(&held.run().id);
        Ok(())
    }
    fn start(&self, s: Start) -> Result<Arc<Held>, Problem> {
        let id = s.id.clone();
        if id.is_empty() || id.len() > 100 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
            return Err(Problem::Wrong("The id must consist of letters and digits.".into()));
        }
        if let Ok(held) = self.get(&id) {
            return Ok(held);
        }
        if self.leaving.load(Relaxed) {
            return Err(Problem::Failed("The holder of terminals and jobs is ending. Nothing was started.".into()));
        }
        if self.running() >= MOST_RUNNING {
            return Err(Problem::Wrong(format!("At most {MOST_RUNNING} jobs and terminals can run at once. Nothing was started.")));
        }
        let mut ended: Vec<_> = self.all().into_iter().filter(|h| h.run().state != State::Running).collect();
        ended.sort_by_key(|h| h.run().started);
        for old in ended.iter().rev().skip(MOST_ENDED - 1) {
            self.forget(old)?;
        }
        let folder = self.runs.join(&id);
        fs::create_dir(&folder)?;
        match Held::start(folder.clone(), self.keep, s) {
            Ok(held) => {
                self.held.lock().unwrap().insert(id, held.clone());
                Ok(held)
            }
            Err(e) => {
                let _ = fs::remove_dir_all(folder);
                Err(e)
            }
        }
    }

    /// Reads from the disk what a slow watcher does not have yet, so nothing piles up for it.
    async fn watch(&self, id: &str, after: u64, to: &mut (impl tokio::io::AsyncWrite + Unpin)) -> Result<serde_json::Value, Problem> {
        let held = self.get(id)?;
        let mut news = held.news();
        let (mut at, mut size) = (after, None);
        loop {
            // Before the output: when it is over, all output is there.
            let now = news.borrow_and_update().clone();
            if now.size != size {
                size = now.size;
                if let Some(size) = size {
                    send(to, &Reply::Piece(Piece::Size(size))).await?;
                }
            }
            loop {
                let next = held.output.lock().unwrap().read(at, PIECE);
                match next {
                    Ok(Some((from, data))) => {
                        at = from + data.len() as u64;
                        send(to, &Reply::Piece(Piece::Output { at: from, data })).await?;
                    }
                    Ok(None) => break,
                    // It was removed.
                    Err(_) if now.state != State::Running => break,
                    Err(e) => return Err(e.into()),
                }
            }
            if now.state != State::Running {
                send(to, &Reply::Piece(Piece::Over { state: now.state })).await?;
                return Ok(().into());
            }
            if news.changed().await.is_err() {
                return Err(Problem::Missing);
            }
        }
    }
}
