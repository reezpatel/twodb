//! What is wrong with a graph.
use crate::{MOST_STEPS, around, step, times, ways, words};
use kinetic_api::{Does, Graph, On, Problem, Step, Until};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};

/// The names that expressions know, besides those of a loop.
const KNOWN: [&str; 4] = ["trigger", "steps", "run", "now"];
const IN_LOOP: [&str; 3] = ["entry", "round", "loops"];
/// They come from Jinja.
const FUNCTIONS: [&str; 4] = ["range", "dict", "debug", "namespace"];

/// What the server knows.
pub trait Known {
    fn event(&self, name: &str) -> bool;
    /// The fields that an action needs, or `None` if there is no such action.
    fn action(&self, name: &str) -> Option<Vec<String>>;
}

struct Found(Vec<Problem>);
impl Found {
    fn add(&mut self, step: Option<&str>, field: Option<&str>, text: impl Into<String>, stops: bool) {
        self.0.push(Problem { step: step.map(Into::into), field: field.map(Into::into), text: text.into(), stops });
    }
}

pub fn check(g: &Graph, known: &impl Known) -> Vec<Problem> {
    let mut f = Found(vec![]);
    if g.triggers.is_empty() {
        f.add(None, None, "Nothing starts this workflow. Add a trigger.", true);
    }
    if g.steps.is_empty() {
        f.add(None, None, "This workflow has no steps.", true);
    }
    if g.steps.len() > MOST_STEPS {
        f.add(None, None, format!("A workflow can have {MOST_STEPS} steps."), true);
        return f.0;
    }
    let mut ids = HashSet::new();
    for id in g.triggers.iter().map(|t| &t.id).chain(g.steps.iter().map(|s| &s.id)) {
        if id.is_empty() || !ids.insert(id) {
            f.add(Some(id), None, "Two parts have the same id.", true);
            return f.0;
        }
    }
    let mut names = HashSet::new();
    for s in &g.steps {
        let good = s.name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') && s.name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && s.name.len() <= 60;
        if !good {
            f.add(Some(&s.id), Some("name"), "A name has only letters, digits and _, and does not begin with a digit.", true);
        } else if !names.insert(&s.name) {
            f.add(Some(&s.id), Some("name"), format!("There is another step \"{}\".", s.name), true);
        }
        if let Some(l) = &s.inside
            && !step(g, l).is_some_and(|l| matches!(l.does, Does::ForEach { .. }))
        {
            f.add(Some(&s.id), None, "The loop of this step does not exist.", true);
        }
        if around(g, s).iter().any(|l| l.id == s.id) {
            f.add(Some(&s.id), None, "This loop is inside of itself.", true);
        }
    }
    lines(g, &mut f);
    for t in &g.triggers {
        trigger(t, known, &mut f);
    }
    if f.0.iter().any(|p| p.stops && p.step.is_some()) && has_circle(g) {
        return f.0;
    }
    for s in &g.steps {
        does(g, s, known, &mut f);
    }
    f.0
}

