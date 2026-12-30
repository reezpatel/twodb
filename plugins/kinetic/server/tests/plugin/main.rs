//! The whole plugin with the real ones around it, and a small server that others would be.
mod access;
mod ai;
mod editing;
mod events;
mod machines;
mod projects;
mod requests;
mod restarts;
mod runs;
mod speed;
mod world;

use kinetic::Kinetic;
use kinetic_api::*;
use serde_json::{Value, json};
use std::time::Duration;
use twodb_sdk::{Error, Id, Json, Result};
use twodb_sdk_test::{Caller, TestKernel, user};
use world::World;

pub struct T {
    k: TestKernel,
    /// In the space "Work".
    project: Id<Project>,
    world: World,
}
impl T {
    pub async fn new() -> T {
        T::with(false).await
    }
    pub async fn with(engage: bool) -> T {
        let world = World::new().await;
        std::sync::LazyLock::force(&ai::FAKE);
        let k = TestKernel::start(|k| {
            let k = if engage { k.plugin::<engage::Engage>() } else { k };
            k.private_hosts(vec!["127.0.0.1".into(), "localhost".into()])
                .plugin::<tworouter::TwoRouter>()
                .plugin::<decode::Decode>()
                .plugin::<dispatch::Dispatch>()
                .plugin::<tacktick::Tacktick>()
                .plugin::<cord::Cord>()
                .plugin::<Kinetic>()
        })
        .await;
        for name in ["asha", "ben"] {
            k.as_user(name).in_space("Work").call(Start {}).await.unwrap();
        }
        let project = Id::new();
        let t = T { k, project, world };
        let space = t.k.space("Work").await;
        t.asha().call(SaveProject { id: project, name: "Project".into(), space }).await.unwrap();
        t
    }
    pub fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name).in_space("Work")
    }
    pub fn asha(&self) -> Caller<'_> {
        self.who("asha")
    }
    /// All jobs, with their errors as a failure of the test.
    pub async fn jobs(&self) {
        for (name, e) in self.k.run_jobs().await {
            if let Some(e) = e {
                panic!("{name}: {e}");
            }
        }
    }
    pub async fn pass(&self, seconds: u64) {
        self.k.wait(Duration::from_secs(seconds));
        self.jobs().await;
    }
    pub async fn create(&self, graph: Graph) -> Id<Workflow> {
        self.create_with(graph, Rules::default()).await
    }
    pub async fn create_with(&self, graph: Graph, rules: Rules) -> Id<Workflow> {
        let id = Id::new();
        let w = self.asha().call(CreateWorkflow { id, name: "Test".into(), project: self.project, folder: None, template: None }).await.unwrap();
        self.asha().call(SaveDraft { id, revision: w.revision, graph, rules }).await.unwrap();
        id
    }
    pub async fn publish(&self, who: &str, id: Id<Workflow>) -> WorkflowInfo {
        let w = self.who(who).call(GetWorkflow { id }).await.unwrap();
        self.who(who).call(Publish { id, revision: w.revision, note: String::new() }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.data))
    }
    /// Created and published by Asha.
    pub async fn published(&self, graph: Graph) -> Id<Workflow> {
        let id = self.create(graph).await;
        self.publish("asha", id).await;
        id
    }
    pub async fn start(&self, id: Id<Workflow>, input: Value) -> Id<Run> {
        let run = Id::new();
        self.asha().call(StartRun { id: run, workflow: id, input: Json(input), draft: false, trigger: None }).await.unwrap();
        run
    }
    pub async fn try_draft(&self, id: Id<Workflow>, input: Value) -> Id<Run> {
        let run = Id::new();
        self.asha().call(StartRun { id: run, workflow: id, input: Json(input), draft: true, trigger: None }).await.unwrap();
        run
    }
    pub async fn run(&self, id: Id<Run>) -> Seen<'_> {
        Seen { t: self, d: self.asha().call(GetRun { id }).await.unwrap() }
    }
    pub async fn runs(&self, id: Id<Workflow>) -> Vec<RunInfo> {
        self.asha().call(ListRuns { workflow: Some(id), states: vec![], before: None, count: 100 }).await.unwrap()
    }
    /// Publishes it, runs it until nothing is left to do, and gives what its last step gave.
    pub async fn result(&self, graph: Graph, input: Value) -> Value {
        let id = self.published(graph).await;
        let run = self.start(id, input).await;
        self.jobs().await;
        let r = self.run(run).await;
        assert_eq!(r.d.info.state, RunState::Done, "{:?}", r.d);
        let last = r.d.graph.steps.last().unwrap().name.clone();
        r.output(&last).await
    }
}
pub struct Seen<'a> {
    t: &'a T,
    pub d: RunDetails,
}
impl Seen<'_> {
    pub fn state(&self) -> RunState {
        self.d.info.state
    }
    /// All rounds of a step.
    pub fn steps(&self, name: &str) -> Vec<&StepInfo> {
        let s = self.d.graph.steps.iter().find(|s| s.name == name).expect("a step");
        let mut all: Vec<_> = self.d.steps.iter().filter(|i| i.step == s.id).collect();
        all.sort_by_key(|s| s.round.split('.').map(|n| n.parse().unwrap_or(0)).collect::<Vec<i32>>());
        all
    }
    pub fn step(&self, name: &str) -> &StepInfo {
        let all = self.steps(name);
        assert_eq!(all.len(), 1, "{name}: {all:?}");
        all[0]
    }
    pub async fn value(&self, step: &StepInfo, which: Which) -> Value {
        self.t.asha().call(GetValue { step: step.id, which }).await.unwrap().0
    }
    pub async fn output(&self, name: &str) -> Value {
        self.value(self.step(name), Which::Output).await
    }
}

