//! Reads the environment, see `.env.sample`.
use std::{net::SocketAddr, path::PathBuf};
use twodb_files::S3Config;
use twodb_identity::Registration;
use twodb_kernel::{FileLimits, MasterKey};
use twodb_signin::Provider;

/// Where the browser returns to after signing in, unless `TWODB_APPS` says something else.
const APP: &str = "twodb://signed-in,twodb-decode://signed-in,twodb-fincal://signed-in,twodb-twodrive://signed-in,unpack://signed-in,twodb-engage://signed-in,twodb-cord://signed-in,keeper://signed-in,twodb-membrain://signed-in";

pub struct Settings {
    pub folder: PathBuf,
    pub listen: SocketAddr,
    pub public_url: String,
    pub master_key: MasterKey,
    pub old_master_key: Option<MasterKey>,
    /// Without it, plugins cannot keep files.
    pub s3: Option<S3Config>,
    pub file_limits: FileLimits,
    pub registration: Registration,
    pub providers: Vec<Provider>,
    pub apps: Vec<String>,
    /// Plugins may send requests to these hosts, although they are in the own network.
    pub private_hosts: Vec<String>,
    /// For signing in to Antigravity with TwoRouter.
    pub antigravity_secret: Option<String>,
    /// Address, key and secret of LiveKit, for calls in Cord.
    pub livekit: Option<(String, String, String)>,
    /// Where the editors of workers are shown, for the website of Decode. Another name than `public_url`.
    pub editor_url: Option<String>,
    pub time_zone: String,
    /// Administrator-approved mount root names. Raw paths remain server-only.
    pub mount_roots: Vec<twodb_mounts::RootConfig>,
    /// The address of a caller is the last one in `X-Forwarded-For`.
    pub behind_proxy: bool,
    /// Optional separate public-site TLS listener; the normal hub listener stays unchanged.
    pub sites_listen: Option<SocketAddr>,
    pub sites_tls_certificate: Option<PathBuf>,
    pub sites_tls_key: Option<PathBuf>,
    pub acme_directory: Option<String>,
    pub acme_contact: Option<String>,
}

impl Settings {
    /// `read` gives the value of a variable, usually `|name| std::env::var(name).ok()`. The error lists
    /// everything that is wrong.
    pub fn read(read: impl Fn(&str) -> Option<String>) -> Result<Settings, Vec<String>> {
        let mut wrong = vec![];
        // Empty lines are common in such files, and mean the same as none.
        let get = |name: &str| read(name).map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        let mut need = |name: &str| {
            get(name).unwrap_or_else(|| {
                wrong.push(format!("{name} is missing"));
                String::new()
            })
        };
        let (folder, public_url, key) = (need("TWODB_DATA_DIR"), need("TWODB_PUBLIC_URL"), need("TWODB_MASTER_KEY"));

        let s3_names = ["TWODB_S3_ENDPOINT", "TWODB_S3_BUCKET", "TWODB_S3_ACCESS_KEY", "TWODB_S3_SECRET_KEY"];
        let s3 = s3_names.iter().any(|n| get(n).is_some()).then(|| {
            let [endpoint, bucket, access_key, secret_key] = s3_names.map(&mut need);
            let region = get("TWODB_S3_REGION").unwrap_or("us-east-1".into());
            S3Config { endpoint, public_endpoint: get("TWODB_S3_PUBLIC_ENDPOINT"), bucket, region, access_key, secret_key }
        });
        let mut providers = vec![];
        if get("GOOGLE_CLIENT_ID").or(get("GOOGLE_CLIENT_SECRET")).is_some() {
            providers.push(Provider::google(need("GOOGLE_CLIENT_ID"), need("GOOGLE_CLIENT_SECRET")));
        }
        if ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"].iter().any(|n| get(n).is_some()) {
            providers.push(Provider {
                id: "oidc".into(),
                name: get("OIDC_NAME").unwrap_or("single sign-on".into()),
                issuer: need("OIDC_ISSUER"),
                client_id: need("OIDC_CLIENT_ID"),
                client_secret: need("OIDC_CLIENT_SECRET"),
            });
        }

        let livekit_names = ["TWODB_LIVEKIT_URL", "TWODB_LIVEKIT_KEY", "TWODB_LIVEKIT_SECRET"];
        let livekit = livekit_names.iter().any(|n| get(n).is_some()).then(|| {
            let [url, key, secret] = livekit_names.map(&mut need);
            (url, key, secret)
        });