fn lines(g: &Graph, f: &mut Found) {
    for l in &g.lines {
        let Some(to) = step(g, &l.to) else {
            f.add(None, None, "A line leads to nothing.", true);
            continue;
        };
        if g.triggers.iter().any(|t| t.id == l.from) {
            if to.inside.is_some() {
                f.add(Some(&to.id), None, "A trigger cannot lead into a loop.", true);
            }
            if l.way.is_some() {
                f.add(Some(&to.id), None, "A trigger has only one way out.", true);
            }
            continue;
        }
        let Some(from) = step(g, &l.from) else {
            f.add(Some(&to.id), None, "A line comes from nothing.", true);
            continue;
        };
        if from.inside != to.inside {
            f.add(Some(&to.id), None, "A line cannot lead into a loop or out of it.", true);
        }
        if !ways(from).contains(&l.way) {
            let way = l.way.as_deref().unwrap_or("the usual one");
            f.add(Some(&from.id), None, format!("This step has no way \"{way}\", but a line uses it."), true);
        }
    }
    if has_circle(g) {
        f.add(None, None, "The lines go in a circle. To repeat something, use \"for each\".", true);
    }
    for s in &g.steps {
        if s.inside.is_none() && !g.lines.iter().any(|l| l.to == s.id) {
            f.add(Some(&s.id), None, "No line leads to this step, so it never runs.", false);
        }
        if matches!(s.does, Does::ForEach { .. }) && !g.steps.iter().any(|i| i.inside.as_ref() == Some(&s.id)) {
            f.add(Some(&s.id), None, "There is nothing in this loop.", false);
        }
    }
}
fn has_circle(g: &Graph) -> bool {
    let mut left: HashMap<&str, usize> = g.steps.iter().map(|s| (&*s.id, 0)).collect();
    let between: Vec<_> = g.lines.iter().filter(|l| step(g, &l.from).is_some() && step(g, &l.to).is_some()).collect();
    for l in &between {
        *left.get_mut(&*l.to).unwrap() += 1;
    }
    let mut free: Vec<&str> = left.iter().filter(|(_, n)| **n == 0).map(|(s, _)| *s).collect();
    let mut seen = 0;
    while let Some(s) = free.pop() {
        seen += 1;
        for l in between.iter().filter(|l| l.from == s) {
            let n = left.get_mut(&*l.to).unwrap();
            *n -= 1;
            if *n == 0 {
                free.push(&l.to);
            }
        }
    }
    seen < g.steps.len()
}

fn trigger(t: &kinetic_api::Trigger, known: &impl Known, f: &mut Found) {
    let id = Some(&*t.id);
    let when = |f: &mut Found, w: &Option<String>| {
        if let Some(w) = w {
            for p in paths(w, f, id, "when", true) {
                if !p.starts_with("trigger") && !FUNCTIONS.contains(&&*p) && p != "now" {
                    f.add(id, Some("when"), format!("\"{p}\" does not exist here. A condition knows \"trigger\"."), true);
                }
            }
        }
    };
    match &t.on {
        On::Call { .. } => {}
        On::Schedule { cron, zone, .. } => {
            if let Err(e) = times::next(cron, zone, 1_767_225_600_000) {
                f.add(id, Some("cron"), e, true);
            }
        }
        On::Event { event, when: w } => {
            if !known.event(event) {
                f.add(id, Some("event"), "This event does not exist on this server.", true);
            }
            when(f, w);
        }
        On::Webhook { signed, .. } => {
            if signed.as_ref().is_some_and(|s| s.header.trim().is_empty()) {
                f.add(id, Some("signed"), "The header with the signature is missing.", true);
            }
        }
    }
}

/// The paths in a text with `{{ .. }}`, or in a condition, which has no braces.
fn paths(text: &str, f: &mut Found, step: Option<&str>, field: &str, condition: bool) -> Vec<String> {
    let mut all = vec![];
    let pieces = match words::pieces(text) {
        Ok(p) => p,
        Err(e) => {
            f.add(step, Some(field), e, true);
            return all;
        }
    };
    let bare = condition && matches!(&*pieces, [words::Piece::Text(_)]);
    for p in pieces {
        let e = match p {
            words::Piece::Expression(e) => e,
            words::Piece::Text(t) if bare => t.trim(),
            words::Piece::Text(_) => continue,
        };
        match words::uses(e) {
            Ok(u) => all.extend(u),
            Err(e) => f.add(step, Some(field), e, true),
        }
    }
    all
}

/// The steps that are over for sure when this one begins, or were skipped.
fn before<'a>(g: &'a Graph, s: &'a Step) -> BTreeSet<&'a str> {
    let mut all = BTreeSet::new();
    for s in std::iter::once(s).chain(around(g, s)) {
        let mut look = vec![&*s.id];
        while let Some(id) = look.pop() {
            for l in g.lines.iter().filter(|l| l.to == id) {
                if let Some(from) = step(g, &l.from)
                    && all.insert(&*from.name)
                {
                    look.push(&from.id);
                }
            }
        }
    }
    all
}

