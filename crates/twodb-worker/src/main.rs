//! See the README.
mod login;

use lexopt::prelude::*;
use rustix::fs::{FlockOperation, flock};
use std::{
    env,
    ffi::OsString,
    fs, io,
    net::SocketAddr,
    os::unix::fs::{DirBuilderExt, PermissionsExt},
    path::{Path, PathBuf},
    process::ExitCode,
    time::Duration,
};
use tokio::{
    net::TcpListener,
    signal::unix::{SignalKind, signal},
};
use tracing::level_filters::LevelFilter;
use tracing_subscriber::{filter::Targets, prelude::*};
use twodb_worker::wire::{Remote, Settings, Worker, config::Config, key};

const HELP: &str = "\
Runs the coding agents of this machine and serves them to the apps of Decode.

twodb-worker [serve] [options]
twodb-worker key [options]     prints the key that an app needs
twodb-worker login <server>    signs the worker that is running in to a TwoDB server, e.g. app.twodb.io
twodb-worker logout            signs it out
twodb-worker status            whether it runs, and where it is signed in

  --data <folder>     sessions, uploads, the key (usual: ~/.local/share/twodb-worker, on a Mac ~/Library/Application Support/twodb-worker)
  --config <file>     the settings (usual: ~/.config/twodb-worker/settings.json)
  --listen <address>  only on this machine itself (usual: 127.0.0.1:4820)
  --no-commands       nothing starts a program: no terminals, jobs, commits or other agents
  --log <level>       off, error, warn, info (usual), debug or trace, on standard error
  --version, --help";
const LISTEN: SocketAddr = SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST), 4820);
/// How often the settings are read again.
const LOOK: Duration = Duration::from_secs(5);

enum Command {
    Serve,
    Key,
    Login(String),
    Logout,
    Status,
}
struct Options {
    command: Command,
    data: PathBuf,
    config: Option<PathBuf>,
    listen: Option<SocketAddr>,
    commands: bool,
    log: LevelFilter,
}

fn main() -> ExitCode {
    let done = match options(env::args_os().skip(1)) {
        Ok(None) => Ok(()),
        Ok(Some(o)) => match &o.command {
            Command::Serve => start(o),
            Command::Key => folder(&o.data).and_then(|d| key(&d)).map(|k| println!("{k}")).map_err(|e| format!("The key cannot be read: {e}.")),
            Command::Login(server) => login::login(&o.data, server),
            Command::Logout => login::logout(&o.data),
            Command::Status => login::status(&o.data),
        },
        Err(e) => Err(format!("{e}\nSee twodb-worker --help.")),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("twodb-worker: {e}");
            ExitCode::FAILURE
        }
    }
}

fn options(args: impl Iterator<Item = OsString> + 'static) -> Result<Option<Options>, String> {
    let (mut command, mut data, mut config, mut listen) = (None, None, None, None);
    let (mut commands, mut log) = (true, LevelFilter::INFO);
    let mut p = lexopt::Parser::from_args(args);
    let wrong = |e: lexopt::Error| format!("{e}.");
    while let Some(arg) = p.next().map_err(wrong)? {
        match arg {
            Long("data") => data = Some(PathBuf::from(p.value().map_err(wrong)?)),
            Long("config") => config = Some(PathBuf::from(p.value().map_err(wrong)?)),
            Long("listen") => listen = Some(p.value().and_then(|v| v.parse()).map_err(wrong)?),
            Long("no-commands") => commands = false,
            Long("log") => log = p.value().and_then(|v| v.parse()).map_err(wrong)?,
            Short('h') | Long("help") => {
                println!("{HELP}");
                return Ok(None);
            }
            Short('V') | Long("version") => {
                println!("twodb-worker {}", env!("CARGO_PKG_VERSION"));
                return Ok(None);
            }
            Value(v) if command.is_none() => {
                command = Some(match v.to_str() {
                    Some("serve") => Command::Serve,
                    Some("key") => Command::Key,
                    Some("login") => match p.next().map_err(wrong)? {
                        Some(Value(server)) => Command::Login(server.string().map_err(wrong)?),
                        _ => return Err("Say where, e.g. `twodb-worker login app.twodb.io`.".into()),
                    },
                    Some("logout") => Command::Logout,
                    Some("status") => Command::Status,
                    _ => return Err(wrong(Value(v).unexpected())),
                });
            }
            other => return Err(wrong(other.unexpected())),
        }
    }
    let usual = if cfg!(target_os = "macos") { "Library/Application Support/twodb-worker" } else { ".local/share/twodb-worker" };
    let data = data.or_else(|| Some(home()?.join(usual))).ok_or("There is no home folder. Use --data.")?;
    Ok(Some(Options { command: command.unwrap_or(Command::Serve), data, config, listen, commands, log }))
}
fn home() -> Option<PathBuf> {
    env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_absolute())
}