        /// Reads a value, or notes what is wrong with it.
        fn parse<T: std::str::FromStr<Err: std::fmt::Display>>(wrong: &mut Vec<String>, name: &str, v: Option<String>) -> Option<T> {
            v?.parse().map_err(|e| wrong.push(format!("{name}: {e}"))).ok()
        }
        let master_key = parse(&mut wrong, "TWODB_MASTER_KEY", Some(key).filter(|k| !k.is_empty()));
        let old_master_key = parse(&mut wrong, "TWODB_OLD_MASTER_KEY", get("TWODB_OLD_MASTER_KEY"));
        let listen = parse(&mut wrong, "TWODB_LISTEN", Some(get("TWODB_LISTEN").unwrap_or("0.0.0.0:4000".into())));
        let one_file = parse(&mut wrong, "TWODB_MAX_FILE_BYTES", get("TWODB_MAX_FILE_BYTES")).unwrap_or(2 << 30);
        let workspace = parse(&mut wrong, "TWODB_MAX_WORKSPACE_BYTES", get("TWODB_MAX_WORKSPACE_BYTES"));
        let mount_roots = twodb_mounts::configured_roots(&get("TWODB_MOUNT_ROOTS").unwrap_or_default()).unwrap_or_else(|e| {
            wrong.push(format!("TWODB_MOUNT_ROOTS: {e}"));
            vec![]
        });
        let behind_proxy = parse(&mut wrong, "TWODB_BEHIND_PROXY", get("TWODB_BEHIND_PROXY")).unwrap_or(false);
        let sites_listen = parse(&mut wrong, "TWODB_SITES_LISTEN", get("TWODB_SITES_LISTEN"));
        let sites_tls_certificate = get("TWODB_SITES_TLS_CERTIFICATE").map(PathBuf::from);
        let sites_tls_key = get("TWODB_SITES_TLS_KEY").map(PathBuf::from);
        let acme_directory = get("TWODB_ACME_DIRECTORY");
        let acme_contact = get("TWODB_ACME_CONTACT");
        // Publish reads these installation-only settings when it serves a host.
        // Reading them here also keeps the sample/settings audit exhaustive.
        let _publish_environment = [get("TWODB_SITES_DOMAIN"), get("TWODB_DNS_OVER_HTTPS")];
        let registration = get("ALLOW_REGISTRATION").unwrap_or("false".into()).parse().map_err(|e| wrong.push(e)).unwrap_or_default();
        let apps = get("TWODB_APPS").unwrap_or(APP.into()).split(',').map(|a| a.trim().to_string()).collect();
        let private_hosts =
            get("TWODB_PRIVATE_HOSTS").unwrap_or_default().split(',').map(|h| h.trim().to_string()).filter(|h| !h.is_empty()).collect();
        let antigravity_secret = get("TWOROUTER_ANTIGRAVITY_SECRET");
        let editor_url = get("TWODB_EDITOR_URL");
        let time_zone = get("TWODB_TIME_ZONE").unwrap_or("UTC".into());

        match (master_key, listen) {
            (Some(master_key), Some(listen)) if wrong.is_empty() => Ok(Settings {
                folder: folder.into(),
                listen,
                public_url,
                master_key,
                old_master_key,
                s3,
                file_limits: FileLimits { one_file, workspace },
                registration,
                providers,
                apps,
                private_hosts,
                antigravity_secret,
                livekit,
                editor_url,
                time_zone,
                mount_roots,
                behind_proxy,
                sites_listen,
                sites_tls_certificate,
                sites_tls_key,
                acme_directory,
                acme_contact,
            }),
            _ => Err(wrong),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Apps that are installed already would no longer get in.
    #[test]
    fn our_apps_can_sign_in() {
        let read = |apps: Option<&str>| {
            Settings::read(|n| match n {
                "TWODB_DATA_DIR" => Some("/data".into()),
                "TWODB_PUBLIC_URL" => Some("https://twodb.example.com".into()),
                "TWODB_MASTER_KEY" => Some("ab".repeat(32)),
                "TWODB_APPS" => apps.map(String::from),
                _ => None,
            })
            .unwrap_or_else(|e| panic!("{e:?}"))
            .apps
        };
        let usual = ["twodb://signed-in", "twodb-decode://signed-in", "twodb-fincal://signed-in", "twodb-twodrive://signed-in", "unpack://signed-in", "twodb-engage://signed-in", "twodb-cord://signed-in", "keeper://signed-in", "twodb-membrain://signed-in"];
        assert_eq!(read(None), usual);
        assert_eq!(read(Some(" ")), usual, "an empty line is as none");
        assert_eq!(read(Some("one://signed-in, two://signed-in")), ["one://signed-in", "two://signed-in"], "instead of ours");
    }
}
