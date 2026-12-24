use super::{Security, Server};

/// What users would have to look up. Checked at the providers in December 2026.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Preset {
    pub id: &'static str,
    pub label: &'static str,
    pub imap: Server,
    pub smtp: Server,
    pub hint: &'static str,
}

pub fn presets() -> Vec<Preset> {
    use Security::*;
    vec![
        Preset {
            id: "yahoo",
            label: "Yahoo",
            imap: Server::new("imap.mail.yahoo.com", 993, Tls),
            smtp: Server::new("smtp.mail.yahoo.com", 465, Tls),
            hint: "Yahoo needs an app password: in your Yahoo account, open Security → External connections → Create app password.",
        },
        Preset {
            id: "icloud",
            label: "iCloud",
            imap: Server::new("imap.mail.me.com", 993, Tls),
            smtp: Server::new("smtp.mail.me.com", 587, StartTls),
            hint: "iCloud needs an app-specific password: on account.apple.com, open Sign-In and Security → App-Specific Passwords. Use your iCloud address as name.",
        },
        Preset {
            id: "fastmail",
            label: "Fastmail",
            imap: Server::new("imap.fastmail.com", 993, Tls),
            smtp: Server::new("smtp.fastmail.com", 465, Tls),
            hint: "Fastmail needs an app password: Settings → Privacy & Security → Manage app passwords and access.",
        },
        Preset {
            id: "proton",
            label: "Proton Bridge",
            imap: Server::new("127.0.0.1", 1143, StartTls),
            smtp: Server::new("127.0.0.1", 1025, StartTls),
            hint: "Proton Mail works only through Proton Bridge, which has to run near this server, with its host in TWODB_PRIVATE_HOSTS. Use the password that Bridge shows, not the one of your Proton account.",
        },
    ]
}
