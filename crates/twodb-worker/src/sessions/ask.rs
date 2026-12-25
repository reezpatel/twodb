//! Questions of agents: from the form of ACP to a card, and from what the user chose to the reply.
use agent_client_protocol::v1::schema::*;
use std::collections::BTreeMap;
use worker_api::{Answered, ChoiceInfo, QuestionCard, QuestionField, WorkerError as E};

/// The only field if a page is to be opened.
const OPENED: &str = "opened";
const OWN: &str = "_custom";

/// `None`: this kind is not known.
pub fn card(id: String, r: &CreateElicitationRequest) -> Option<QuestionCard> {
    let (fields, url) = match &r.mode {
        ElicitationMode::Form(f) => (fields(&f.requested_schema)?, None),
        ElicitationMode::Url(u) => {
            let field = QuestionField {
                id: OPENED.into(), text: "Did you open it?".into(), options: vec![choice("yes", "Yes")], multiple: false, own: false, kind: "yes_no".into(), required: false,
            };
            (vec![field], Some(u.url.clone()))
        }
        _ => return None,
    };
    Some(QuestionCard { question: id, text: r.message.clone(), fields, url })
}
fn choice(value: &str, name: &str) -> ChoiceInfo {
    ChoiceInfo { value: value.into(), name: name.into() }
}
fn fields(s: &ElicitationSchema) -> Option<Vec<QuestionField>> {
    let mut out = vec![];
    for (id, p) in &s.properties {
        // A field for an own answer belongs to the one before it.
        if id.strip_suffix(OWN).is_some_and(|of| s.properties.contains_key(of)) {
            continue;
        }
        let all = |o: &Vec<EnumOption>| o.iter().map(|o| choice(&o.value, &o.title)).collect::<Vec<_>>();
        let same = |v: &Vec<String>| v.iter().map(|v| choice(v, v)).collect::<Vec<_>>();
        let (title, about, options, multiple, kind) = match p {
            ElicitationPropertySchema::String(p) => {
                let options = p.one_of.as_ref().map(all).or(p.enum_values.as_ref().map(same)).unwrap_or_default();
                (&p.title, &p.description, options, false, "text")
            }
            ElicitationPropertySchema::Array(p) => {
                let options = match &p.items {
                    MultiSelectItems::Titled(t) => all(&t.options),
                    MultiSelectItems::String(s) => same(&s.values),
                    _ => return None,
                };
                (&p.title, &p.description, options, true, "text")
            }
            ElicitationPropertySchema::Number(p) => (&p.title, &p.description, vec![], false, "number"),
            ElicitationPropertySchema::Integer(p) => (&p.title, &p.description, vec![], false, "number"),
            ElicitationPropertySchema::Boolean(p) => (&p.title, &p.description, vec![choice("true", "Yes"), choice("false", "No")], false, "yes_no"),
            _ => return None,
        };
        let own = s.properties.contains_key(&format!("{id}{OWN}")) || (options.is_empty() && !multiple);
        let text = about.clone().filter(|t| !t.is_empty()).or(title.clone()).unwrap_or(id.clone());
        let required = s.required.as_ref().is_some_and(|r| r.contains(id));
        out.push(QuestionField { id: id.clone(), text, options, multiple, own, kind: kind.into(), required });
    }
    // `question_10` after `question_9`.
    let number = |id: &str| id.rsplit('_').next().and_then(|n| n.parse::<u32>().ok()).unwrap_or(0);
    out.sort_by_key(|f| number(&f.id));
    Some(out)
}

