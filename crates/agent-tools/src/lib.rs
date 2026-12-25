#![doc = include_str!("../README.md")]
mod change;
mod fetch;
mod place;
mod read;
mod save;
mod search;
mod shell;
mod text;
mod walk;

use agent_core::{Checked, Conditions, Error, Output, Result, Tool, ToolCx, ToolInfo};
use async_trait::async_trait;
use place::Places;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::{self, File},
    hash::{BuildHasher, RandomState},
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone)]
pub struct ToolSettings {
    /// Where relative paths start and commands run.
    pub folder: PathBuf,
    /// Long outputs are saved here, in a folder for each session. Nobody deletes them here.
    pub outputs: PathBuf,
    /// `false`: `shell` does nothing and says so, and no program is ever started.
    pub commands: bool,
    /// Files outside of `folder` cannot be reached. This does not hold for commands, so switch them off too.
    pub inside_only: bool,
    /// `fetch` may read from this computer and the private network.
    pub private_addresses: bool,
    /// Names of environment variables that commands do not get.
    pub remove_env: Vec<String>,
}
impl ToolSettings {
    /// For the computer of the user: nothing is forbidden.
    pub fn new(folder: impl Into<PathBuf>, outputs: impl Into<PathBuf>) -> Self {
        let (folder, outputs) = (folder.into(), outputs.into());
        ToolSettings { folder, outputs, commands: true, inside_only: false, private_addresses: true, remove_env: vec![] }
    }
}

/// All tools for one folder. Sessions can share it. A copy is cheap.
#[derive(Clone)]
pub struct Tools(Arc<Inner>);

struct Inner {
    places: Places,
    commands: bool,
    remove_env: Vec<String>,
    web: fetch::Web,
    /// What each session knows of the files: a hash of their content.
    seen: Mutex<HashMap<String, HashMap<PathBuf, u64>>>,
    hasher: RandomState,
}

impl Tools {
    pub fn new(s: ToolSettings) -> Result<Tools> {
        let wrong = |p: &Path, e: io::Error| Error::new("tools.folder", format!("The folder {} cannot be used: {e}.", p.display()));
        let places = Places::new(&s.folder, s.outputs.clone(), s.inside_only).map_err(|e| wrong(&s.folder, e))?;
        if s.inside_only {
            fs::create_dir_all(&s.outputs).map_err(|e| wrong(&s.outputs, e))?;
            if s.outputs.canonicalize().map_err(|e| wrong(&s.outputs, e))?.starts_with(&places.root) {
                // A link made there by the agent could lead our own writing out.
                return Err(wrong(&s.outputs, io::Error::other("it must not be in the folder of the agent")));
            }
        }
        let web = fetch::Web::new(s.private_addresses)?;
        Ok(Tools(Arc::new(Inner { places, commands: s.commands, remove_env: s.remove_env, web, seen: Mutex::default(), hasher: RandomState::new() })))
    }
    pub fn all(&self) -> Vec<Arc<dyn Tool>> {
        use Kind::*;
        [Read, List, Glob, Grep, Edit, Write, Shell, Fetch].map(|kind| Arc::new(One { kind, inner: self.0.clone() }) as Arc<dyn Tool>).into()
    }
    /// For pokes that wait for a command. `None` if commands are switched off.
    pub fn conditions(&self) -> Option<Arc<dyn Conditions>> {
        self.0.commands.then(|| Arc::new(self.clone()) as Arc<dyn Conditions>)
    }
    /// For results of tools that are not from here: at most as long as those from here, with all of it in a file if it is longer.
    pub async fn shorten(&self, session: &str, call: &str, text: String) -> String {
        if text::start(&text, text::LIMIT).len() == text.len() {
            return text;
        }
        let (t, session, call) = (self.0.clone(), session.to_owned(), call.to_owned());
        let work = tokio::task::spawn_blocking(move || {
            let saved = t.new_output(&session, &call).and_then(|(mut f, path)| f.write_all(text.as_bytes()).map(|_| path));
            let place = saved.map_or_else(|e| format!("It could not be saved: {e}"), |p| format!("All of it is in {}", p.display()));
            text::middle_out(&text, &text, &format!("[Here a part was left out. The result has {} bytes. {place}.]", text.len()))
        });
        work.await.unwrap_or_else(|_| "The result was too long to show.".into())
    }
    /// Where the long outputs of a session are, for deleting them.
    pub fn outputs_of(outputs: &Path, session: &str) -> PathBuf {
        outputs.join(place::file_name(session))
    }
    /// When a session is closed. It then has to read files again before it changes them.
    pub fn forget(&self, session: &str) {
        self.0.seen().remove(session);
    }
}

