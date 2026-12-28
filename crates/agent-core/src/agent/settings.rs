use crate::own_tools::Own;
use crate::{Effort, Error, Result, Tool, ToolInfo};
use std::{collections::{HashMap, HashSet}, sync::Arc, time::Duration};

/// How an agent works. Not saved: give it again when a session is opened after a restart.
#[derive(Clone)]
pub struct Settings {
    pub instructions: String,
    pub model: String,
    pub effort: Option<Effort>,
    pub tools: Vec<Arc<dyn Tool>>,
    /// Tools of the loop itself that are not wanted, e.g. `poke`.
    pub without: Vec<String>,
    pub skills: Vec<Skill>,
    /// Kinds of sub-agents. Without any, the agent can still hand a task to a copy of itself.
    pub agents: Vec<SubAgent>,
    pub limits: Limits,
    /// The time zone for pokes, e.g. `Asia/Kolkata`.
    pub zone: String,
}
impl Settings {
    pub fn new(model: impl Into<String>, instructions: impl Into<String>) -> Self {
        Settings {
            instructions: instructions.into(),
            model: model.into(),
            effort: None,
            tools: vec![],
            without: vec![],
            skills: vec![],
            agents: vec![],
            limits: Limits::default(),
            zone: "UTC".into(),
        }
    }
    pub fn tool(mut self, t: impl Tool + 'static) -> Self {
        self.tools.push(Arc::new(t));
        self
    }
}

/// Instructions that the model loads when it needs them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Skill {
    pub name: String,
    /// When to use it. The model always sees this.
    pub description: String,
    pub text: String,
}

#[derive(Clone, Default)]
pub struct SubAgent {
    pub name: String,
    /// What it is good for. The model sees this.
    pub description: String,
    pub instructions: String,
    /// The one of its caller, if not given. The same for `effort`.
    pub model: Option<String>,
    pub effort: Option<Effort>,
    /// Names of tools of its caller. All of them, if not given. Others do nothing.
    pub tools: Option<Vec<String>>,
    /// Further tools of its caller that it does not have.
    pub without: Vec<String>,
    /// In place of the skills of its caller. All of those, if not given.
    pub skills: Option<Vec<Skill>>,
    /// On top in both cases. With the name of another one, they take its place.
    pub own_skills: Vec<Skill>,
    /// The same for tools. `tools` and `without` do not limit them.
    pub own_tools: Vec<Arc<dyn Tool>>,
}
impl SubAgent {
    /// Its settings, when an agent with `s` starts it.
    pub(crate) fn from(self, mut s: Settings) -> Settings {
        s.instructions = self.instructions;
        s.model = self.model.unwrap_or(s.model);
        s.effort = self.effort.or(s.effort);
        if let Some(names) = self.tools {
            s.tools.retain(|t| names.contains(&t.info().name));
            let others = Own::ALL.into_iter().filter(|o| !o.harmless() && !names.iter().any(|n| n == o.name()));
            s.without.extend(others.map(|o| o.name().to_owned()));
        }
        s.tools.retain(|t| !self.without.contains(&t.info().name));
        s.tools = over(s.tools, self.own_tools, |t| t.info().name);
        s.skills = over(self.skills.unwrap_or(s.skills), self.own_skills, |k| k.name.clone());
        s
    }
}
fn over<T>(mut all: Vec<T>, own: Vec<T>, name: impl Fn(&T) -> String) -> Vec<T> {
    let names: HashSet<String> = own.iter().map(&name).collect();
    all.retain(|x| !names.contains(&name(x)));
    all.extend(own);
    all
}

/// For one turn. Looked at before each request to the model.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Limits {
    pub rounds: Option<u32>,
    /// Without the time it slept or waited for an answer. Counts anew after a restart.
    pub time: Option<Duration>,
    /// Of all requests and replies together.
    pub tokens: Option<u64>,
}

/// The settings, checked and prepared.
#[derive(Clone)]
pub(crate) struct Ready {
    pub s: Settings,
    pub system: Arc<str>,
    pub infos: Arc<[ToolInfo]>,
    own: Arc<[Own]>,
    tools: Arc<HashMap<String, Arc<dyn Tool>>>,
}
pub(crate) enum Found {
    Own(Own),
    Tool(Arc<dyn Tool>),
}

const SUB_AGENT: &str = "You are a sub-agent: another agent gave you the task. It sees only your last message, so put everything \
it needs into that. You cannot ask anybody. Decide sensibly yourself, and say in your last message what was unclear.";

impl Ready {
    pub fn new(s: Settings, level: u32, asks: bool, conditions: bool) -> Result<Self> {
        let wrong = |why: String| Err(Error::new("settings.tool", why));
        let own: Vec<Own> = Own::ALL.into_iter().filter(|o| o.offered(&s, level, asks)).collect();
        let mut infos: Vec<ToolInfo> = own.iter().map(|o| o.info(&s, conditions)).collect();
        let mut tools = HashMap::new();
        for t in &s.tools {
            let info = t.info();
            if !name_ok(&info.name) {
                return wrong(format!("The name of the tool `{}` needs 1 to 64 letters, digits, `_` or `-`.", info.name));
            }
            if Own::ALL.iter().any(|o| o.name() == info.name) || tools.insert(info.name.clone(), t.clone()).is_some() {
                return wrong(format!("There are two tools with the name `{}`.", info.name));
            }
            infos.push(info);
        }
        let system = match level {
            0 => s.instructions.clone(),
            _ => format!("{}\n\n{SUB_AGENT}", s.instructions).trim_start().to_owned(),
        };
        Ok(Ready { system: system.into(), infos: infos.into(), own: own.into(), tools: tools.into(), s })
    }
    pub fn find(&self, name: &str) -> Option<Found> {
        let own = self.own.iter().find(|o| o.name() == name).map(|o| Found::Own(*o));
        own.or_else(|| self.tools.get(name).cloned().map(Found::Tool))
    }
}
pub(crate) fn name_ok(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
