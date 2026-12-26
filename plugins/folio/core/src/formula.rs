//! The language of formulas: reading a text, and what types fit together. The SQL comes from [`make`](crate::make).
//!
//! Columns are written as `{id}`. Nothing here ever fails with a crash, no matter what somebody typed.
use folio_api::{Column, ColumnKind as K};
use twodb_contract::prelude::*;

/// Letters in a formula.
const LONGEST: usize = 10_000;
/// Brackets, functions and signs in each other.
const DEEPEST: usize = 60;
pub const ARGUMENTS: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Type {
    Text,
    Number,
    Checkbox,
    Day,
    Time,
}
impl Type {
    /// As in `FormulaCheck::gives` and `ColumnInfo::gives`.
    pub fn name(self) -> &'static str {
        match self {
            Type::Text => "text",
            Type::Number => "number",
            Type::Checkbox => "checkbox",
            Type::Day => "day",
            Type::Time => "time",
        }
    }
    /// The kind of column that has the same filters, sorting, groups and totals.
    pub fn like(self) -> K {
        match self {
            Type::Text => K::Text,
            Type::Number => K::Number { decimals: 0, unit: String::new() },
            Type::Checkbox => K::Checkbox,
            Type::Day => K::Day,
            Type::Time => K::Time,
        }
    }
    pub fn is_date(self) -> bool {
        matches!(self, Type::Day | Type::Time)
    }
}

/// What is wrong, for the user, and where.
#[derive(Debug, Clone, PartialEq)]
pub struct Mistake {
    /// Bytes from the start of the text.
    pub at: usize,
    pub text: String,
}
fn wrong<T>(at: usize, text: impl Into<String>) -> Result<T, Mistake> {
    Err(Mistake { at, text: text.into() })
}
/// The place as JavaScript counts, for the caller.
pub fn place(text: &str, at: usize) -> u32 {
    text[..text.floor_char_boundary(at)].encode_utf16().count() as u32
}