#[async_trait]
impl Conditions for Tools {
    async fn command(&self, session: &str, command: &str, cancel: CancellationToken) -> Option<Checked> {
        if !self.0.commands {
            return None;
        }
        shell::check(self.0.clone(), session, command, cancel).await
    }
    /// There are no background jobs here.
    async fn job(&self, _: &str, _: &str, _: CancellationToken) -> Option<Checked> {
        None
    }
}

impl Inner {
    fn seen(&self) -> std::sync::MutexGuard<'_, HashMap<String, HashMap<PathBuf, u64>>> {
        self.seen.lock().unwrap_or_else(PoisonError::into_inner)
    }
    fn remember(&self, session: &str, path: &Path, data: &[u8]) {
        let hash = self.hasher.hash_one(data);
        self.seen().entry(session.into()).or_default().insert(path.into(), hash);
    }
    /// An error if the session does not know this content.
    fn must_know(&self, session: &str, path: &Path, shown: &str, data: &[u8]) -> Result<(), String> {
        let known = self.seen().get(session).and_then(|s| s.get(path).copied());
        match known {
            None => Err(format!("{shown} was not read yet. Nothing was changed. Read it first.")),
            Some(h) if h != self.hasher.hash_one(data) => {
                Err(format!("{shown} was changed by somebody else since it was read. Nothing was changed. Read it again first."))
            }
            _ => Ok(()),
        }
    }
    /// A new file for a long output. Only this user may read it.
    fn new_output(&self, session: &str, call: &str) -> io::Result<(File, PathBuf)> {
        let dir = self.places.outputs(session);
        fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir)?;
        let name = place::file_name(call);
        for n in 1..1000 {
            let path = dir.join(if n == 1 { format!("{name}.txt") } else { format!("{name}-{n}.txt") });
            match File::options().write(true).create_new(true).mode(0o600).open(&path) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                made => return Ok((made?, path)),
            }
        }
        Err(io::ErrorKind::AlreadyExists.into())
    }
}

#[derive(Clone, Copy)]
enum Kind {
    Read,
    List,
    Glob,
    Grep,
    Edit,
    Write,
    Shell,
    Fetch,
}
struct One {
    kind: Kind,
    inner: Arc<Inner>,
}

#[async_trait]
impl Tool for One {
    fn info(&self) -> ToolInfo {
        info(self.kind, self.inner.commands)
    }
    fn reads_only(&self) -> bool {
        !matches!(self.kind, Kind::Edit | Kind::Write | Kind::Shell)
    }
    async fn run(&self, cx: ToolCx, input: Value) -> Output {
        let inner = self.inner.clone();
        let done = match self.kind {
            Kind::Read => blocking(inner, cx, input, read::read).await,
            Kind::List => blocking(inner, cx, input, search::list).await,
            Kind::Glob => blocking(inner, cx, input, search::glob).await,
            Kind::Grep => blocking(inner, cx, input, search::grep).await,
            Kind::Edit => blocking(inner, cx, input, change::edit).await,
            Kind::Write => blocking(inner, cx, input, change::write).await,
            Kind::Shell if !inner.commands => Err("Commands are switched off here. Nothing was run.".into()),
            Kind::Shell => blocking(inner, cx, input, shell::shell).await,
            Kind::Fetch => fetch::fetch(inner, cx, input).await,
        };
        let mut out = done.unwrap_or_else(Output::failed);
        out.text = text::clamp(out.text);
        out
    }
}

