//! From the words of ACP to those of the apps.
use agent_client_protocol::v1::schema::{self as acp, *};
use serde_json::Value;
use twodb_contract::Json;
use worker_api::{ChoiceInfo, CommandInfo, OptionInfo, PlanStep, Status, ToolContent, ToolState};

/// The name of a mode, for agents that have modes instead of an option for them.
pub const MODE: &str = "mode";

pub fn mark<'a>(m: &'a Option<Meta>, name: &str) -> Option<&'a Value> {
    m.as_ref()?.get(&format!("io.twodb/{name}"))
}
/// As it is written in JSON.
fn word(v: impl serde::Serialize) -> String {
    match serde_json::to_value(v) {
        Ok(Value::String(s)) => s,
        _ => "other".into(),
    }
}
pub fn text(b: &ContentBlock) -> String {
    match b {
        ContentBlock::Text(t) => t.text.clone(),
        ContentBlock::ResourceLink(l) => format!("[{}]({})", l.name, l.uri),
        ContentBlock::Resource(r) => match &r.resource {
            EmbeddedResourceResource::TextResourceContents(t) => t.text.clone(),
            EmbeddedResourceResource::BlobResourceContents(b) => format!("[{}]", b.uri),
            _ => String::new(),
        },
        ContentBlock::Image(i) => format!("[A picture: {}]", i.mime_type),
        ContentBlock::Audio(_) => "[Sound]".into(),
        _ => String::new(),
    }
}
/// One line of at most 100 letters.
pub fn line(t: &str) -> String {
    let t = t.trim();
    let first = t.lines().next().unwrap_or_default().trim_end();
    let short: String = first.chars().take(100).collect();
    if short.len() < t.len() { format!("{short} ..") } else { short }
}

pub fn tool(t: &acp::ToolCall, call: String) -> worker_api::ToolCall {
    let state = match t.status {
        ToolCallStatus::Pending => ToolState::Pending,
        ToolCallStatus::InProgress => ToolState::Running,
        ToolCallStatus::Completed => ToolState::Done,
        ToolCallStatus::Failed => ToolState::Failed,
        _ => ToolState::Running,
    };
    let path = |p: &std::path::Path| p.to_string_lossy().into_owned();
    let content = t.content.iter().filter_map(|c| match c {
        ToolCallContent::Content(c) => Some(match &c.content {
            ContentBlock::Image(i) => ToolContent::Image { kind: i.mime_type.clone(), data: i.data.clone() },
            b => ToolContent::Text { text: text(b) },
        }),
        ToolCallContent::Diff(d) => Some(ToolContent::Diff { path: path(&d.path), before: d.old_text.clone(), after: d.new_text.clone() }),
        _ => None,
    });
    let mut content: Vec<_> = content.collect();
    // Some agents tell the result only there.
    if let (true, ToolState::Done | ToolState::Failed, Some(Value::String(s))) = (content.is_empty(), state, &t.raw_output) {
        content.push(ToolContent::Text { text: s.clone() });
    }
    let kind = match t.kind {
        ToolKind::SwitchMode => "other".into(),
        k => word(k),
    };
    let mut files: Vec<String> = t.locations.iter().map(|l| path(&l.path)).collect();
    files.dedup();
    let input = t.raw_input.clone().filter(|v| !v.is_null()).map(Json);
    worker_api::ToolCall { call, title: t.title.clone(), kind, state, files, input, content }
}
/// What a running tool wrote so far, without the marks around it.
pub fn output(t: &acp::ToolCall) -> String {
    let texts = t.content.iter().filter_map(|c| match c {
        ToolCallContent::Content(c) => match &c.content {
            ContentBlock::Text(t) => Some(unfenced(&t.text)),
            _ => None,
        },
        _ => None,
    });
    texts.collect::<Vec<_>>().join("\n")
}
fn unfenced(t: &str) -> &str {
    let marks = t.len() - t.trim_start_matches('`').len();
    if marks < 3 {
        return t;
    }
    let inside = t[marks..].split_once('\n').and_then(|(_, rest)| rest.trim_end().strip_suffix(&t[..marks]));
    inside.map_or(t, |i| i.strip_suffix('\n').unwrap_or(i))
}
/// What came to `old`. `None`: it does not follow from it.
pub fn added<'a>(old: &str, new: &'a str) -> Option<&'a str> {
    if let Some(rest) = new.strip_prefix(old) {
        return Some(rest);
    }
    // The start was left out. A short overlap may be a coincidence.
    let (at, _) = old.char_indices().find(|(i, _)| new.starts_with(&old[*i..]))?;
    let both = old.len() - at;
    (both * 2 >= new.len()).then(|| &new[both..])
}

pub fn plan(p: &Plan) -> Vec<PlanStep> {
    p.entries.iter().map(|e| PlanStep { text: e.content.clone(), state: word(&e.status) }).collect()
}
pub fn commands(all: &[AvailableCommand]) -> Vec<CommandInfo> {
    let hint = |c: &AvailableCommand| match &c.input {
        Some(AvailableCommandInput::Unstructured(u)) => Some(u.hint.clone()).filter(|h| !h.is_empty()),
        _ => None,
    };
    let one = |c: &AvailableCommand| CommandInfo { name: c.name.trim_start_matches('/').into(), description: c.description.clone(), hint: hint(c), prompt: false };
    all.iter().map(one).collect()
}