#[track_caller]
pub fn refused<X>(r: Result<X>, code: &str) -> Error {
    match r {
        Err(e) if e.code == code => e,
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}

/// `a -> b -> c` one after the other, from a start by hand.
pub fn chain(steps: Vec<Step>) -> Graph {
    let mut lines = vec![];
    let mut last = "start".to_string();
    for s in steps.iter().filter(|s| s.inside.is_none()) {
        lines.push(line(&last, None, &s.id));
        last = s.id.clone();
    }
    Graph { triggers: vec![by_hand()], steps, lines, notes: vec![] }
}
pub fn by_hand() -> Trigger {
    trigger("start", On::Call { input: None })
}
pub fn trigger(id: &str, on: On) -> Trigger {
    Trigger { id: id.into(), x: 0.0, y: 0.0, on }
}
pub fn line(from: &str, way: Option<&str>, to: &str) -> Line {
    Line { from: from.into(), way: way.map(Into::into), to: to.into() }
}
/// Its id is its name with `_` in front.
pub fn does(name: &str, does: Does) -> Step {
    Step { id: format!("_{name}"), name: name.into(), inside: None, x: 0.0, y: 0.0, does, time_limit: None, tries: 0, if_failed: IfFailed::Stop }
}
pub fn set(name: &str, values: Value) -> Step {
    does(name, Does::Set { values: Json(values) })
}
pub fn inside(of: &str, s: Step) -> Step {
    Step { inside: Some(format!("_{of}")), ..s }
}
pub fn for_each(name: &str, list: &str, at_once: u32, result: Option<&str>) -> Step {
    does(name, Does::ForEach { list: list.into(), at_once, result: result.map(Into::into) })
}
pub fn http(name: &str, method: &str, url: String) -> Step {
    does(name, Does::Http { method: method.into(), url, headers: Default::default(), query: Default::default(), body: None, credential: None, any_status: false })
}
pub fn action(name: &str, action: &str, input: Value) -> Step {
    does(name, Does::Action { action: action.into(), input: Json(input) })
}
#[allow(unused)]
pub fn show(v: &Value) -> String {
    json!(v).to_string()
}
