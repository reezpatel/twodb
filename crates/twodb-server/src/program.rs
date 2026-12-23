//! The command line.
use crate::{Server, Settings, typescript};
use std::{
    collections::HashMap,
    io::{IsTerminal, Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream},
    path::Path,
    process::ExitCode,
    time::Duration,
};
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;
use twodb_kernel::{Builder, Kernel};
use twodb_sdk::host;

const HELP: &str = "\
twodb                  runs the server; the settings are in .env.sample
twodb admin <command>  for when nobody can sign in any more; `twodb admin help` lists the commands
twodb restored         once after putting back a backup, before the server starts
twodb health           whether the server on this computer works
twodb types <folder>   writes the TypeScript types of all plugins

With `--env <file>` before the command, settings that are not in the environment are read from a file.";

/// The lines `NAME=value` of a file. Not by a shell, which would trip over spaces and brackets.
fn env_file(path: &str) -> Result<HashMap<String, String>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let lines = text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#'));
    lines
        .map(|l| {
            // Without the line itself: it could be a secret.
            let (name, v) = l.split_once('=').ok_or_else(|| format!("{path}: a line without ="))?;
            let v = v.trim();
            let bare = ['"', '\''].iter().find_map(|q| v.strip_prefix(*q)?.strip_suffix(*q)).unwrap_or(v);
            Ok((name.trim().to_string(), bare.to_string()))
        })
        .collect()
}

/// The whole program. `plugins` adds the plugins.
pub fn program(plugins: impl FnOnce(Builder<host::Server>) -> Builder<host::Server>) -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (file, args) = match args[..] {
        ["--env", path, ref rest @ ..] => (env_file(path), rest),
        ref all => (Ok(HashMap::new()), all),
    };
    let file = match file {
        Ok(file) => file,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let env = |name: &str| std::env::var(name).ok().or_else(|| file.get(name).cloned()).filter(|v| !v.trim().is_empty());
    let done = match *args {
        [] => run(plugins, env),
        ["admin", ref command @ ..] => match env("TWODB_DATA_DIR") {
            Some(folder) => twodb_identity::admin(Path::new(folder.trim()), command).map(|text| println!("{text}")).map_err(|e| e.to_string()),
            None => Err("TWODB_DATA_DIR is missing".into()),
        },
        ["restored"] => match env("TWODB_DATA_DIR") {
            Some(folder) => twodb_workspace::Workspaces::mark_restored(Path::new(folder.trim()))
                .map(|n| println!("{n} workspaces. Apps will download everything again, and keep what they have not sent yet."))
                .map_err(|e| e.to_string()),
            None => Err("TWODB_DATA_DIR is missing".into()),
        },
        ["health"] => health(env("TWODB_LISTEN")),
        ["types", folder] => typescript::write(Path::new(folder), &plugins(Kernel::server()).contracts()).map_err(|e| format!("{folder}: {e}")),
        _ => Err(HELP.into()),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn run(plugins: impl FnOnce(Builder<host::Server>) -> Builder<host::Server>, env: impl Fn(&str) -> Option<String>) -> Result<(), String> {
    let filter = EnvFilter::new(env("RUST_LOG").unwrap_or("info".into()));
    tracing_subscriber::fmt().with_env_filter(filter).with_ansi(std::io::stdout().is_terminal()).init();
    let list = |all: Vec<String>| format!("cannot start:\n- {}", all.join("\n- "));
    let settings = Settings::read(env).map_err(list)?;
    let address = settings.listen;
    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    runtime.block_on(async {
        let server = Server::new(settings, plugins).await.map_err(list)?;
        let listener = TcpListener::bind(address).await.map_err(|e| format!("cannot listen on {address}: {e}"))?;
        tracing::info!("listening on {address}");
        let result = server.run(listener, signal()).await.map_err(|e| e.to_string());
        tracing::info!("stopped");
        result
    })
}

/// Ctrl+C, or what Docker sends.
async fn signal() {
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => drop(s.recv().await),
            Err(_) => std::future::pending().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = terminate => {}
    }
}

fn health(listen: Option<String>) -> Result<(), String> {
    let mut to: SocketAddr = listen.unwrap_or("0.0.0.0:4000".into()).trim().parse().map_err(|e| format!("TWODB_LISTEN: {e}"))?;
    if to.ip().is_unspecified() {
        to.set_ip(IpAddr::V4(Ipv4Addr::LOCALHOST));
    }
    let ask = || {
        let mut c = TcpStream::connect_timeout(&to, Duration::from_secs(3))?;
        c.set_read_timeout(Some(Duration::from_secs(5)))?;
        c.write_all(b"GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
        let mut answer = String::new();
        c.read_to_string(&mut answer).map(|_| answer)
    };
    let answer = ask().map_err(|e: std::io::Error| format!("{to}: {e}"))?;
    if answer.starts_with("HTTP/1.1 200") { Ok(()) } else { Err(answer.lines().next().unwrap_or("no answer").into()) }
}