fn does(g: &Graph, s: &Step, known: &impl Known, f: &mut Found) {
    let id = Some(&*s.id);
    let before = before(g, s);
    let in_loop = s.inside.is_some();
    let look = |f: &mut Found, field: &str, text: &str, condition: bool, extra: Option<&BTreeSet<&str>>, in_loop: bool| {
        for p in paths(text, f, id, field, condition) {
            let mut parts = p.split('.');
            let first = parts.next().unwrap_or_default();
            if first == "steps" {
                let Some(name) = parts.next() else { continue };
                if !before.contains(name) && !extra.is_some_and(|e| e.contains(name)) {
                    let text = match g.steps.iter().any(|s| s.name == name) {
                        true => format!("The step \"{name}\" does not come before this one."),
                        false => format!("There is no step \"{name}\"."),
                    };
                    f.add(id, Some(field), text, true);
                }
            } else if !KNOWN.contains(&first) && !FUNCTIONS.contains(&first) && !(in_loop && IN_LOOP.contains(&first)) {
                f.add(id, Some(field), format!("\"{first}\" does not exist here. There are {}.", if in_loop { "trigger, steps, run, now, entry, round and loops" } else { "trigger, steps, run and now" }), true);
            }
        }
    };
    let text = |f: &mut Found, field: &str, t: &str| look(f, field, t, false, None, in_loop);
    let test = |f: &mut Found, field: &str, t: &str| {
        if t.trim().is_empty() {
            f.add(id, Some(field), "The condition is missing.", true);
        } else {
            look(f, field, t, true, None, in_loop);
        }
    };
    let need = |f: &mut Found, field: &str, t: &str, what: &str| {
        if t.trim().is_empty() {
            f.add(id, Some(field), format!("{what} is missing."), true);
        } else {
            look(f, field, t, false, None, in_loop);
        }
    };
    let json = |f: &mut Found, field: &str, v: &Value| {
        let mut all = vec![];
        texts(v, field.into(), &mut all);
        for (field, t) in all {
            text(f, &field, t);
        }
    };
    if s.time_limit.is_some_and(|t| t == 0 || t > 90 * 24 * 3600) {
        f.add(id, Some("time_limit"), "A step may take from a second to 90 days.", true);
    }
    if s.tries > 20 {
        f.add(id, Some("tries"), "A step can be tried again 20 times.", true);
    }
    match &s.does {
        Does::Set { values } => json(f, "values", &values.0),
        Does::If { test: t } => test(f, "test", t),
        Does::Switch { cases } => {
            let mut seen = HashSet::new();
            if cases.is_empty() {
                f.add(id, Some("cases"), "There are no cases.", true);
            }
            for (i, c) in cases.iter().enumerate() {
                if c.name.trim().is_empty() || ["otherwise", "failed"].contains(&&*c.name) || !seen.insert(&c.name) {
                    f.add(id, Some(&format!("cases.{i}")), "Each case needs a name of its own, other than \"otherwise\" and \"failed\".", true);
                }
                test(f, &format!("cases.{i}"), &c.test);
            }
        }
        Does::ForEach { list, at_once, result } => {
            need(f, "list", list, "The list");
            if !(1..=10).contains(at_once) {
                f.add(id, Some("at_once"), "From 1 to 10 rounds can run at the same time.", true);
            }
            if let Some(r) = result {
                let inner: BTreeSet<&str> = g.steps.iter().filter(|i| i.inside.as_ref() == Some(&s.id)).map(|i| &*i.name).collect();
                look(f, "result", r, false, Some(&inner), true);
            }
        }
        Does::Merge { .. } => {}
        Does::Action { action, input } => match known.action(action) {
            None => f.add(id, Some("action"), "This action does not exist on this server.", true),
            Some(needs) => {
                for n in needs.iter().filter(|n| input.0[&***n].is_null() || input.0[&***n] == "") {
                    f.add(id, Some(&format!("input.{n}")), format!("\"{n}\" is missing."), true);
                }
                json(f, "input", &input.0);
            }
        },
        Does::Http { method, url, headers, query, body, .. } => {
            if !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].contains(&&**method) {
                f.add(id, Some("method"), "Use GET, POST, PUT, PATCH, DELETE or HEAD.", true);
            }
            need(f, "url", url, "The address");
            for (what, all) in [("headers", headers), ("query", query)] {
                all.iter().for_each(|(k, v)| text(f, &format!("{what}.{k}"), v));
            }
            if let Some(b) = body {
                json(f, "body", &b.0);
            }
        }
        Does::Wait { until } => match until {
            Until::Seconds { seconds } => need(f, "seconds", seconds, "The time"),
            Until::Time { at } => need(f, "at", at, "The time"),
            Until::Event { event, when, seconds } => {
                if !known.event(event) {
                    f.add(id, Some("event"), "This event does not exist on this server.", true);
                }
                // `event` is what came, everything else is from before.
                if let Some(w) = when {
                    for p in paths(w, f, id, "when", true) {
                        if p.split('.').next() != Some("event") {
                            look(f, "when", &format!("{{{{ {p} }}}}"), false, None, in_loop);
                        }
                    }
                }
                if *seconds == 0 || *seconds > 90 * 24 * 3600 {
                    f.add(id, Some("seconds"), "It can wait up to 90 days.", true);
                }
            }
        },
        Does::Approval { text: t, .. } => need(f, "text", t, "The question"),
        Does::Code { code, input, .. } => {
            if code.trim().is_empty() {
                f.add(id, Some("code"), "The code is missing.", true);
            }
            json(f, "input", &input.0);
        }
        Does::Command { command, folder, env, .. } => {
            if command.trim().is_empty() {
                f.add(id, Some("command"), "The command is missing.", true);
            }
            if command.contains("{{") {
                f.add(id, Some("command"), "Expressions do not work in a command. Give the value as a variable, and write \"$NAME\".", false);
            }
            text(f, "folder", folder);
            env.iter().for_each(|(k, v)| text(f, &format!("env.{k}"), v));
        }
        Does::Ask { model, prompt, .. } => {
            if model.is_empty() {
                f.add(id, Some("model"), "Choose a model.", true);
            }
            need(f, "prompt", prompt, "The question");
        }
        Does::Agent { model, instructions, prompt, tools, rounds, .. } => {
            if model.is_empty() {
                f.add(id, Some("model"), "Choose a model.", true);
            }
            text(f, "instructions", instructions);
            need(f, "prompt", prompt, "The task");
            text(f, "tools.folder", &tools.folder);
            if !(1..=100).contains(rounds) {
                f.add(id, Some("rounds"), "An agent can have from 1 to 100 rounds.", true);
            }
            for a in tools.actions.iter().filter(|a| known.action(a).is_none()) {
                f.add(id, Some("tools.actions"), format!("The action {a} does not exist on this server."), true);
            }
        }
        Does::Workflow { input, .. } => json(f, "input", &input.0),
        Does::Fail { text: t } => need(f, "text", t, "The message"),
    }
}
fn texts<'a>(v: &'a Value, at: String, out: &mut Vec<(String, &'a str)>) {
    match v {
        Value::String(s) => out.push((at, s)),
        Value::Array(all) => all.iter().enumerate().for_each(|(i, v)| texts(v, format!("{at}.{i}"), out)),
        Value::Object(o) => o.iter().for_each(|(k, v)| texts(v, format!("{at}.{k}"), out)),
        _ => {}
    }
}
