//! What the user or the worker sets. The same JSON in a file and through a pipe.
use agent_core::Effort;
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read},
    os::{fd::FromRawFd, unix::fs::{MetadataExt, OpenOptionsExt}},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::io::AsyncReadExt;

const MOST: u64 = 32 << 20;
/// Someone may have to unlock a store of passwords.
const KEY_TIME: Duration = Duration::from_secs(60);

/// Without `Debug`, as there are keys in it.
#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Of the provider, with the version, e.g. `https://api.openai.com/v1`.
    pub address: String,
    pub key: String,
    /// Prints the key. Only if there is no `key`.
    pub key_command: Option<String>,
    /// The usual one.
    pub model: String,
    pub effort: Option<Effort>,
    /// What is known better than by the provider, or that it does not list.
    pub models: Vec<ModelSettings>,
    /// Other names for models, e.g. `sonnet`, as sub-agents made for Claude Code use them.
    pub model_names: HashMap<String, String>,
    /// For every session, before those of the folder.
    pub instructions: String,
    /// As in `.mcp.json`.
    #[serde(alias = "mcpServers")]
    pub mcp_servers: Map<String, Value>,
    /// Addresses of MCP servers that may be in the private network, also without commands.
    pub near_servers: Vec<String>,
    /// Folders, each with a folder for each skill.
    pub skills: Vec<PathBuf>,
    /// Folders with sub-agents.
    pub agents: Vec<PathBuf>,
    /// Folders with prompts.
    pub prompts: Vec<PathBuf>,
    /// E.g. `Asia/Kolkata`. That of the computer, if not given.
    pub zone: Option<String>,
    #[serde(flatten)]
    pub unknown: Map<String, Value>,
    /// For the user.
    #[serde(skip)]
    pub notes: Vec<String>,
}
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ModelSettings {
    pub id: String,
    pub name: Option<String>,
    /// In tokens, for request and reply together.
    pub context: Option<u64>,
    pub max_output: Option<u64>,
}

impl Settings {
    pub fn parse(text: &str) -> Result<Self, String> {
        let mut s: Settings = serde_json::from_str(text).map_err(|e| wrong(&e))?;
        s.notes = s.unknown.keys().map(|k| format!("The setting `{k}` is not known and does nothing.")).collect();
        if let Some(zone) = s.zone.take() {
            match zone.parse::<chrono_tz::Tz>() {
                Ok(_) => s.zone = Some(zone),
                Err(_) => s.notes.push(format!("The time zone `{zone}` is not known. It is written like `Asia/Kolkata`.")),
            }
        }
        for folder in s.skills.iter_mut().chain(&mut s.agents).chain(&mut s.prompts) {
            *folder = home(folder);
        }
        Ok(s)
    }
    /// `must`: the user named this file, so it has to be there.
    pub fn from_file(path: &Path, must: bool) -> Result<Self, String> {
        let shown = path.display();
        let file = match File::open(path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound && !must => return Err(format!("There are no settings yet. Write them into {shown}.")),
            f => f.map_err(|e| format!("The settings in {shown} cannot be read: {e}."))?,
        };
        let open = file.metadata().is_ok_and(|m| m.mode() & 0o077 != 0);
        let text = all(file).map_err(|e| format!("The settings in {shown} cannot be read: {e}."))?;
        let mut s = Self::parse(&text).map_err(|e| format!("The settings in {shown} are wrong: {e}."))?;
        if open && !s.key.is_empty() {
            s.notes.push(format!("Other users of this computer can read the key in {shown}. Change that with `chmod 600`."));
        }
        Ok(s)
    }
    /// Runs `key_command`, if there is one.
    pub async fn find_key(&mut self, commands: bool) -> Result<(), String> {
        let Some(command) = self.key_command.take().filter(|_| self.key.is_empty()) else { return Ok(()) };
        if !commands {
            return Err("`key_command` cannot run, as commands are switched off. Use `key`.".into());
        }
        self.key = key_from(&command).await?;
        Ok(())
    }
    pub fn zone(&self) -> String {
        let known = |z: &String| z.parse::<chrono_tz::Tz>().is_ok();
        self.zone.clone().or_else(|| iana_time_zone::get_timezone().ok()).filter(known).unwrap_or_else(|| "UTC".into())
    }
}

