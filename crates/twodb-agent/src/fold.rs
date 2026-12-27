//! From the saved conversation to the log that a screen shows. The same entries always give the same log with the same numbers, so it is not saved.
use agent_api::{Answered, ChoiceInfo, LogEntry, LogItem, PlanStep, PromptPart, QuestionCard, QuestionField, Sender, Status, ToolCall, ToolContent, ToolState};
use agent_core::{Answer, Call, End, Entry, Item, Origin, Output, Part, Question, StepState};
use std::collections::HashMap;
use twodb_sdk::Json;

/// Reads the entries in their order.
#[derive(Default, Clone)]
pub struct Fold {
    /// The last entry that was read.
    pub read: u64,
    /// The last number of the log.
    pub last: u64,
    /// Of the reply that is being worked on.
    pub(crate) calls: HashMap<String, Call>,
}
/// The ids of a reply that is still being written, if it becomes this entry. The final ones are the same.
pub fn text_id(n: u64) -> String {
    format!("text{n}")
}
pub fn thinking_id(n: u64) -> String {
    format!("thinking{n}")
}

impl Fold {
    pub fn add(&mut self, e: &Entry) -> Vec<LogEntry> {
        self.read = e.n;
        let mut out = vec![];
        self.items(e, &mut out);
        out.into_iter()
            .map(|item| {
                self.last += 1;
                LogEntry { n: self.last, at: e.at, item }
            })
            .collect()
    }
    fn items(&mut self, e: &Entry, out: &mut Vec<LogItem>) {
        match &e.item {
            // Further parts are only for the model, see `parts` in run.rs.
            Item::User { parts, from } => {
                let text = parts.iter().find_map(|p| if let Part::Text { text } = p { Some(text.clone()) } else { None }).unwrap_or_default();
                out.push(LogItem::User { parts: vec![PromptPart::Text { text }], from: if *from == Origin::Parent { Sender::Parent } else { Sender::Person { device: None } } });
            }
            Item::Reply(r) => {
                if !r.thinking.trim().is_empty() {
                    out.push(LogItem::Thinking { of: thinking_id(e.n), text: r.thinking.clone() });
                }
                if !r.text.trim().is_empty() {
                    out.push(LogItem::Text { of: text_id(e.n), text: r.text.clone() });
                }
                self.calls = r.calls.iter().map(|c| (c.id.clone(), c.clone())).collect();
                for c in &r.calls {
                    match &*c.name {
                        "update_plan" => {}
                        "ask_user" => out.extend(questions(c).map(|q| LogItem::Question(card(&c.id, &q)))),
                        _ => out.push(LogItem::Tool(tool(c, ToolState::Pending, None))),
                    }
                }
            }
            Item::Started { call } => out.extend(self.shown(call).map(|c| LogItem::Tool(tool(c, ToolState::Running, None)))),
            Item::Result { call, output } => {
                if let Some(c) = self.shown(call) {
                    let state = if output.failed { ToolState::Failed } else { ToolState::Done };
                    out.push(LogItem::Tool(tool(c, state, Some(output))));
                } else if let Some(answers) = output.show.as_ref().and_then(|s| serde_json::from_value::<Vec<Answer>>(s.get("answers")?.clone()).ok()) {
                    out.push(LogItem::Answered { question: call.clone(), answers: answers.into_iter().enumerate().filter_map(answered).collect(), by: None });
                }
            }
            Item::Plan { steps } => {
                let state = |s: StepState| match s {
                    StepState::Open => "pending",
                    StepState::Doing => "in_progress",
                    StepState::Done => "completed",
                };
                out.push(LogItem::Plan { steps: steps.iter().map(|s| PlanStep { text: s.text.clone(), state: state(s.state).into() }).collect() });
            }
            Item::Summary { .. } => out.push(LogItem::Shortened),
            Item::End { end } => {
                let (status, why) = ended(end);
                out.push(LogItem::End { status, why });
            }
            Item::Sleeping { .. } | Item::Cleared { .. } => {}
        }
    }
    fn shown(&self, call: &str) -> Option<&Call> {
        self.calls.get(call).filter(|c| !matches!(&*c.name, "ask_user" | "update_plan"))
    }
}
pub fn ended(end: &End) -> (Status, Option<String>) {
    match end {
        End::Done => (Status::Done, None),
        End::Stopped => (Status::Stopped, None),
        End::Failed { message, .. } => (Status::Failed, Some(message.clone())),
    }
}

/// None if the model wrote nonsense. Then it hears of it, and nobody is asked.
fn questions(c: &Call) -> Option<Vec<Question>> {
    agent_core::questions(serde_json::from_str(&c.input).ok()?).ok()
}
fn field(i: usize) -> String {
    format!("question_{i}")
}
pub fn card(call: &str, questions: &[Question]) -> QuestionCard {
    let text = match questions {
        [q] => q.question.clone(),
        q => format!("The agent has {} questions.", q.len()),
    };
    let one = |(i, q): (usize, &Question)| QuestionField {
        id: field(i),
        // With one question, it is above already.
        text: if questions.len() > 1 { q.question.clone() } else { String::new() },
        options: q.options.iter().map(|o| ChoiceInfo { value: o.clone(), name: o.clone() }).collect(),
        multiple: q.multiple, own: true, kind: "text".into(), required: false,
    };
    QuestionCard { question: call.into(), text, fields: questions.iter().enumerate().map(one).collect(), url: None }
}
fn answered((i, a): (usize, Answer)) -> Option<Answered> {
    match a {
        Answer::Given { chosen, text } => Some(Answered { field: field(i), chosen, own: text }),
        Answer::Skipped => None,
    }
}
/// One for each question, in their order.
pub fn answers(card: &QuestionCard, given: &[Answered]) -> Vec<Answer> {
    let one = |f: &QuestionField| {
        let a = given.iter().find(|a| a.field == f.id).filter(|a| !a.chosen.is_empty() || !a.own.trim().is_empty());
        a.map_or(Answer::Skipped, |a| {
            let known = |c: &&String| f.options.iter().any(|o| o.value == **c);
            let most = if f.multiple { usize::MAX } else { 1 };
            Answer::Given { chosen: a.chosen.iter().filter(known).take(most).cloned().collect(), text: a.own.trim().into() }
        })
    };
    card.fields.iter().map(one).collect()
}

fn tool(c: &Call, state: ToolState, output: Option<&Output>) -> ToolCall {
    let words = c.name.replace(['_', '-'], " ");
    let mut letters = words.chars();
    let title = letters.next().map(|l| l.to_uppercase().chain(letters).collect()).unwrap_or_default();
    let mut content: Vec<ToolContent> = output.iter().filter(|o| !o.text.trim().is_empty()).map(|o| ToolContent::Text { text: o.text.clone() }).collect();
    content.extend(output.into_iter().flat_map(|o| &o.images).map(|i| ToolContent::Image { kind: i.kind.clone(), data: i.data.clone() }));
    ToolCall { call: c.id.clone(), title, kind: "other".into(), state, files: vec![], input: serde_json::from_str(&c.input).ok().map(Json), content }
}