/// What the agent gets. `Wrong`: the user has to look at it again.
pub fn reply(r: &CreateElicitationRequest, card: &QuestionCard, answers: &[Answered]) -> Result<CreateElicitationResponse, E> {
    let wrong = |f: &QuestionField, why: &str| E::Wrong { why: format!("{}: {why}", f.text) };
    let accepted = |content| Ok(CreateElicitationResponse::new(ElicitationAction::Accept(content)));
    if card.url.is_some() {
        let opened = answers.iter().any(|a| a.field == OPENED && a.chosen.iter().any(|c| c == "yes"));
        return if opened { accepted(ElicitationAcceptAction::new()) } else { Ok(CreateElicitationResponse::new(ElicitationAction::Decline)) };
    }
    let ElicitationMode::Form(form) = &r.mode else { return Ok(CreateElicitationResponse::new(ElicitationAction::Decline)) };
    let mut content: BTreeMap<String, ElicitationContentValue> = BTreeMap::new();
    let mut missing = None;
    for f in &card.fields {
        let a = answers.iter().find(|a| a.field == f.id);
        let own = a.map_or("", |a| a.own.trim());
        let chosen: Vec<String> = a.map(|a| a.chosen.clone()).unwrap_or_default();
        if chosen.iter().any(|c| !f.options.iter().any(|o| o.value == *c)) {
            return Err(wrong(f, "this is not one of the choices."));
        }
        if !f.multiple && chosen.len() > 1 {
            return Err(wrong(f, "only one can be chosen."));
        }
        if !own.is_empty() && !f.own {
            return Err(wrong(f, "only one of the choices is possible."));
        }
        if chosen.is_empty() && own.is_empty() {
            missing = missing.or(f.required.then_some(f));
            continue;
        }
        let extra = form.requested_schema.properties.contains_key(&format!("{}{OWN}", f.id));
        if !own.is_empty() && extra {
            content.insert(format!("{}{OWN}", f.id), own.into());
        }
        let one = chosen.first().cloned().or_else(|| (!extra).then(|| own.to_owned()));
        let value: ElicitationContentValue = match (form.requested_schema.properties.get(&f.id), one) {
            (_, None) => continue,
            (Some(ElicitationPropertySchema::Array(_)), _) => chosen.into(),
            (Some(ElicitationPropertySchema::Integer(_)), Some(t)) => t.parse::<i64>().map_err(|_| wrong(f, "this is not a whole number."))?.into(),
            (Some(ElicitationPropertySchema::Number(_)), Some(t)) => {
                let n = t.parse::<f64>().ok().filter(|n| n.is_finite());
                n.ok_or_else(|| wrong(f, "this is not a number."))?.into()
            }
            (Some(ElicitationPropertySchema::Boolean(_)), Some(t)) => (t == "true").into(),
            (_, Some(t)) => t.into(),
        };
        content.insert(f.id.clone(), value);
    }
    match missing {
        _ if content.is_empty() => Ok(CreateElicitationResponse::new(ElicitationAction::Decline)),
        Some(f) => Err(wrong(f, "this has to be answered.")),
        None => accepted(ElicitationAcceptAction::new().content(content)),
    }
}
/// While the user is away: the first option of each, which is the recommended one. What has none stays empty.
pub fn first_options(card: &QuestionCard) -> Vec<Answered> {
    let first = |f: &QuestionField| f.options.first().filter(|_| card.url.is_none()).map(|o| Answered { field: f.id.clone(), chosen: vec![o.value.clone()], own: String::new() });
    card.fields.iter().filter_map(first).collect()
}
/// For an agent that does not wait for it any more.
pub fn as_text(card: &QuestionCard, answers: &[Answered]) -> String {
    let mut out = format!("You asked: {}\n", card.text);
    for f in &card.fields {
        let a = answers.iter().find(|a| a.field == f.id);
        let name = |v: &String| f.options.iter().find(|o| o.value == *v).map_or(v.clone(), |o| o.name.clone());
        let mut said: Vec<String> = a.iter().flat_map(|a| &a.chosen).map(name).collect();
        said.extend(a.map(|a| a.own.trim().to_owned()).filter(|o| !o.is_empty()));
        let said = if said.is_empty() { "Skipped, decide yourself and say what you chose.".into() } else { said.join(", ") };
        let question = if card.fields.len() > 1 { format!("{}: ", f.text) } else { String::new() };
        out.push_str(&format!("\n{question}{said}"));
    }
    out
}
/// The same question, asked again.
pub fn same(a: &QuestionCard, b: &QuestionCard) -> bool {
    QuestionCard { question: String::new(), ..a.clone() } == QuestionCard { question: String::new(), ..b.clone() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn form(s: ElicitationSchema) -> CreateElicitationRequest {
        CreateElicitationRequest::new(ElicitationFormMode::new(ElicitationSessionScope::new("s"), s), "Which?")
    }
    fn content(r: CreateElicitationResponse) -> serde_json::Value {
        serde_json::to_value(r).unwrap()
    }
    fn answer(field: &str, chosen: &[&str], own: &str) -> Answered {
        Answered { field: field.into(), chosen: chosen.iter().map(|c| c.to_string()).collect(), own: own.into() }
    }
    #[test]
    fn forms() {
        let options = || vec![EnumOption::new("a", "A!"), EnumOption::new("b", "B!")];
        let mut s = ElicitationSchema::new();
        for i in 0..11 {
            s = s.property(format!("question_{i}"), StringPropertySchema::new().title(format!("Q{i}")).one_of(options()), false);
        }
        s = s.property("question_1_custom", StringPropertySchema::new(), false);
        s = s.property("question_2", MultiSelectPropertySchema::titled(options()).title("Many".to_owned()), false);
        s = s.property("question_3", IntegerPropertySchema::new().title("Number".to_owned()), false);
        s = s.property("question_4", BooleanPropertySchema::new(), false);
        let r = form(s);
        let c = card("q".into(), &r).unwrap();
        assert_eq!(c.fields.iter().map(|f| f.text.as_str()).collect::<Vec<_>>()[..5], ["Q0", "Q1", "Many", "Number", "question_4"]);
        assert_eq!((c.fields.len(), c.fields[10].id.as_str()), (11, "question_10"));
        assert_eq!(c.fields.iter().map(|f| f.own).collect::<Vec<_>>()[..5], [false, true, false, true, false]);
        let given = [answer("question_1", &["a"], " mine "), answer("question_2", &["b", "a"], ""), answer("question_3", &[], "7"), answer("question_4", &["false"], "")];
        let v = content(reply(&r, &c, &given).unwrap());
        assert_eq!(v["action"], "accept");
        assert_eq!(v["content"], serde_json::json!({ "question_1": "a", "question_1_custom": "mine", "question_2": ["b", "a"], "question_3": 7, "question_4": false }));
        for bad in [answer("question_0", &["c"], ""), answer("question_0", &["a", "b"], ""), answer("question_0", &[], "x"), answer("question_3", &[], "x")] {
            assert!(matches!(reply(&r, &c, &[bad]), Err(E::Wrong { .. })));
        }
        assert_eq!(content(reply(&r, &c, &[]).unwrap())["action"], "decline");
        // Only own text, where there is a field for it.
        assert_eq!(content(reply(&r, &c, &[answer("question_1", &[], "x")]).unwrap())["content"], serde_json::json!({ "question_1_custom": "x" }));
        assert_eq!(first_options(&c).len(), 10);
    }
    #[test]
    fn required_and_pages() {
        let r = form(ElicitationSchema::new().property("a", StringPropertySchema::new(), true).property("b", StringPropertySchema::new(), false));
        let c = card("q".into(), &r).unwrap();
        assert!(reply(&r, &c, &[answer("b", &[], "x")]).is_err());
        assert_eq!(content(reply(&r, &c, &[]).unwrap())["action"], "decline");
        assert!(as_text(&c, &[answer("b", &[], "x")]).ends_with("a: Skipped, decide yourself and say what you chose.\nb: x"));
        let r = CreateElicitationRequest::new(ElicitationUrlMode::new(ElicitationSessionScope::new("s"), "1", "https://x"), "Sign in");
        let c = card("q".into(), &r).unwrap();
        assert_eq!(c.url.as_deref(), Some("https://x"));
        assert_eq!(content(reply(&r, &c, &[answer("opened", &["yes"], "")]).unwrap())["action"], "accept");
        assert_eq!(content(reply(&r, &c, &[]).unwrap())["action"], "decline");
        assert!(first_options(&c).is_empty());
    }
}
