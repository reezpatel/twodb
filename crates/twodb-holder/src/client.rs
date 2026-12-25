use crate::speak::{About, Piece, Problem, Reply, Request, Run, Size, Start, VERSION, read, send};
use serde::de::DeserializeOwned;
use std::{
    fs,
    io::{self, ErrorKind},
    os::unix::fs::DirBuilderExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    net::{UnixStream, unix::OwnedReadHalf, unix::OwnedWriteHalf},
    sync::Mutex,
    time::Instant,
};

/// Until a new holder answers.
const START: Duration = Duration::from_secs(10);
/// Longer than the holder needs for stopping something with force.
const TIME_LIMIT: Duration = Duration::from_secs(20);

/// For the worker. Starts the holder when there is none.
#[derive(Clone)]
pub struct Holder(Arc<Inner>);
struct Inner {
    folder: PathBuf,
    program: PathBuf,
    /// Only one at a time starts or replaces it.
    starting: Mutex<()>,
    /// Nobody starts something while somebody else replaces it.
    renewing: Mutex<()>,
}

impl Holder {
    /// `folder` is only for the holder, `program` is `twodb-holder`. Does nothing yet.
    pub fn new(folder: PathBuf, program: PathBuf) -> Self {
        Holder(Arc::new(Inner { folder, program, starting: Mutex::default(), renewing: Mutex::default() }))
    }
    pub async fn about(&self) -> Result<About, Problem> {
        self.ask(Request::About).await
    }
    /// The first started one first, with those that ended.
    pub async fn list(&self) -> Result<Vec<Run>, Problem> {
        self.ask(Request::List).await
    }
    /// An older holder that holds nothing is replaced first.
    pub async fn start(&self, start: Start) -> Result<Run, Problem> {
        let _one = self.0.renewing.lock().await;
        if self.about().await?.version < VERSION {
            match self.ask::<()>(Request::Leave).await {
                // Something still runs, so it goes on.
                Ok(()) | Err(Problem::Wrong(_)) => {}
                Err(e) => return Err(e),
            }
        }
        self.ask(Request::Start(start)).await
    }
    /// All output after this place, then what comes.
    pub async fn watch(&self, id: &str, after: u64) -> Result<Watching, Problem> {
        let (from, to) = self.send(&Request::Watch { id: id.into(), after }).await?;
        Ok(Watching { from, _to: to, line: vec![] })
    }
    /// Returns as soon as the holder has it, not when the program has read it.
    pub async fn write(&self, id: &str, data: &[u8], end: bool) -> Result<(), Problem> {
        self.ask(Request::Write { id: id.into(), data: data.into(), end }).await
    }
    pub async fn resize(&self, id: &str, size: Size) -> Result<(), Problem> {
        self.ask(Request::Resize { id: id.into(), size }).await
    }
    /// First kindly, then with force. Returns when it has ended.
    pub async fn stop(&self, id: &str) -> Result<(), Problem> {
        self.ask(Request::Stop { id: id.into() }).await
    }
    /// With its output. Stops it first.
    pub async fn remove(&self, id: &str) -> Result<(), Problem> {
        self.ask(Request::Remove { id: id.into() }).await
    }
    async fn ask<T: DeserializeOwned>(&self, r: Request) -> Result<T, Problem> {
        let work = async {
            let (mut from, _to) = self.send(&r).await?;
            match reply(read(&mut from).await?)? {
                Reply::Ok(v) => serde_json::from_value(v).map_err(|e| Problem::Failed(format!("The holder answered something else: {e}."))),
                Reply::Problem(p) => Err(p),
                Reply::Piece(_) => Err(Problem::Failed("The holder answered something else.".into())),
            }
        };
        tokio::time::timeout(TIME_LIMIT, work).await.unwrap_or_else(|_| Err(Problem::Failed("The holder does not answer.".into())))
    }
    async fn send(&self, r: &Request) -> io::Result<(BufReader<OwnedReadHalf>, OwnedWriteHalf)> {
        let (from, mut to) = self.connect().await?.into_split();
        send(&mut to, r).await?;
        Ok((BufReader::new(from), to))
    }
    async fn connect(&self) -> io::Result<UnixStream> {
        let socket = self.0.folder.join("socket");
        let gone = |e: &io::Error| [ErrorKind::NotFound, ErrorKind::ConnectionRefused].contains(&e.kind());
        match UnixStream::connect(&socket).await {
            Err(e) if gone(&e) => {}
            r => return r,
        }
        let _one = self.0.starting.lock().await;
        let until = Instant::now() + START;
        // An old one that is about to leave still has the lock, then ours ends at once and the next one gets it.
        let mut again = Instant::now();
        loop {
            match UnixStream::connect(&socket).await {
                Err(e) if gone(&e) && Instant::now() < until => {}
                r => return r,
            }
            if Instant::now() >= again {
                self.launch()?;
                again = Instant::now() + START / 10;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    fn launch(&self) -> io::Result<()> {
        let i = &self.0;
        fs::DirBuilder::new().recursive(true).mode(0o700).create(&i.folder)?;
        let log = fs::File::create(i.folder.join("log"))?;
        // It lives longer than we do, so it gets nothing of ours: no environment, which can contain keys, and no folder that stays in use.
        let mut c = Command::new(&i.program);
        c.arg("--data").arg(&i.folder).current_dir("/").env_clear().stdin(Stdio::null()).stdout(Stdio::null()).stderr(log);
        let mut child = c.spawn().map_err(|e| io::Error::new(e.kind(), format!("{} cannot be started: {e}", i.program.display())))?;
        // Takes its exit code if it ends before us.
        std::thread::spawn(move || child.wait());
        Ok(())
    }
}

fn reply(line: Option<Vec<u8>>) -> Result<Reply, Problem> {
    let line = line.ok_or_else(|| Problem::Failed("The holder of terminals and jobs has ended.".into()))?;
    serde_json::from_slice(&line).map_err(|e| Problem::Failed(format!("The holder answered something else: {e}.")))
}

/// Dropping it ends it.
pub struct Watching {
    from: BufReader<OwnedReadHalf>,
    /// The holder sees by this that we are still here.
    _to: OwnedWriteHalf,
    line: Vec<u8>,
}
impl Watching {
    /// `None` after `Over`. Nothing gets lost if it is dropped while it waits.
    pub async fn next(&mut self) -> Result<Option<Piece>, Problem> {
        self.from.read_until(b'\n', &mut self.line).await?;
        let line = std::mem::take(&mut self.line);
        match reply((line.last() == Some(&b'\n')).then_some(line))? {
            Reply::Piece(p) => Ok(Some(p)),
            Reply::Ok(_) => Ok(None),
            Reply::Problem(p) => Err(p),
        }
    }
}
