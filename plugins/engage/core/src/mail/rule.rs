use super::Person;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Condition {
    pub field: Field,
    /// Large and small letters are the same.
    pub has: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Field {
    /// Part of the name or address. A complete address or `@example.org` has to fit exactly.
    From,
    /// The same for recipients and cc.
    To,
    Subject,
    Text,
    /// With some text: part of the name of a file, e.g. `.pdf`.
    HasFile,
}
/// The mail, as far as rules look at it.
#[derive(Debug, Clone, Default)]
pub struct RuleMail<'a> {
    pub sender: Option<&'a Person>,
    /// Also cc.
    pub recipients: Vec<&'a Person>,
    pub subject: &'a str,
    pub text: &'a str,
    /// Names of the files, without pictures inside the text.
    pub files: Vec<&'a str>,
}

/// Whether all of them fit. A rule without conditions fits nothing, so that a half-finished one does no harm.
pub fn matches(conditions: &[Condition], mail: &RuleMail) -> bool {
    !conditions.is_empty() && conditions.iter().all(|c| one(c, mail))
}
fn one(c: &Condition, mail: &RuleMail) -> bool {
    let has = c.has.trim().to_lowercase();
    if has.is_empty() {
        return c.field == Field::HasFile && !mail.files.is_empty();
    }
    let within = |s: &str| s.to_lowercase().contains(&has);
    let person = |p: &&Person| match has.split_once('@') {
        Some(("", _)) => p.plain().ends_with(&has),
        Some((_, domain)) if domain.contains('.') && !has.contains(' ') => p.plain() == has,
        _ => within(&p.name) || within(&p.address),
    };
    match c.field {
        Field::From => mail.sender.iter().any(person),
        Field::To => mail.recipients.iter().any(person),
        Field::Subject => within(mail.subject),
        Field::Text => within(mail.text),
        Field::HasFile => mail.files.iter().any(|f| within(f)),
    }
}
