//! Which methods of plugins an agent may use, and finding them.

/// `tacktick.ticket.create`, or `tacktick.*` for all below it.
pub fn fits(rule: &str, method: &str) -> bool {
    match rule.strip_suffix('*') {
        Some(start) => start.ends_with('.') && method.starts_with(start),
        None => rule == method,
    }
}
pub fn is_rule(rule: &str) -> bool {
    let name = rule.strip_suffix(".*").unwrap_or(rule);
    !name.is_empty() && rule.len() <= 100 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}
/// `closed` wins. Without `only`, everything else is allowed.
pub fn allowed(closed: &[String], only: &[String], method: &str) -> bool {
    !closed.iter().any(|r| fits(r, method)) && (only.is_empty() || only.iter().any(|r| fits(r, method)))
}

pub struct Found<'a> {
    pub name: &'a str,
    pub about: &'a str,
}
fn words(text: &str) -> Vec<String> {
    let all = text.to_lowercase();
    let mut all: Vec<String> = all.split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 1).map(simple).collect();
    all.dedup();
    all
}
/// `tickets` finds `ticket`, `entries` finds `entry`.
fn simple(word: &str) -> String {
    match word {
        w if w.len() > 4 && w.ends_with("ies") => format!("{}y", &w[..w.len() - 3]),
        w if w.len() > 3 && w.ends_with('s') && !w.ends_with("ss") => w[..w.len() - 1].into(),
        w => w.into(),
    }
}
/// Verbs that mean the same. Plugins name things differently.
const SAME: [&[&str]; 9] = [
    &["list", "all", "find", "search", "query", "browse"],
    &["get", "read", "open", "show", "view"],
    &["create", "add", "new", "make", "insert"],
    &["save", "change", "update", "edit", "set", "rename"],
    &["delete", "remove", "trash"],
    &["mail", "email", "thread", "inbox"],
    &["task", "ticket", "issue", "todo"],
    &["event", "appointment", "meeting", "calendar"],
    &["chat", "message", "conversation"],
];
/// Best first. Nothing in `query` finds everything, by name.
pub fn search<'a>(all: impl IntoIterator<Item = Found<'a>>, query: &str) -> Vec<Found<'a>> {
    let asked = words(query);
    let score = |f: &Found| {
        let (name, about) = (words(f.name), words(f.about));
        let points = |w: &String| {
            let hit = |t: &[String], full: u32| match t {
                _ if t.contains(w) => full,
                _ if w.len() > 3 && t.iter().any(|x| x.starts_with(&**w)) => full / 2,
                _ => 0,
            };
            let direct = hit(&name, 12).max(hit(&about, 6));
            let same = || SAME.iter().filter(|s| s.contains(&&**w)).any(|s| name.iter().any(|n| s.contains(&&**n)));
            if direct == 0 && same() { 4 } else { direct }
        };
        let each: Vec<u32> = asked.iter().map(points).collect();
        // One that has all the words comes before one that has a single word often.
        each.iter().sum::<u32>() + 10 * each.iter().filter(|p| **p > 0).count() as u32
    };
    let mut found: Vec<(u32, Found)> = all.into_iter().map(|f| (score(&f), f)).filter(|(s, _)| *s > 0 || asked.is_empty()).collect();
    found.sort_by(|(a, x), (b, y)| b.cmp(a).then(x.name.cmp(y.name)));
    found.into_iter().map(|f| f.1).collect()
}
/// `ticket, label, board` for all methods of a plugin, so that an agent knows what to look for there.
pub fn things<'a>(methods: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut all: Vec<String> = vec![];
    for m in methods {
        let mut parts = m.split('.').skip(1);
        // `tacktick.board.list` is about boards, `engage.start` about nothing.
        if let (Some(thing), Some(_)) = (parts.next(), parts.next()) {
            let thing = simple(&thing.replace('_', " "));
            if !all.contains(&thing) {
                all.push(thing);
            }
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_allowed() {
        let rules = |r: &[&str]| r.iter().map(|r| r.to_string()).collect::<Vec<_>>();
        let (closed, only) = (rules(&["cord.*", "tacktick.ticket.delete"]), rules(&["tacktick.*", "cord.*", "folio.page.get"]));
        for (method, all, some) in [
            ("tacktick.ticket.create", true, true),
            ("tacktick.ticket.delete", false, false),
            ("cord.chat.list", false, false),
            ("cordial.x", true, false),
            ("folio.page.get", true, true),
            ("folio.page.get_more", true, false),
        ] {
            assert_eq!((allowed(&closed, &[], method), allowed(&closed, &only, method)), (all, some), "{method}");
        }
        assert!(is_rule("tacktick.*") && is_rule("a.b_c") && !is_rule("*") && !is_rule("") && !is_rule("a b"));
        assert!(!fits("tack*", "tacktick.x"));
    }
    #[test]
    fn finding() {
        let all = [
            ("tacktick.ticket.create", "Creates a ticket on a board."),
            ("tacktick.ticket.list", "Tickets of a board, open ones first."),
            ("tacktick.board.list", "All boards."),
            ("engage.thread.search", "Finds mail by words."),
            ("folio.page.create", "Makes a page."),
        ];
        let names = |q: &str| search(all.iter().map(|(name, about)| Found { name, about }), q).into_iter().map(|f| f.name).collect::<Vec<_>>();
        assert_eq!(names("create tickets")[0], "tacktick.ticket.create");
        assert_eq!(names("list the boards")[0], "tacktick.board.list");
        assert_eq!(names("email")[0], "engage.thread.search");
        assert_eq!(names("add task")[0], "tacktick.ticket.create");
        assert_eq!(names("").len(), 5);
        assert!(names("weather").is_empty());
        assert_eq!(things(["tacktick.ticket.create", "tacktick.tickets.move", "tacktick.board.list", "tacktick.start"]), ["ticket", "board"]);
    }
}
