use crate::{Answer, Output, Question};
use async_trait::async_trait;
use serde_json::Value;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, PartialEq)]
pub struct ToolInfo {
    /// Letters, digits, `_` and `-`, at most 64.
    pub name: String,
    /// For the model.
    pub description: String,
    /// JSON Schema of an object.
    pub input: Value,
}

/// Something the model can do.
#[async_trait]
pub trait Tool: Send + Sync {
    /// Always the same during a session, or the cache of the provider is lost.
    fn info(&self) -> ToolInfo;
    /// Changes nothing. Such tools run at the same time, and again if the program was stopped meanwhile.
    fn reads_only(&self) -> bool {
        false
    }
    /// The same for this input, if it depends on that.
    fn only_reads(&self, _input: &Value) -> bool {
        self.reads_only()
    }
    /// `input` is an object, but was not checked against the schema. What goes wrong is an [`Output::failed`],
    /// with a text that helps the model. If `cx.cancel` is cancelled, stop everything that was started, soon.
    async fn run(&self, cx: ToolCx, input: Value) -> Output;
}

#[derive(Clone)]
pub struct ToolCx {
    pub session: String,
    pub call: String,
    pub cancel: CancellationToken,
    /// Shows output on screens while the tool runs. It is neither saved nor sent to the model.
    pub progress: Arc<dyn Fn(String) + Send + Sync>,
}

/// Asks the user.
#[async_trait]
pub trait Ask: Send + Sync {
    /// May take days. It is dropped if the turn is stopped. After a restart, the same call is asked again.
    async fn ask(&self, session: &str, call: &str, questions: &[Question]) -> Asked;
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asked {
    /// One for each question, in their order.
    Answers(Vec<Answer>),
    /// The user is away and said that the agent should decide.
    Away,
    /// Nobody waits here: the turn is left open, and goes on once the answer was given.
    Later,
    /// The user stopped the turn instead.
    Stop,
}

/// Looks whether the condition of a poke is met. Without commands, there is no such thing.
#[async_trait]
pub trait Conditions: Send + Sync {
    /// Runs the command once. `None`: not yet.
    async fn command(&self, session: &str, command: &str, cancel: CancellationToken) -> Option<Checked>;
    /// Returns when the job has ended.
    async fn job(&self, session: &str, job: &str, cancel: CancellationToken) -> Option<Checked>;
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checked {
    /// The end of the output, for the agent.
    pub output: String,
}
