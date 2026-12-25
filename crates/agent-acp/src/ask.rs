//! Questions of the agent, as a form. Every client that shows the session and knows forms is asked, and the first answer counts.
use crate::acp::Inner;
use crate::line::Line;
use agent_client_protocol::v1::schema::{
    CreateElicitationRequest, CreateElicitationResponse, ElicitationAction, ElicitationContentValue, ElicitationFormMode, ElicitationSchema,
    ElicitationSessionScope, EnumOption, MultiSelectPropertySchema, StringPropertySchema, ToolCallId,
};
use agent_core::{Answer, Ask, Asked, Question};
use async_trait::async_trait;
use futures_util::{StreamExt, stream::FuturesUnordered};
use std::collections::{BTreeMap, HashSet};
use std::sync::{Arc, Weak};
use tokio::sync::oneshot;

pub struct Asks(pub Weak<Inner>);

#[async_trait]
impl Ask for Asks {
    async fn ask(&self, session: &str, call: &str, questions: &[Question]) -> Asked {
        let Some(mut changed) = self.0.upgrade().map(|a| a.changed.subscribe()) else { return Asked::Later };
        let mut asked: HashSet<u64> = HashSet::new();
        // Said that they know forms, but do not.
        let mut cannot: HashSet<u64> = HashSet::new();
        let mut waiting = FuturesUnordered::new();
        loop {
            changed.borrow_and_update();
            let Some(lines) = self.0.upgrade().map(|a| a.lines_of(session)) else { return Asked::Later };
            let forms: Vec<&Arc<Line>> = lines.iter().filter(|l| l.can().form && !cannot.contains(&l.id)).collect();
            if forms.is_empty() {
                // The user reads the question and answers with a message.
                for l in &lines {
                    l.say(session, &as_text(questions));
                }
                return Asked::Later;
            }
            for l in forms {
                if asked.insert(l.id) {
                    let (id, answer) = (l.id, send(l, session, call, questions));
                    waiting.push(async move { (id, answer.await) });
                }
            }
            tokio::select! {
                Some((id, answer)) = waiting.next() => match answer {
                    Ok(Ok(r)) => return read(questions, r),
                    Ok(Err(e)) => {
                        tracing::warn!(session, code = i32::from(e.code), "A client could not show a question.");
                        cannot.insert(id);
                    }
                    // It is gone.
                    Err(_) => {
                        cannot.insert(id);
                    }
                },
                _ = changed.changed() => {}
            }
        }
    }
}

type Reply = Result<CreateElicitationResponse, agent_client_protocol::Error>;
/// If the receiver is dropped, the question is taken back.
fn send(l: &Line, session: &str, call: &str, questions: &[Question]) -> oneshot::Receiver<Reply> {
    let (mut tell, told) = oneshot::channel();
    let scope = ElicitationSessionScope::new(session.to_owned()).tool_call_id(Some(ToolCallId::from(call.to_owned())));
    let message = match questions {
        [q] => q.question.clone(),
        q => format!("The agent has {} questions.", q.len()),
    };
    let request = CreateElicitationRequest::new(ElicitationFormMode::new(scope, form(questions)), message);
    l.after(move |cx| {
        if tell.is_closed() {
            return;
        }
        let answer = cx.send_request(request).block_task();
        tokio::spawn(async move {
            let r = tokio::select! {
                r = answer => r,
                _ = tell.closed() => return,
            };
            let _ = tell.send(r);
        });
    });
    told
}

/// The same names of fields as the adapter of Claude Code, so that one card of a client fits both.
fn form(questions: &[Question]) -> ElicitationSchema {
    let mut form = ElicitationSchema::new();
    for (i, q) in questions.iter().enumerate() {
        // With one question, it is the message already.
        let text = (questions.len() > 1).then(|| q.question.clone());
        let name = format!("question_{i}");
        let mut seen = HashSet::new();
        let options = q.options.iter().filter(|o| !o.trim().is_empty() && seen.insert(*o));
        let options: Vec<EnumOption> = options.map(|o| EnumOption::new(o.clone(), o.clone())).collect();
        if options.is_empty() {
            form = form.property(name, StringPropertySchema::new().title(text.clone().unwrap_or("Answer".into())).description(text), false);
            continue;
        }
        let title = if questions.len() > 1 { format!("Question {}", i + 1) } else { "Answer".into() };
        form = match q.multiple {
            true => form.property(name.clone(), MultiSelectPropertySchema::titled(options).title(title).description(text), false),
            false => form.property(name.clone(), StringPropertySchema::new().title(title).description(text).one_of(options), false),
        };
        let own = StringPropertySchema::new().title("Other".to_owned()).description("Your own answer, or a note to the one above.".to_owned());
        form = form.property(format!("{name}_custom"), own, false);
    }
    form
}
fn read(questions: &[Question], r: CreateElicitationResponse) -> Asked {
    if r.meta.as_ref().is_some_and(|m| m.get("io.twodb/away").is_some_and(|a| a == true)) {
        return Asked::Away;
    }
    let content = match r.action {
        ElicitationAction::Accept(a) => a.content.unwrap_or_default(),
        ElicitationAction::Cancel => return Asked::Stop,
        // Declined.
        _ => BTreeMap::new(),
    };
    let texts = |name: &str| match content.get(name) {
        Some(ElicitationContentValue::String(t)) => vec![t.clone()],
        Some(ElicitationContentValue::StringArray(all)) => all.clone(),
        Some(ElicitationContentValue::Integer(n)) => vec![n.to_string()],
        Some(ElicitationContentValue::Number(n)) => vec![n.to_string()],
        Some(ElicitationContentValue::Boolean(b)) => vec![b.to_string()],
        _ => vec![],
    };
    let one = |(i, q): (usize, &Question)| {
        // What is no option is own text.
        let (chosen, mut own): (Vec<String>, Vec<String>) = texts(&format!("question_{i}")).into_iter().partition(|t| q.options.contains(t));
        own.extend(texts(&format!("question_{i}_custom")));
        let text = own.iter().map(|t| t.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n");
        if chosen.is_empty() && text.is_empty() { Answer::Skipped } else { Answer::Given { chosen, text } }
    };
    Asked::Answers(questions.iter().enumerate().map(one).collect())
}
pub fn as_text(questions: &[Question]) -> String {
    let one = |q: &Question| {
        let options: String = q.options.iter().map(|o| format!("\n- {o}")).collect();
        format!("{}{options}\n\n", q.question)
    };
    format!("\n\n{}", questions.iter().map(one).collect::<String>())
}
