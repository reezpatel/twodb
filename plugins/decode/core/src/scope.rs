//! What counts for a session or agent. The same for workers, the server and its plugins.
use crate::same_name;
use decode_api::*;
use twodb_contract::prelude::*;

/// Has a name, and is for some or for all.
pub trait Scoped {
    fn name(&self) -> &str;
    /// `None`: for all.
    fn scopes(&self) -> Option<&[Scope]>;
}
impl Scoped for PromptRow {
    fn name(&self) -> &str {
        &self.name
    }
    fn scopes(&self) -> Option<&[Scope]> {
        None
    }
}
macro_rules! scoped {
    ($($row:ty)*) => {$(
        impl Scoped for $row {
            fn name(&self) -> &str {
                &self.name
            }
            fn scopes(&self) -> Option<&[Scope]> {
                self.scopes.0.as_deref()
            }
        }
    )*};
}
scoped! { SkillRow McpServerRow SubagentRow }

/// Who does the work, e.g. a folder and its space.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Who {
    /// The folder or agent itself.
    pub local: Option<Scope>,
    pub space: Option<SpaceId>,
}
impl Who {
    /// The nearer, the larger. `None`: it does not count here.
    fn near(&self, scopes: Option<&[Scope]>) -> Option<u8> {
        let Some(all) = scopes else { return Some(0) };
        if self.local.as_ref().is_some_and(|l| all.contains(l)) {
            return Some(2);
        }
        let space = |s: &Scope| matches!(s, Scope::Space { id } if Some(*id) == self.space);
        all.iter().any(space).then_some(1)
    }
    pub fn has(&self, x: &impl Scoped) -> bool {
        self.near(x.scopes()).is_some()
    }
    /// Those that count, in their order. Of several with the same name only the nearest.
    pub fn pick<'a, R: Scoped>(&self, all: impl IntoIterator<Item = &'a R>) -> Vec<&'a R> {
        let mut out: Vec<(u8, &R)> = vec![];
        for x in all {
            let Some(near) = self.near(x.scopes()) else { continue };
            match out.iter_mut().find(|(_, o)| same_name(o.name(), x.name())) {
                // With the same distance the first one, so that it is always the same one.
                Some(old) if old.0 < near => *old = (near, x),
                Some(_) => {}
                None => out.push((near, x)),
            }
        }
        out.into_iter().map(|(_, x)| x).collect()
    }
}

/// For an agent that works in all spaces at once: what is for all or for a space, without `own` names. If several spaces have something
/// else with the same name, each gets the name of its space: `deploy-work`.
pub fn in_all_spaces<'a, R: Scoped>(all: impl IntoIterator<Item = &'a R>, spaces: &[(SpaceId, String)], own: &[&str]) -> Vec<(String, &'a R)> {
    let of = |x: &R| -> Option<Option<&str>> {
        let Some(scopes) = x.scopes() else { return Some(None) };
        // One that is for two spaces is still the same one.
        spaces.iter().find(|(id, _)| scopes.iter().any(|s| matches!(s, Scope::Space { id: i } if i == id))).map(|(_, name)| Some(&**name))
    };
    let all: Vec<_> = all.into_iter().filter(|x| !own.iter().any(|o| same_name(o, x.name()))).filter_map(|x| Some((of(x)?, x))).collect();
    let mut out: Vec<(String, &R)> = vec![];
    for (space, x) in &all {
        let with = |s: bool| all.iter().filter(|(o, y)| o.is_some() == s && same_name(x.name(), y.name())).count();
        let mut name = match space {
            None if with(true) > 0 => continue,
            Some(s) if with(true) > 1 => format!("{}-{}", x.name(), word(s)),
            _ => x.name().to_owned(),
        };
        // Spaces can have the same name too.
        let base = name.clone();
        let mut n = 1;
        while out.iter().any(|(o, _)| same_name(o, &name)) || own.iter().any(|o| same_name(o, &name)) {
            n += 1;
            name = format!("{base}-{n}");
        }
        out.push((name, *x));
    }
    out
}
fn word(space: &str) -> String {
    let all: String = space.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let all: Vec<&str> = all.split('-').filter(|w| !w.is_empty()).collect();
    if all.is_empty() { "space".into() } else { all.join("-").chars().take(30).collect() }
}

/// Whether two could count for the same session with the same distance, so that nobody could say which one it is.
pub fn overlap(a: Option<&[Scope]>, b: Option<&[Scope]>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.iter().any(|s| b.contains(s)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct One(&'static str, Option<Vec<Scope>>);
    impl Scoped for One {
        fn name(&self) -> &str {
            self.0
        }
        fn scopes(&self) -> Option<&[Scope]> {
            self.1.as_deref()
        }
    }

    #[test]
    fn the_nearest_counts() {
        let (work, home) = (SpaceId::new(), SpaceId::new());
        let (space, folder) = (|id| Scope::Space { id }, |p: &str| Scope::Folder { id: FolderRow::id_of(Id::derived("w", "1"), p) });
        let all = [
            One("a", None),
            One("A", Some(vec![folder("/x"), space(home)])),
            One("a", Some(vec![space(work)])),
            One("b", Some(vec![folder("/y"), folder("/x")])),
            One("c", Some(vec![space(work), space(home)])),
            One("d", Some(vec![Scope::Subagent { id: Id::new() }])),
            One("e", Some(vec![])),
        ];
        let of = |local: Option<Scope>, space| {
            let who = Who { local, space };
            who.pick(&all).into_iter().map(|x| all.iter().position(|o| std::ptr::eq(o, x)).unwrap()).collect::<Vec<_>>()
        };
        assert_eq!(of(None, None), [0]);
        assert_eq!(of(None, Some(work)), [2, 4]);
        assert_eq!(of(None, Some(home)), [1, 4]);
        assert_eq!(of(Some(folder("/x")), Some(work)), [1, 3, 4]);
        // A folder inside another one gets nothing from it.
        assert_eq!(of(Some(folder("/x/z")), None), [0]);
    }
    #[test]
    fn all_spaces_at_once() {
        let (work, home, old) = (SpaceId::new(), SpaceId::new(), SpaceId::new());
        let of = |all: &[SpaceId]| Some(all.iter().map(|id| Scope::Space { id: *id }).collect());
        let all = [
            One("deploy", of(&[work])),
            One("deploy", of(&[home])),
            One("mail", None),
            One("Mail", of(&[work, home])),
            One("plain", None),
            One("mine", of(&[work])),
            One("gone", of(&[old])),
            One("flow", Some(vec![Scope::Agent { name: "kinetic/1".into() }])),
        ];
        let spaces = [(work, "Work & Co".to_string()), (home, "家".to_string())];
        let names: Vec<_> = in_all_spaces(&all, &spaces, &["MINE", "deploy-space"]).into_iter().map(|(n, _)| n).collect();
        assert_eq!(names, ["deploy-work-co", "deploy-space-2", "Mail", "plain"]);
    }
    #[test]
    fn overlapping() {
        let (a, b) = (Scope::Agent { name: "kinetic/1".into() }, Scope::Agent { name: "kinetic/2".into() });
        let (one, both) = (Some(std::slice::from_ref(&a)), [a.clone(), b.clone()]);
        assert!(overlap(None, None) && overlap(one, Some(&both)));
        assert!(!overlap(None, one) && !overlap(one, Some(&[b])));
    }
}