pub fn options(all: &[SessionConfigOption], modes: Option<&SessionModeState>) -> Vec<OptionInfo> {
    let mut out: Vec<OptionInfo> = all.iter().filter_map(option).collect();
    // Many agents tell the same in both ways.
    if let Some(m) = modes.filter(|_| !out.iter().any(|o| o.category.as_deref() == Some(MODE))) {
        let choices = m.available_modes.iter().map(|m| ChoiceInfo::new(&*m.id.0, &m.name)).collect();
        out.push(OptionInfo { id: MODE.into(), name: "Mode".into(), category: Some(MODE.into()), value: m.current_mode_id.0.to_string(), choices });
    }
    out
}
fn option(o: &SessionConfigOption) -> Option<OptionInfo> {
    let choice = |c: &SessionConfigSelectOption| {
        // Only our own agent tells it.
        let known = c.meta.as_ref().and_then(|m| m.get("io.twodb/model"));
        let of = |name: &str| known.and_then(|k| k.get(name));
        ChoiceInfo { context: of("context").and_then(Value::as_u64), thinks: of("thinks").and_then(Value::as_bool) == Some(true), ..ChoiceInfo::new(&*c.value.0, &c.name) }
    };
    let (value, choices) = match &o.kind {
        SessionConfigKind::Select(s) => {
            let choices = match &s.options {
                SessionConfigSelectOptions::Ungrouped(all) => all.iter().map(choice).collect(),
                SessionConfigSelectOptions::Grouped(all) => all.iter().flat_map(|g| &g.options).map(choice).collect(),
                _ => return None,
            };
            (s.current_value.0.to_string(), choices)
        }
        SessionConfigKind::Boolean(b) => {
            let yes_no = [("true", "On"), ("false", "Off")];
            (b.current_value.to_string(), yes_no.map(|(value, name)| ChoiceInfo::new(value, name)).into())
        }
        _ => return None,
    };
    let category = o.category.as_ref().map(|c| match c {
        SessionConfigOptionCategory::ThoughtLevel => "thinking".into(),
        c => word(c),
    });
    Some(OptionInfo { id: o.id.0.to_string(), name: o.name.clone(), category, value, choices })
}
pub fn is_yes_no(o: &OptionInfo) -> bool {
    o.choices.iter().map(|c| c.value.as_str()).eq(["true", "false"])
}

pub fn stopped(r: StopReason) -> (Status, Option<String>) {
    let failed = |why: &str| (Status::Failed, Some(why.to_owned()));
    match r {
        StopReason::EndTurn => (Status::Done, None),
        StopReason::Cancelled => (Status::Stopped, None),
        StopReason::Refusal => failed("The model refused to answer."),
        StopReason::MaxTokens => failed("The limit of tokens is reached."),
        StopReason::MaxTurnRequests => failed("The agent took too many steps, or too much time."),
        _ => failed("The agent ended its turn for a reason that is not known here."),
    }
}
/// Of `_io.twodb/turn`, and of the reply when a session is opened again.
pub fn ended(v: &Value) -> (Status, Option<String>) {
    if let Some(why) = v["error"]["message"].as_str() {
        return (Status::Failed, Some(why.to_owned()));
    }
    match serde_json::from_value(v["stopReason"].clone()) {
        Ok(r) => stopped(r),
        Err(_) => (Status::Stopped, Some("The agent was started again.".into())),
    }
}
pub fn idle(r: Option<&IdleStopReason>) -> (Status, Option<String>) {
    match r {
        None | Some(IdleStopReason::EndTurn) => (Status::Done, None),
        Some(IdleStopReason::Cancelled) => stopped(StopReason::Cancelled),
        Some(IdleStopReason::Refusal) => stopped(StopReason::Refusal),
        Some(IdleStopReason::MaxTokens) => stopped(StopReason::MaxTokens),
        Some(IdleStopReason::MaxTurnRequests) => stopped(StopReason::MaxTurnRequests),
        Some(IdleStopReason::Error(e)) => (Status::Failed, Some(e.error.as_ref().map_or("It failed.".into(), |e| e.message.clone()))),
        Some(_) => (Status::Done, None),
    }
}
/// For the user.
pub fn error(e: &agent_client_protocol::Error) -> String {
    let more = e.data.as_ref().and_then(|d| d.as_str().or(d["details"].as_str()).or(d["message"].as_str()));
    match more.filter(|m| !e.message.contains(m)) {
        Some(m) if !e.message.is_empty() => format!("{}: {m}", e.message),
        Some(m) => m.to_owned(),
        None => e.message.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_was_added() {
        assert_eq!(added("ab", "abc"), Some("c"));
        assert_eq!(added("", "abc"), Some("abc"));
        assert_eq!(added("line 1\nline 2\n", "line 2\nline 3\n"), Some("line 3\n"));
        assert_eq!(added("abc", "xyz"), None);
        assert_eq!(added("abc", ""), None);
        assert_eq!(added("xyz a", "a and much more"), None);
        let (old, new) = ("ä".repeat(150), "ä".repeat(151));
        assert_eq!(added(&old, &new), Some("ä"));
    }
    #[test]
    fn marks_around_output() {
        assert_eq!(unfenced("```\na\n````\nb\n```"), "a\n````\nb");
        assert_eq!(unfenced("````sh\na\n````"), "a");
        assert_eq!(unfenced("plain"), "plain");
        assert_eq!(unfenced("```\nnot closed"), "```\nnot closed");
        assert_eq!(unfenced("```"), "```");
    }
    #[test]
    fn lines() {
        assert_eq!(line(" one \n two"), "one ..");
        assert_eq!(line(&"ä".repeat(101)), format!("{} ..", "ä".repeat(100)));
        assert_eq!(line("one"), "one");
    }
}