/// Files and programs are not for the threads of tokio. If the result is not wanted any more, the work is cancelled.
async fn blocking<T: Send + 'static>(
    inner: Arc<Inner>, mut cx: ToolCx, input: Value, f: fn(&Inner, &ToolCx, Value) -> Result<T, String>,
) -> Result<T, String> {
    cx.cancel = cx.cancel.child_token();
    let _guard = cx.cancel.clone().drop_guard();
    let work = tokio::task::spawn_blocking(move || f(&inner, &cx, input));
    work.await.unwrap_or_else(|_| Err("The tool itself failed. It is not known whether it did something.".into()))
}
fn go_on(cancel: &CancellationToken) -> Result<(), String> {
    if cancel.is_cancelled() { Err("Cancelled.".into()) } else { Ok(()) }
}

fn info(kind: Kind, commands: bool) -> ToolInfo {
    let text = |d: &str| json!({ "type": "string", "description": d });
    let number = |d: &str| json!({ "type": "integer", "minimum": 0, "description": d });
    let flag = |d: &str| json!({ "type": "boolean", "description": d });
    let all = flag("Also hidden files and those that .gitignore leaves out.");
    let (name, description, properties, required) = match kind {
        Kind::Read => ("read", "Reads a file: text with line numbers, or a picture. The number and the tab before each line are not part of the file. \
            At most 2000 lines and 20,000 characters at once.",
            json!({ "path": text("Relative to the project, absolute, or starting with ~."),
                "offset": number("The first line, starting at 1."), "limit": number("How many lines.") }), json!(["path"])),
        Kind::List => ("list", "Lists what is in a folder. Folders end with /, and files have their size in bytes.",
            json!({ "path": text("The project if left out."), "depth": number("How many levels of folders, 1 if left out."), "all": all }), json!([])),
        Kind::Glob => ("glob", "Finds files by name, the newest first.",
            json!({ "pattern": text("E.g. `src/**/*.{ts,tsx}`. Without a / it is looked for in all folders below, e.g. `*.rs`."),
                "path": text("The folder in which to look. The project if left out."), "all": all }), json!(["pattern"])),
        Kind::Grep => ("grep", "Searches in files, line by line, with a regular expression as in ripgrep.",
            json!({ "pattern": text("The regular expression."), "path": text("A file or folder. The project if left out."),
                "files": text("Only files with such names, e.g. `*.rs` or `src/**/*.ts`."), "ignore_case": flag("Capital and small letters are the same."),
                "context": number("How many lines before and after each match to show, at most 20."),
                "show": { "type": "string", "enum": ["lines", "names", "count"], "description": "The matching lines, only the names of the files, \
                    or how many lines match in each. `lines` if left out." }, "all": all }), json!(["pattern"])),
        Kind::Edit => ("edit", "Replaces text in a file that was read before. Either all edits are made or none, one after the other.",
            json!({ "path": text("The file."), "edits": { "type": "array", "minItems": 1, "items": { "type": "object", "properties": {
                "old": text("The exact text to replace, with its spaces, but without line numbers. It must be in the file only once, so take enough lines."),
                "new": text("What is there instead."), "all": flag("Replace it everywhere.") }, "required": ["old", "new"] } } }), json!(["path", "edits"])),
        Kind::Write => ("write", "Writes a whole file and makes its folders. A file that exists must have been read before. For small changes use `edit`.",
            json!({ "path": text("The file."), "content": text("All of it.") }), json!(["path", "content"])),
        Kind::Shell => ("shell", if commands {
                "Runs a command with bash and waits for its end. It gets no input, so it must not ask for something. What it leaves running in the background \
                 is stopped. Of a long output you get the start and the end, and the name of a file with all of it."
            } else {
                "Commands are switched off here. This does nothing, so nothing can be built, tested or run."
            },
            json!({ "command": text("The command."), "timeout": number("In seconds: 120 if left out, at most 600."),
                "folder": text("Where it runs. The project if left out.") }), json!(["command"])),
        Kind::Fetch => ("fetch", "Reads a web page as Markdown, another text as it is, or a picture.",
            json!({ "url": text("Starts with https:// or http://.") }), json!(["url"])),
    };
    let input = json!({ "type": "object", "properties": properties, "required": required, "additionalProperties": false });
    ToolInfo { name: name.into(), description: description.into(), input }
}