#[derive(Debug, Clone, PartialEq)]
pub struct Node {
    pub at: usize,
    pub is: Is,
}
#[derive(Debug, Clone, PartialEq)]
pub enum Is {
    Number(f64),
    Text(String),
    Yes(bool),
    Column(Id<Column>),
    Minus(Box<Node>),
    Not(Box<Node>),
    /// `a + b - c`, or `a * b / c`. A list, so that a long sum is not deep. The sign of the first is not used.
    Row(Vec<(char, Node)>),
    /// The sign as in SQL.
    Compare(&'static str, Box<Node>, Box<Node>),
    And(Vec<Node>),
    Or(Vec<Node>),
    /// One of [`FUNCTIONS`].
    Call(&'static str, Vec<Node>),
}

/// The name of each function, and how many values it takes.
pub const FUNCTIONS: [(&str, usize, usize); 32] = [
    ("mod", 2, 2), ("round", 1, 2), ("floor", 1, 1), ("ceil", 1, 1), ("abs", 1, 1), ("min", 1, ARGUMENTS), ("max", 1, ARGUMENTS),
    ("and", 1, ARGUMENTS), ("or", 1, ARGUMENTS), ("not", 1, 1), ("if", 2, 3), ("empty", 1, 1),
    ("concat", 1, ARGUMENTS), ("lower", 1, 1), ("upper", 1, 1), ("length", 1, 1), ("contains", 2, 2), ("replace", 3, 3), ("left", 2, 2), ("right", 2, 2), ("trim", 1, 1),
    ("today", 0, 0), ("now", 0, 0), ("dateadd", 3, 3), ("datebetween", 3, 3), ("year", 1, 1), ("month", 1, 1), ("day", 1, 1), ("weekday", 1, 1), ("formatdate", 2, 2),
    ("true", 0, 0), ("false", 0, 0),
];

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Number(f64),
    Text(String),
    Column(Id<Column>),
    /// In small letters.
    Word(String),
    Sign(&'static str),
}
const SIGNS: [&str; 15] = ["<=", ">=", "!=", "<>", "==", "=", "<", ">", "+", "-", "*", "/", "(", ")", ","];

fn tokens(text: &str) -> Result<Vec<(usize, Token)>, Mistake> {
    let (mut all, mut at) = (vec![], 0);
    while let Some(c) = text[at..].chars().next() {
        let (from, rest) = (at, &text[at..]);
        at += c.len_utf8();
        let token = match c {
            c if c.is_whitespace() => continue,
            '{' => {
                let Some(end) = rest.find('}') else { return wrong(from, "The bracket { is not closed.") };
                at = from + end + 1;
                Token::Column(rest[1..end].parse().or_else(|_| wrong(from, "Choose a column from the list. Between { and } is its id."))?)
            }
            '"' | '\'' => {
                let (mut out, mut open) = (String::new(), true);
                let mut letters = rest[1..].chars();
                while let Some(l) = letters.next() {
                    at += l.len_utf8();
                    if l == c {
                        open = false;
                        break;
                    }
                    out.push(match l {
                        '\\' => match letters.next() {
                            Some(l) => {
                                at += l.len_utf8();
                                if l == 'n' { '\n' } else { l }
                            }
                            None => break,
                        },
                        '\0' => ' ',
                        l => l,
                    });
                }
                if open {
                    return wrong(from, format!("The text has no {c} at its end."));
                }
                Token::Text(out)
            }
            '\u{201c}'..='\u{201f}' | '\u{2018}'..='\u{201b}' | '«' | '»' => return wrong(from, "Write texts between straight quotes, like \"Done\"."),
            c if c.is_ascii_digit() || c == '.' => {
                let len = rest.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(rest.len());
                at = from + len;
                let digits = &rest[..len];
                if rest[len..].starts_with(|c: char| c.is_alphanumeric() || c == '_') {
                    return wrong(from, "A number and a word have to be apart.");
                }
                match digits.parse::<f64>().ok().filter(|_| digits.matches('.').count() < 2 && digits != ".").and_then(crate::cell::number) {
                    Some(n) => Token::Number(n),
                    None => return wrong(from, "Write a number like 1200.5."),
                }
            }
            c if c.is_alphabetic() || c == '_' => {
                let len = rest.find(|c: char| !c.is_alphanumeric() && c != '_').unwrap_or(rest.len());
                at = from + len;
                Token::Word(rest[..len].to_lowercase())
            }
            _ => match SIGNS.iter().find(|s| rest.starts_with(**s)) {
                Some(s) => {
                    at = from + s.len();
                    Token::Sign(match *s { "<>" => "!=", "==" => "=", s => s })
                }
                None => return wrong(from, format!("{c} has no meaning in a formula.")),
            },
        };
        all.push((from, token));
    }
    Ok(all)
}

struct Reader {
    all: Vec<(usize, Token)>,
    next: usize,
    end: usize,
    deep: usize,
}
impl Reader {
    fn at(&self) -> usize {
        self.all.get(self.next).map_or(self.end, |t| t.0)
    }
    fn sign(&mut self, wanted: &[&'static str]) -> Option<&'static str> {
        match self.all.get(self.next) {
            Some((_, Token::Sign(s))) if wanted.contains(s) => {
                self.next += 1;
                Some(s)
            }
            _ => None,
        }
    }
    /// `and`, `or` between two values.
    fn word(&mut self, wanted: &str) -> bool {
        let there = matches!(self.all.get(self.next), Some((_, Token::Word(w))) if w == wanted);
        self.next += there as usize;
        there
    }
    fn deeper<T>(&mut self, f: impl FnOnce(&mut Self) -> Result<T, Mistake>) -> Result<T, Mistake> {
        if self.deep == DEEPEST {
            return wrong(self.at(), format!("More than {DEEPEST} brackets are in each other. Put a part of this into a formula of its own."));
        }
        self.deep += 1;
        let r = f(self);
        self.deep -= 1;
        r
    }

    fn any(&mut self) -> Result<Node, Mistake> {
        self.words("or", Is::Or, |r| r.words("and", Is::And, Self::not))
    }
    fn words(&mut self, word: &str, is: fn(Vec<Node>) -> Is, part: impl Fn(&mut Self) -> Result<Node, Mistake>) -> Result<Node, Mistake> {
        let at = self.at();
        let mut all = vec![part(self)?];
        while self.word(word) {
            all.push(part(self)?);
        }
        Ok(if all.len() == 1 { all.remove(0) } else { Node { at, is: is(all) } })
    }
    fn not(&mut self) -> Result<Node, Mistake> {
        let at = self.at();
        if !self.word("not") {
            return self.compare();
        }
        self.deeper(|r| Ok(Node { at, is: Is::Not(Box::new(r.not()?)) }))
    }
    fn compare(&mut self) -> Result<Node, Mistake> {
        const ALL: [&str; 6] = ["=", "!=", "<", "<=", ">", ">="];
        let left = self.row(&["+", "-"])?;
        let at = self.at();
        let Some(sign) = self.sign(&ALL) else { return Ok(left) };
        let right = self.row(&["+", "-"])?;
        let next = self.at();
        if self.sign(&ALL).is_some() {
            return wrong(next, "Compare two values at a time, and join them with \"and\".");
        }
        Ok(Node { at, is: Is::Compare(sign, Box::new(left), Box::new(right)) })
    }
    fn row(&mut self, signs: &[&'static str]) -> Result<Node, Mistake> {
        let sum = signs[0] == "+";
        let part = |r: &mut Self| if sum { r.row(&["*", "/"]) } else { r.minus() };
        let at = self.at();
        let mut all = vec![(' ', part(self)?)];
        while let Some(s) = self.sign(signs) {
            all.push((s.chars().next().unwrap_or(' '), part(self)?));
        }
        Ok(if all.len() == 1 { all.remove(0).1 } else { Node { at, is: Is::Row(all) } })
    }
    fn minus(&mut self) -> Result<Node, Mistake> {
        let at = self.at();
        match self.sign(&["-", "+"]) {
            Some("-") => self.deeper(|r| Ok(Node { at, is: Is::Minus(Box::new(r.minus()?)) })),
            Some(_) => self.deeper(Self::minus),
            None => self.one(),
        }
    }
    fn one(&mut self) -> Result<Node, Mistake> {
        let at = self.at();
        let Some((_, token)) = self.all.get(self.next).cloned() else { return wrong(at, if self.next == 0 { "Write a formula." } else { "Something is missing at the end." }) };
        self.next += 1;
        let is = match token {
            Token::Number(n) => Is::Number(n),
            Token::Text(t) => Is::Text(t),
            Token::Column(c) => Is::Column(c),
            Token::Sign("(") => {
                let inner = self.deeper(Self::any)?;
                self.close(at)?;
                return Ok(inner);
            }
            Token::Sign(s) => return wrong(at, format!("A value is missing before \"{s}\".")),
            Token::Word(w) => return self.call(at, &w),
        };
        Ok(Node { at, is })
    }
    fn close(&mut self, open: usize) -> Result<(), Mistake> {
        match self.sign(&[")"]) {
            Some(_) => Ok(()),
            None if self.next == self.all.len() => wrong(open, "This has no ) at its end."),
            None => wrong(self.at(), "Here should be a comma, a ), or a sign like +."),
        }
    }
    fn call(&mut self, at: usize, word: &str) -> Result<Node, Mistake> {
        let Some((name, least, most)) = FUNCTIONS.into_iter().find(|f| f.0 == word) else {
            let short: String = word.chars().take(30).collect();
            return wrong(at, format!("There is no function \"{short}\". Texts are written between quotes, and columns are chosen from the list."));
        };
        let open = self.sign(&["("]).is_some();
        if name == "true" || name == "false" {
            if open {
                self.close(at)?;
            }
            return Ok(Node { at, is: Is::Yes(name == "true") });
        }
        if !open {
            return wrong(at, format!("After \"{name}\" comes a bracket: {name}(..)."));
        }
        let mut all = vec![];
        if self.sign(&[")"]).is_none() {
            loop {
                all.push(self.deeper(Self::any)?);
                if all.len() > ARGUMENTS {
                    return wrong(at, format!("{name} takes at most {ARGUMENTS} values."));
                }
                if self.sign(&[","]).is_none() {
                    break;
                }
            }
            self.close(at)?;
        }
        if all.len() < least || all.len() > most {
            let many = |n| if n == 1 { "1 value".to_string() } else { format!("{n} values") };
            let takes = if least == most { many(least) } else if most == ARGUMENTS { format!("at least {}", many(least)) } else { format!("{least} or {most} values") };
            return wrong(at, format!("{name} takes {}, not {}.", if most == 0 { "no value".into() } else { takes }, all.len()));
        }
        let mut one = || Box::new(all.remove(0));
        Ok(Node { at, is: match name {
            "not" => Is::Not(one()),
            "and" => Is::And(all),
            "or" => Is::Or(all),
            _ => Is::Call(name, all),
        } })
    }
}

/// Only what is written. Whether its columns exist and types fit is for [`make`](crate::make).
pub fn read(text: &str) -> Result<Node, Mistake> {
    if text.len() > LONGEST {
        return wrong(0, format!("A formula has at most {LONGEST} letters."));
    }
    let mut r = Reader { all: tokens(text)?, next: 0, end: text.trim_end().len(), deep: 0 };
    let node = r.any()?;
    match r.all.get(r.next) {
        None => Ok(node),
        Some((at, Token::Sign(")"))) => wrong(*at, "This ) closes nothing."),
        Some((at, _)) => wrong(*at, "A sign like + or a comma is missing before this."),
    }
}
/// The columns that a formula names. None if it cannot be read.
pub fn columns(text: &str) -> Vec<Id<Column>> {
    let all = tokens(text).unwrap_or_default().into_iter();
    all.filter_map(|t| match t.1 { Token::Column(c) => Some(c), _ => None }).collect()
}
/// The same formula with other columns, for a copy of its database.
pub fn with_columns(text: &str, new: &dyn Fn(Id<Column>) -> Id<Column>) -> String {
    let (mut out, mut from) = (String::new(), 0);
    for (at, t) in tokens(text).unwrap_or_default() {
        if let Token::Column(c) = t {
            out.push_str(&text[from..at]);
            out.push_str(&format!("{{{}}}", new(c)));
            from = at + text[at..].find('}').map_or(0, |n| n + 1);
        }
    }
    out + &text[from..]
}
