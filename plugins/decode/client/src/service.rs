//! The worker as a login item of a Mac: a program of its own, which goes on when the app is closed.
//!
//! The programs are copied out of the app, as it may be moved or replaced while they run. Each version gets its own folder, so an update
//! never changes a file that is in use.
use crate::Own;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    env, fs, io,
    os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{process::Command, time::{Instant, sleep}};
use twodb_contract::{Error, Result};

const LABEL: &str = "io.twodb.decode.worker";
const PROGRAMS: [&str; 3] = ["twodb-worker", "twodb-holder", "decode-acp"];
/// The old one may take a moment to end its sessions.
const PATIENCE: Duration = Duration::from_secs(20);
const LOOK: Duration = Duration::from_millis(300);

pub struct Service {
    pub own: Own,
    /// In the app: the folder with the three programs.
    pub programs: PathBuf,
    /// `~/Library/LaunchAgents`
    pub agents: PathBuf,
    /// Another one only for tests.
    pub launchctl: PathBuf,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Installed {
    No,
    /// It is not the one of this app.
    Other,
    This,
}

impl Service {
    /// `None` if there is no home folder.
    pub fn of_this_user(programs: PathBuf) -> Option<Service> {
        let agents = PathBuf::from(env::var_os("HOME")?).join("Library/LaunchAgents");
        Some(Service { own: Own::usual()?, programs, agents, launchctl: "/bin/launchctl".into() })
    }
    fn item(&self) -> PathBuf {
        self.agents.join(format!("{LABEL}.plist"))
    }
    /// The folder of this version, which may not be there yet.
    fn version(&self) -> io::Result<PathBuf> {
        let mut all = Sha256::new();
        for p in PROGRAMS {
            all.update(fs::read(self.programs.join(p))?);
        }
        let name: String = all.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect();
        Ok(self.own.data().join("programs").join(name))
    }
    pub fn installed(&self) -> Result<Installed> {
        let now = match fs::read_to_string(self.item()) {
            Ok(t) => t,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Installed::No),
            Err(e) => return Err(failed(e)),
        };
        let wanted = self.version().map_err(failed)?;
        Ok(if now == self.text(&wanted) && PROGRAMS.iter().all(|p| wanted.join(p).is_file()) { Installed::This } else { Installed::Other })
    }

    /// Installs this version if necessary, and starts it. A running one of another version is ended, with the work of its agents: ask
    /// first if there is some. Terminals and jobs go on.
    pub async fn start(&self) -> Result<()> {
        let version = self.copy().map_err(failed)?;
        fs::create_dir_all(&self.agents).map_err(failed)?;
        let new = self.agents.join(format!(".{LABEL}.new"));
        fs::write(&new, self.text(&version)).and_then(|_| fs::rename(&new, self.item())).map_err(failed)?;
        self.stop().await?;
        // Until the old one is really gone, the system refuses the new one.
        let end = Instant::now() + PATIENCE;
        loop {
            let done = self.launchctl(&["bootstrap", &self.domain()?, &self.item().to_string_lossy()]).await?;
            match done {
                Ok(()) => break,
                Err(why) if Instant::now() > end => return Err(failed(why)),
                Err(_) => sleep(LOOK).await,
            }
        }
        while self.own.connect("App").await.is_err() {
            if Instant::now() > end {
                return Err(Error { detail: Some(self.last_words()), ..Error::new("worker.not_started", format!("The worker does not start. {}", self.last_words())) });
            }
            sleep(LOOK).await;
        }
        self.clean(&version);
        Ok(())
    }
    /// Until the user starts it, or signs in to the Mac the next time.
    pub async fn stop(&self) -> Result<()> {
        // It is an error if it does not run, which is what is wanted.
        let _ = self.launchctl(&["bootout", &format!("{}/{LABEL}", self.domain()?)]).await?;
        let end = Instant::now() + PATIENCE;
        while self.own.data().join("address").exists() && self.own.connect("App").await.is_ok() {
            if Instant::now() > end {
                return Err(Error::new("worker.not_stopped", "The worker does not end."));
            }
            sleep(LOOK).await;
        }
        Ok(())
    }
    /// It ends and does not start again. Its sessions stay on the disk.
    pub async fn remove(&self) -> Result<()> {
        self.stop().await?;
        match fs::remove_file(self.item()) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(failed(e)),
            _ => Ok(()),
        }
    }

    fn copy(&self) -> io::Result<PathBuf> {
        let to = self.version()?;
        if PROGRAMS.iter().all(|p| to.join(p).is_file()) {
            return Ok(to);
        }
        let all = to.parent().ok_or(io::ErrorKind::InvalidInput)?;
        for f in [self.own.data(), all] {
            fs::DirBuilder::new().recursive(true).mode(0o700).create(f)?;
        }
        let half = all.join(".new");
        let _ = fs::remove_dir_all(&half);
        fs::create_dir(&half)?;
        for p in PROGRAMS {
            fs::write(half.join(p), fs::read(self.programs.join(p))?)?;
            fs::set_permissions(half.join(p), fs::Permissions::from_mode(0o700))?;
        }
        let _ = fs::remove_dir_all(&to);
        fs::rename(&half, &to)?;
        Ok(to)
    }
    /// All but this one and the one before, whose `twodb-holder` may still run.
    fn clean(&self, version: &Path) {
        let Some(all) = version.parent().and_then(|p| fs::read_dir(p).ok()) else { return };
        let mut old: Vec<_> = all.flatten().map(|e| e.path()).filter(|p| p != version).collect();
        old.sort_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok());
        old.pop();
        for p in old {
            let _ = fs::remove_dir_all(p);
        }
    }
    fn last_words(&self) -> String {
        let log = fs::read_to_string(self.own.data().join("log")).unwrap_or_default();
        log.lines().last().unwrap_or_default().chars().take(300).collect()
    }

    /// Of the user who has signed in to the screen.
    fn domain(&self) -> Result<String> {
        let home = self.agents.ancestors().find(|p| p.exists()).ok_or_else(|| failed("there is no home folder"))?;
        Ok(format!("gui/{}", fs::metadata(home).map_err(failed)?.uid()))
    }
    async fn launchctl(&self, args: &[&str]) -> Result<Result<(), String>> {
        let o = Command::new(&self.launchctl).args(args).kill_on_drop(true).output().await.map_err(failed)?;
        Ok(if o.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&o.stderr).trim().to_string()) })
    }
    fn text(&self, version: &Path) -> String {
        // The shell of the user knows where git, node and the other agents are; the system starts login items with nearly no `PATH`.
        let shell = env::var("SHELL").ok().filter(|s| ["/zsh", "/bash"].iter().any(|k| s.ends_with(k))).unwrap_or("/bin/zsh".into());
        let (program, data) = (version.join(PROGRAMS[0]), self.own.data());
        let args = [&shell, "-lc", "exec \"$0\" serve --data \"$1\"", &program.to_string_lossy(), &data.to_string_lossy()];
        let args: String = args.iter().map(|a| format!("    <string>{}</string>\n", escape(a))).collect();
        let log = escape(&self.own.data().join("log").to_string_lossy());
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LABEL}</string>
  <key>ProgramArguments</key>
  <array>
{args}  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>AbandonProcessGroup</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
</dict>
</plist>
"#
        )
    }
}
fn escape(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}
fn failed(e: impl ToString) -> Error {
    let why = e.to_string();
    Error::new("worker.not_installed", format!("The worker of this machine could not be set up: {why}."))
}
