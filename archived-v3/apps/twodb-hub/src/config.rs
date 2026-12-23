use std::path::PathBuf;

use crate::error::{HubError, HubResult};

#[derive(Clone, Debug)]
pub struct Config {
    pub bind: String,
    pub data_dir: PathBuf,
    pub public_url: String,
    pub admin_email: String,
    pub admin_password: String,
    pub key_secret: Vec<u8>,
    pub turso_upstream: Option<String>,
    pub default_key_overlap_seconds: i64,
}

fn required(name: &str) -> HubResult<String> {
    std::env::var(name).map_err(|_| HubError::configuration(format!("{name} is required")))
}

fn bytes(name: &str) -> HubResult<Vec<u8>> {
    let value = required(name)?;
    if let Some(hex) = value.strip_prefix("hex:") {
        return hex::decode(hex)
            .map_err(|_| HubError::configuration(format!("{name} must be valid hex after hex:")));
    }
    Ok(value.into_bytes())
}

impl Config {
    pub fn from_env() -> HubResult<Self> {
        let data_dir =
            PathBuf::from(std::env::var("HUB_DATA_DIR").unwrap_or_else(|_| "./data".into()));
        let public_url = std::env::var("HUB_PUBLIC_URL")
            .unwrap_or_else(|_| "http://localhost:6531".into())
            .trim_end_matches('/')
            .to_owned();
        let parsed = reqwest::Url::parse(&public_url).map_err(|_| {
            HubError::configuration("HUB_PUBLIC_URL must be an absolute HTTP(S) URL")
        })?;
        if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
            return Err(HubError::configuration(
                "HUB_PUBLIC_URL must be an absolute HTTP(S) URL",
            ));
        }
        let admin_password = required("HUB_ADMIN_PASSWORD")?;
        if admin_password.len() < 16 {
            return Err(HubError::configuration(
                "HUB_ADMIN_PASSWORD must be at least 16 characters for the development bootstrap login",
            ));
        }
        let key_secret = bytes("HUB_KEY_SECRET")?;
        if key_secret.len() < 32 {
            return Err(HubError::configuration(
                "HUB_KEY_SECRET must contain at least 32 bytes",
            ));
        }
        let turso_upstream = std::env::var("HUB_TURSO_UPSTREAM")
            .ok()
            .map(|url| url.trim().trim_end_matches('/').to_owned())
            .filter(|url| !url.is_empty());
        if let Some(url) = &turso_upstream {
            let parsed = reqwest::Url::parse(url).map_err(|_| {
                HubError::configuration("HUB_TURSO_UPSTREAM must be an HTTP(S) URL")
            })?;
            if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
                return Err(HubError::configuration(
                    "HUB_TURSO_UPSTREAM must be an HTTP(S) URL",
                ));
            }
        }
        let default_key_overlap_seconds = std::env::var("HUB_KEY_OVERLAP_SECONDS")
            .ok()
            .map(|value| {
                value.parse().map_err(|_| {
                    HubError::configuration("HUB_KEY_OVERLAP_SECONDS must be an integer")
                })
            })
            .transpose()?
            .unwrap_or(300);
        if !(0..=86_400).contains(&default_key_overlap_seconds) {
            return Err(HubError::configuration(
                "HUB_KEY_OVERLAP_SECONDS must be between 0 and 86400",
            ));
        }
        Ok(Self {
            bind: std::env::var("HUB_BIND").unwrap_or_else(|_| "0.0.0.0:6531".into()),
            data_dir,
            public_url,
            admin_email: std::env::var("HUB_ADMIN_EMAIL")
                .unwrap_or_else(|_| "admin@localhost".into()),
            admin_password,
            key_secret,
            turso_upstream,
            default_key_overlap_seconds,
        })
    }

    pub fn control_database_path(&self) -> PathBuf {
        self.data_dir.join("hub.sqlite3")
    }
    pub fn application_database_path(&self) -> PathBuf {
        self.data_dir.join("databases")
    }
}
