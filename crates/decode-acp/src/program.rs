//! The program. Standard output belongs to the protocol: nothing else may write there.
use agent_acp::Acp;
use agent_core::{SqliteStore, Store};
use crate::{
    hold::{self, hold},
    host::{Machine, tidy},
    inspector::{self, Inspector, Pick},
    model::Provider,
    settings::{self, Settings},
};
use lexopt::prelude::*;
use std::{ffi::OsString, fs, future::Future, os::unix::fs::DirBuilderExt, path::{Path, PathBuf}, pin::{Pin, pin}, process::ExitCode, sync::Arc, task::{Context, Poll}, time::Duration};
use tokio::{io::{AsyncRead, ReadBuf}, signal::unix::{SignalKind, signal}};
use tokio_util::sync::CancellationToken;
use tracing::level_filters::LevelFilter;
use tracing_subscriber::{filter::Targets, prelude::*};

const HELP: &str = "\
A coding agent for editors, over the Agent Client Protocol.

decode-acp [options]                    speaks ACP on standard input and output
decode-acp inspect [session] [--json]   what was sent to the models in the last 3 days, or the sessions there are

  --config <file>       the settings (usual: ~/.config/decode-acp/settings.json)
  --settings-fd <n>     reads the settings from this open pipe instead
  --data <folder>       sessions and long outputs (usual: ~/.local/share/decode-acp, on a Mac ~/Library/Application Support/decode-acp)
  --alone               waits until no other one uses this folder
  --no-commands         starts no program at all, and reaches only files in the folder of a session
  --log <level>         off, error, warn (usual), info, debug or trace, on standard error
  --version, --help";
/// For leaving everything in order.
const END: Duration = Duration::from_millis(4500);

struct Options {
    inspect: Option<Option<String>>,
    json: bool,
    config: Option<PathBuf>,
    pipe: Option<i32>,
    data: PathBuf,
    /// No other one with the same data at the same time.
    alone: bool,
    commands: bool,
    /// With `inspect`: only what is known of each request without its content, or one with all of it.
    pick: Pick,
    log: LevelFilter,
}

/// The whole program.
pub fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1).peekable();
    if args.next_if(|a| a == "hold").is_some() {
        args.next_if(|a| a == "--");
        return hold(args).into();
    }
    let done = match options(args) {
        Ok(None) => Ok(()),
        Ok(Some(o)) => match &o.inspect {
            Some(session) => inspector::show(&o.data.join("inspector.db"), session.as_deref(), o.json, o.pick, &mut std::io::stdout().lock()),
            None => start(o),
        },
        Err(e) => Err(format!("{e}\nSee decode-acp --help.")),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("decode-acp: {e}");
            ExitCode::FAILURE
        }
    }
}

fn options(args: impl Iterator<Item = OsString> + 'static) -> Result<Option<Options>, String> {
    let (mut inspect, mut json, mut config, mut pipe, mut data) = (None, false, None, None, None);
    let (mut commands, mut log, mut alone, mut pick) = (true, LevelFilter::WARN, false, Pick::All);
    let mut p = lexopt::Parser::from_args(args);
    let wrong = |e: lexopt::Error| format!("{e}.");
    while let Some(arg) = p.next().map_err(wrong)? {
        match arg {
            Long("config") => config = Some(PathBuf::from(p.value().map_err(wrong)?)),
            Long("settings-fd") => pipe = Some(p.value().and_then(|v| v.parse()).map_err(wrong)?),
            Long("data") => data = Some(PathBuf::from(p.value().map_err(wrong)?)),
            Long("alone") => alone = true,
            Long("no-commands") => commands = false,
            Long("log") => log = p.value().and_then(|v| v.parse()).map_err(wrong)?,
            Long("json") if inspect.is_some() => json = true,
            Long("heads") if inspect.is_some() => (json, pick) = (true, Pick::Heads),
            Long("request") if inspect.is_some() => (json, pick) = (true, Pick::One(p.value().and_then(|v| v.parse()).map_err(wrong)?)),
            Short('h') | Long("help") => {
                println!("{HELP}");
                return Ok(None);
            }
            Short('V') | Long("version") => {
                println!("decode-acp {}", env!("CARGO_PKG_VERSION"));
                return Ok(None);
            }
            Value(v) if inspect.is_none() && v == "inspect" => inspect = Some(None),
            Value(v) if inspect == Some(None) => inspect = Some(Some(v.string().map_err(wrong)?)),
            other => return Err(wrong(other.unexpected())),
        }
    }
    if config.is_some() && pipe.is_some() {
        return Err("--config and --settings-fd cannot be used together.".into());
    }
    let data = data.or_else(|| settings::usual_places().map(|p| p.1)).ok_or("There is no home folder. Use --data.")?;
    Ok(Some(Options { inspect, json, config, pipe, data, alone, commands, pick, log }))
}

