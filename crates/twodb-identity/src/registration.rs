//! `ALLOW_REGISTRATION`: who may create an account without an invite.
use regex::{Regex, RegexBuilder};
use std::str::FromStr;

/// See the README for the values. The default is `false`.
#[derive(Debug, Clone, Default)]
pub enum Registration {
    #[default]
    Nobody,
    Everybody,
    /// Addresses that match one of these, if the login provider has checked them.
    Emails(Vec<Regex>),
}

impl Registration {
    /// `email` only if it was checked.
    pub(crate) fn allows(&self, email: Option<&str>) -> bool {
        match self {
            Registration::Nobody => false,
            Registration::Everybody => true,
            Registration::Emails(all) => email.is_some_and(|e| all.iter().any(|r| r.is_match(e))),
        }
    }
}

fn whole(pattern: &str) -> Result<Regex, String> {
    // On its own first: `a)|(b` would otherwise end the brackets below.
    Regex::new(pattern).map_err(|e| e.to_string())?;
    RegexBuilder::new(&format!(r"\A(?:{pattern})\z")).case_insensitive(true).build().map_err(|e| e.to_string())
}

impl FromStr for Registration {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        let s = s.trim();
        match s {
            "false" => return Ok(Registration::Nobody),
            "true" => return Ok(Registration::Everybody),
            _ => {}
        }
        if let Some(rest) = s.strip_prefix('/') {
            let pattern = rest.strip_suffix('/').filter(|p| !p.is_empty()).ok_or_else(|| format!("ALLOW_REGISTRATION: {s:?} must end with /"))?;
            return whole(pattern).map(|r| Registration::Emails(vec![r])).map_err(|e| format!("ALLOW_REGISTRATION: {e}"));
        }
        let read = |p: &str| {
            let p = p.trim();
            if !p.contains('@') || p.contains(char::is_whitespace) {
                return Err(format!("ALLOW_REGISTRATION: {p:?} is neither true, false nor an email address such as *@example.com"));
            }
            whole(&regex::escape(p).replace(r"\*", ".*"))
        };
        s.split(',').map(read).collect::<Result<_, _>>().map(Registration::Emails)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values() {
        let allows = |rule: &str, email: &str| rule.parse::<Registration>().unwrap().allows(Some(email));
        assert!(!allows("false", "a@b.c") && allows(" true ", "a@b.c"));
        assert!("true".parse::<Registration>().unwrap().allows(None));
        let two = "*@example.com, asha@gmail.com";
        assert!(!two.parse::<Registration>().unwrap().allows(None));
        for (email, wanted) in [
            ("a@example.com", true),
            ("A@Example.COM", true),
            ("asha@gmail.com", true),
            ("xasha@gmail.com", false),
            ("a@example.com.evil.org", false),
            ("a@exampleXcom", false),
            ("a@evil.org\n@example.com", false),
            ("a@sub.example.com", false),
        ] {
            assert_eq!(allows(two, email), wanted, "{email}");
        }
        let regex = r"/.+@(sales|it)\.example\.com/";
        assert!(allows(regex, "a@IT.example.com") && !allows(regex, "a@it.example.com.org") && !allows(regex, "a@hr.example.com"));
        assert!(!allows("/a@b.c|d@e.f/", "xd@e.f") && !allows("/a@b.c|d@e.f/", "a@b.cx"), "both halves must match whole");
        for bad in ["", "yes", "TRUE", "a@b.c,", "gmail.com", "/a@b", "//", "/", "/(/", "/a)|(b/"] {
            assert!(bad.parse::<Registration>().is_err(), "{bad}");
        }
    }
}
