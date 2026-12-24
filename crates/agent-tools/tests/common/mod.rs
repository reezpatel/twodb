#![allow(dead_code)]
use agent_core::{Output, ToolCx};
use agent_tools::{ToolSettings, Tools};
use serde_json::Value;
use std::{fs, path::{Path, PathBuf}, sync::{Arc, Mutex}, time::Duration};
use tokio_util::sync::CancellationToken;

pub struct Bench {
    pub tools: Tools,
    pub dir: PathBuf,
    pub outputs: PathBuf,
    pub cancel: CancellationToken,
    pub progress: Arc<Mutex<Vec<String>>>,
    temp: tempfile::TempDir,
}
pub fn bench() -> Bench {
    bench_with(|_| {})
}
pub fn bench_with(f: impl FnOnce(&mut ToolSettings)) -> Bench {
    let temp = tempfile::tempdir().unwrap();
    let top = temp.path().canonicalize().unwrap();
    let (dir, outputs) = (top.join("project"), top.join("outputs"));
    fs::create_dir(&dir).unwrap();
    let mut s = ToolSettings::new(&dir, &outputs);
    f(&mut s);
    Bench { tools: Tools::new(s).unwrap(), dir, outputs, cancel: CancellationToken::new(), progress: Arc::default(), temp }
}
impl Bench {
    /// Outside of the project.
    pub fn top(&self) -> &Path {
        self.dir.parent().unwrap()
    }
    pub fn put(&self, name: &str, data: impl AsRef<[u8]>) -> PathBuf {
        let p = self.dir.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, data).unwrap();
        p
    }
    pub fn get(&self, name: &str) -> Vec<u8> {
        fs::read(self.dir.join(name)).unwrap()
    }
    pub async fn run_as(&self, session: &str, name: &str, input: Value) -> Output {
        self.run_with(&self.tools, session, name, input).await
    }
    pub async fn run_with(&self, tools: &Tools, session: &str, name: &str, input: Value) -> Output {
        let shown = self.progress.clone();
        let progress = Arc::new(move |s| shown.lock().unwrap().push(s));
        let cx = ToolCx { session: session.into(), call: "call/1".into(), cancel: self.cancel.clone(), progress };
        let tool = tools.all().into_iter().find(|t| t.info().name == name).unwrap();
        // No tool may hang, whatever happens.
        let out = tokio::time::timeout(Duration::from_secs(40), tool.run(cx, input)).await.expect("the tool hangs");
        assert!(out.text.chars().count() <= 20_000, "too long: {}", out.text.chars().count());
        assert!(!out.text.contains("The tool itself failed"), "panic");
        out
    }
    pub async fn run(&self, name: &str, input: Value) -> Output {
        self.run_as("s", name, input).await
    }
    #[track_caller]
    pub fn ok(&self, name: &str, input: Value) -> impl Future<Output = String> {
        let at = std::panic::Location::caller();
        async move {
            let o = self.run(name, input).await;
            assert!(!o.failed, "{at}: {}", o.text);
            o.text
        }
    }
    #[track_caller]
    pub fn fails(&self, name: &str, input: Value) -> impl Future<Output = String> {
        let at = std::panic::Location::caller();
        async move {
            let o = self.run(name, input).await;
            assert!(o.failed, "{at}: {}", o.text);
            o.text
        }
    }
}
#[track_caller]
pub fn has(text: &str, part: &str) {
    assert!(text.contains(part), "{part:?} is not in:\n{}", text.chars().take(3000).collect::<String>());
}
#[track_caller]
pub fn lacks(text: &str, part: &str) {
    assert!(!text.contains(part), "{part:?} is in:\n{}", text.chars().take(3000).collect::<String>());
}