fn start(o: Options) -> Result<(), String> {
    // Before anything else is opened, so the number cannot mean something else.
    let settings = match (o.pipe, &o.config) {
        (Some(n), _) => settings::from_pipe(n)?,
        (_, Some(path)) => Settings::from_file(path, true)?,
        _ => Settings::from_file(&settings::usual_places().ok_or("There is no home folder. Use --config.")?.0, false)?,
    };
    // Only our own messages: other crates write addresses and headers, which can contain keys.
    let ours = ["decode_acp", "agent_acp", "agent_core", "agent_tools"].map(|c| (c, o.log));
    let line = tracing_subscriber::fmt::layer().with_writer(std::io::stderr).with_ansi(false);
    tracing_subscriber::registry().with(line.with_filter(Targets::new().with_targets(ours))).init();
    let rt = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    let done = rt.block_on(run(o, settings));
    // One thread still waits for standard input.
    rt.shutdown_background();
    done
}

async fn run(o: Options, mut settings: Settings) -> Result<(), String> {
    // First, so that a signal that comes early is not lost.
    let ended = signals()?;
    settings.find_key(o.commands).await?;
    let provider = Arc::new(Provider::new(&settings)?);
    let data = folder(&o.data).map_err(|e| format!("The folder {} cannot be used: {e}.", o.data.display()))?;
    let _alone = if o.alone { Some(alone(&data).await?) } else { None };
    let path = data.join("sessions.db");
    let store = tokio::task::spawn_blocking(move || SqliteStore::open(path)).await.map_err(|e| e.to_string())?;
    let store: Arc<dyn Store> = Arc::new(store.map_err(|e| format!("The sessions cannot be opened: {}", e.message))?);
    let outputs = data.join("outputs");
    keep_tidy(outputs.clone());
    let sent = provider.clone();
    let inspector = Inspector::start(data.join("inspector.db"), Arc::new(move |r| sent.body(r)));
    let holder = hold::program().map_err(|e| e.to_string())?;
    let machine = Arc::new(Machine {
        settings, provider: provider.clone(), store: store.clone(), inspector: Some(inspector), outputs, holder, commands: o.commands, sessions: Arc::default(), running: Default::default(),
    });
    let acp = Acp::builder(store, provider, machine.clone()).name("decode-acp", env!("CARGO_PKG_VERSION")).build();
    let closed = CancellationToken::new();
    let mut serving = pin!(acp.serve(Input(tokio::io::stdin(), closed.clone()), tokio::io::stdout()));
    let mut served = tokio::select! {
        served = &mut serving => Some(served),
        _ = ended => None,
        _ = closed.cancelled() => None,
    };
    let tools = async {
        // Only when all turns know that they are left. Otherwise they would go on with the next tool.
        tokio::time::sleep(Duration::from_millis(100)).await;
        machine.end().await;
    };
    let mut leave = pin!(async { tokio::join!(acp.leave(), tools) });
    let end = async {
        if served.is_none() {
            // The editor still gets what is on the way. After a signal its pipe stays open, so do not wait for that.
            tokio::select! {
                r = serving => served = Some(r),
                _ = &mut leave => return,
            }
        }
        leave.await;
    };
    if tokio::time::timeout(END, end).await.is_err() {
        tracing::warn!("Not everything could be ended in time.");
    }
    served.unwrap_or(Ok(())).map_err(|e| e.message)
}
/// Tells when it was closed.
struct Input(tokio::io::Stdin, CancellationToken);
impl AsyncRead for Input {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let done = Pin::new(&mut self.0).poll_read(cx, buf);
        if matches!(done, Poll::Ready(Err(_))) || done.is_ready() && buf.filled().len() == before {
            self.1.cancel();
        }
        done
    }
}
fn signals() -> Result<impl Future<Output = ()>, String> {
    let on = |kind| signal(kind).map_err(|e| e.to_string());
    let (mut term, mut int, mut hup) = (on(SignalKind::terminate())?, on(SignalKind::interrupt())?, on(SignalKind::hangup())?);
    Ok(async move {
        tokio::select! {
            _ = term.recv() => {}
            _ = int.recv() => {}
            _ = hup.recv() => {}
        }
    })
}
/// One that was just told to end may need a few seconds. The system gives the file free when a program ends, however that happens.
async fn alone(data: &Path) -> Result<fs::File, String> {
    let wrong = |e: std::io::Error| format!("The folder {} cannot be used: {e}.", data.display());
    let file = data.join("alone");
    settings::only_mine(&file).map_err(wrong)?;
    let file = fs::File::open(&file).map_err(wrong)?;
    let until = tokio::time::Instant::now() + Duration::from_secs(15);
    while file.try_lock().is_err() {
        if tokio::time::Instant::now() > until {
            return Err(format!("Another decode-acp uses the folder {}.", data.display()));
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    Ok(file)
}
/// Only for this user.
fn folder(path: &Path) -> std::io::Result<PathBuf> {
    fs::DirBuilder::new().recursive(true).mode(0o700).create(path)?;
    path.canonicalize()
}
fn keep_tidy(outputs: PathBuf) {
    tokio::spawn(async move {
        loop {
            let outputs = outputs.clone();
            let _ = tokio::task::spawn_blocking(move || tidy(&outputs)).await;
            tokio::time::sleep(Duration::from_secs(86_400)).await;
        }
    });
}