fn start(o: Options) -> Result<(), String> {
    // Only our own messages: other crates write addresses and headers, which can contain keys.
    let ours = ["twodb_worker", "agent_core", "agent_tools"].map(|c| (c, o.log));
    let line = tracing_subscriber::fmt::layer().with_writer(io::stderr).with_ansi(false);
    tracing_subscriber::registry().with(line.with_filter(Targets::new().with_targets(ours))).init();
    twodb_worker::allow_more_files();
    let rt = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    let done = rt.block_on(serve(o));
    rt.shutdown_timeout(Duration::from_secs(1));
    done
}

async fn serve(o: Options) -> Result<(), String> {
    // First, so that a signal that comes early is not lost.
    let on = |kind| signal(kind).map_err(|e| e.to_string());
    let (mut term, mut int, mut hup) = (on(SignalKind::terminate())?, on(SignalKind::interrupt())?, on(SignalKind::hangup())?);
    let mut ended = async move || {
        tokio::select! {
            _ = term.recv() => {}
            _ = int.recv() => {}
            _ = hup.recv() => {}
        }
    };
    let data = folder(&o.data).map_err(|e| format!("The folder {} cannot be used: {e}.", o.data.display()))?;
    let one = fs::File::create(data.join("lock")).map_err(|e| e.to_string())?;
    if flock(&one, FlockOperation::NonBlockingLockExclusive).is_err() {
        return Err(format!("Another worker uses {} already.", data.display()));
    }
    let file = o.config.clone().or_else(|| Some(home()?.join(".config/twodb-worker/settings.json"))).ok_or("There is no home folder. Use --config.")?;
    let config = Config::read(&file, o.config.is_some())?;
    Config::warn_if_others_can_read(&file);
    let address = o.listen.or(config.listen).unwrap_or(LISTEN);
    if !address.ip().is_loopback() {
        return Err(format!("{address} can be reached from other machines. Use 127.0.0.1 here, and `remote` in the settings for them."));
    }
    let listener = TcpListener::bind(address).await.map_err(|e| format!("{address} cannot be used: {e}."))?;
    let address = listener.local_addr().map_err(|e| e.to_string())?;
    let commands = o.commands && config.commands.unwrap_or(true);
    let settings = Settings {
        key: key(&data).map_err(|e| format!("The key cannot be used: {e}."))?,
        name: config.name.clone(),
        origins: config.origins.clone(),
        root: config.root.clone(),
        holder: program("twodb-holder"),
        decode: program("decode-acp"),
        editor: config.editor.clone(),
        sessions: config.sessions(commands),
        data: data.clone(),
        address,
        remote: Remote::read(config.remote.as_deref(), config.remote_address.clone())?,
    };
    let worker = Worker::open(settings).await?;
    // For an app on this machine.
    let told = data.join("address");
    // In one step, as somebody may be waiting for it.
    let part = data.join("address.new");
    fs::write(&part, address.to_string()).and_then(|()| fs::rename(&part, &told)).map_err(|e| e.to_string())?;
    tracing::info!("Listens on {address}. The data is in {}.", data.display());
    tokio::spawn(look(worker.clone(), file, config, commands));
    let done = worker.serve(listener, ended()).await;
    let _ = fs::remove_file(told);
    tracing::info!("Ended.");
    done.map_err(|e| e.to_string())
}

/// Agents, prompts and the model can change while it runs.
async fn look(worker: Worker, file: PathBuf, mut now: Config, commands: bool) {
    let mut wrong = String::new();
    loop {
        tokio::time::sleep(LOOK).await;
        match Config::read(&file, false) {
            Ok(new) if new != now => {
                worker.change_settings(new.sessions(commands)).await;
                let same = Config { away: new.away, decode: new.decode.clone(), agents: new.agents.clone(), prompts: new.prompts.clone(), ..now } == new;
                tracing::info!("There are new settings.{}", if same { "" } else { " Some of them count only after a restart." });
                now = new;
            }
            Err(e) if e != wrong => {
                tracing::warn!("{e} The ones from before are used.");
                wrong = e;
            }
            _ => {}
        }
    }
}

/// Next to this program, otherwise wherever the system finds it.
fn program(name: &str) -> PathBuf {
    let next = env::current_exe().ok().and_then(|p| Some(p.parent()?.join(name))).filter(|p| p.is_file());
    let path = || env::split_paths(&env::var_os("PATH")?).map(|d| d.join(name)).find(|p| p.is_file());
    next.or_else(path).unwrap_or_else(|| name.into())
}
/// Only for this user.
fn folder(path: &Path) -> io::Result<PathBuf> {
    fs::DirBuilder::new().recursive(true).mode(0o700).create(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    path.canonicalize()
}