/// Reads the settings and closes the pipe. Only right at the start, before anything else is opened.
pub fn from_pipe(number: i32) -> Result<Settings, String> {
    let wrong = |e: String| format!("The settings cannot be read from {number}: {e}.");
    if number < 3 || !Path::new(&format!("/dev/fd/{number}")).exists() {
        return Err(wrong("it is not open, or is standard input or output".into()));
    }
    // SAFETY: it is open, and nobody else here knows of it.
    let pipe = unsafe { File::from_raw_fd(number) };
    Settings::parse(&all(pipe).map_err(|e| wrong(e.to_string()))?).map_err(wrong)
}
fn all(f: File) -> io::Result<String> {
    let mut text = String::new();
    if f.take(MOST + 1).read_to_string(&mut text)? as u64 > MOST {
        return Err(io::Error::other("they are too long"));
    }
    Ok(text)
}
/// The texts of serde repeat what was wrong, which may be a key.
fn wrong(e: &serde_json::Error) -> String {
    let text = e.to_string();
    let place = format!("line {}, column {}", e.line(), e.column());
    match text.rfind(", expected ") {
        Some(i) if e.is_data() => format!("{} ({place})", text[i + 2..].split(" at line ").next().unwrap_or_default()),
        _ if e.is_data() => place,
        _ => text,
    }
}

async fn key_from(command: &str) -> Result<String, String> {
    let failed = |e: String| format!("The key could not be read with `key_command`: {e}.");
    let mut c = tokio::process::Command::new("sh");
    // Its messages go to our own log. They are not repeated here, as nobody knows what is in them.
    c.args(["-c", command]).stdin(Stdio::null()).stdout(Stdio::piped()).kill_on_drop(true);
    let run = async {
        let mut child = c.spawn()?;
        let mut key = String::new();
        if let Some(out) = child.stdout.take() {
            out.take(64 << 10).read_to_string(&mut key).await?;
        }
        io::Result::Ok((child.wait().await?, key))
    };
    let (status, key) = match tokio::time::timeout(KEY_TIME, run).await {
        Err(_) => return Err(failed(format!("it took longer than {} seconds", KEY_TIME.as_secs()))),
        Ok(r) => r.map_err(|e| failed(e.to_string()))?,
    };
    let key = key.lines().next().unwrap_or_default().trim();
    match (status.success(), key) {
        (false, _) => Err(failed(format!("it ended with {status}"))),
        (true, "") => Err(failed("it printed nothing".into())),
        (true, key) => Ok(key.into()),
    }
}

/// Makes the file if it is not there. Other users of the computer must not read it.
pub fn only_mine(path: &Path) -> io::Result<()> {
    File::options().create(true).append(true).mode(0o600).open(path).map(drop)
}
/// `~` at the start is the home folder.
pub fn home(path: &Path) -> PathBuf {
    match (path.strip_prefix("~"), std::env::home_dir()) {
        (Ok(rest), Some(home)) => home.join(rest),
        _ => path.into(),
    }
}
/// The usual places: of the settings, and of the data.
pub fn usual_places() -> Option<(PathBuf, PathBuf)> {
    let given = |name| std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute());
    let home = std::env::home_dir().filter(|h| h.is_absolute());
    let under = |rest: &str| home.as_ref().map(|h| h.join(rest));
    let data = if cfg!(target_os = "macos") { "Library/Application Support" } else { ".local/share" };
    let config = given("XDG_CONFIG_HOME").or_else(|| under(".config"))?;
    let data = given("XDG_DATA_HOME").or_else(|| under(data))?;
    Some((config.join("decode-acp/settings.json"), data.join("decode-acp")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_do_not_repeat_what_is_there() {
        for text in [
            r#"{"key": "sk-secret", "effort": "sk-secret"}"#,
            r#"{"models": "sk-secret, expected nothing"}"#,
            r#"{"key": "sk-secret""#,
            r#"{"effort": {"sk-secret": 1}}"#,
            r#"["sk-secret"]"#,
        ] {
            let e = Settings::parse(text).err().unwrap();
            assert!(!e.contains("secret") && e.contains("line 1"), "{e}");
        }
        assert!(Settings::parse(r#"{"effort": "much"}"#).err().unwrap().starts_with("expected one of `off`, `low`"));
    }
    #[test]
    fn what_is_not_known_is_told() {
        let s = Settings::parse(r#"{"adress": "x", "zone": "Pune", "model": "m"}"#).unwrap();
        assert_eq!((s.model.as_str(), s.notes.len(), s.zone.is_none()), ("m", 2, true));
        assert!(s.notes[0].contains("`adress`") && s.notes[1].contains("Asia/Kolkata"));
    }
    #[tokio::test]
    async fn key_command() {
        let mut s = Settings { key_command: Some("echo ' sk-1 '; echo second".into()), ..Default::default() };
        assert!(s.clone().find_key(false).await.unwrap_err().contains("switched off"));
        s.find_key(true).await.unwrap();
        assert_eq!(s.key, "sk-1");
        for (bad, why) in [("echo sk-2; exit 3", "exit status: 3"), ("true", "printed nothing")] {
            let e = Settings { key_command: Some(bad.into()), ..Default::default() }.find_key(true).await.unwrap_err();
            assert!(e.contains(why) && !e.contains("sk-2"), "{e}");
        }
        // The key itself counts first.
        let mut s = Settings { key: "a".into(), key_command: Some("false".into()), ..Default::default() };
        s.find_key(false).await.unwrap();
        assert_eq!(s.key, "a");
    }
}
