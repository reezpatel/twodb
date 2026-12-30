#![doc = include_str!("../README.md")]
pub mod api;
mod editors;
mod http;
mod hub;
mod limits;
mod methods;
mod program;
mod rpc;
mod settings;
mod sites;
pub mod typescript;
mod workers;
mod tls;

pub use program::program;
pub use settings::Settings;
use std::{collections::HashSet, future::Future, net::{IpAddr, SocketAddr}, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::watch};
use axum::serve::ListenerExt;
use twodb_contract::Only;
use twodb_files::S3;
use twodb_identity::Identity;
use twodb_kernel::{Builder, Kernel};
use twodb_sdk::host;
use twodb_signin::{SignInPage, routes};

const HOUR: Duration = Duration::from_secs(3600);

/// A server that is ready to run. A copy is cheap and shares it.
#[derive(Clone)]
pub struct Server(Arc<Inner>);

struct Inner {
    kernel: Kernel,
    identity: Identity,
    methods: methods::Methods,
    public_url: String,
    public_cookie_secure: bool,
    behind_proxy: bool,
    page: Arc<SignInPage>,
    /// For the hub. Plugins inside of it send files to the storage, and Decode shows editors.
    hub_policy: axum::http::HeaderValue,
    /// For the pages of all other plugins.
    site_policy: axum::http::HeaderValue,
    image_policy: axum::http::HeaderValue,
    file_policy: axum::http::HeaderValue,
    /// The methods of plugins that only super admins can call.
    for_admins: HashSet<&'static str>,
    call_limit: limits::Limit<String>,
    address_limit: limits::Limit<IpAddr>,
    sign_in_limit: limits::Limit<IpAddr>,
    workers: workers::Workers,
    editors: Option<editors::Editors>,
    stop: watch::Receiver<bool>,
    stopper: watch::Sender<bool>,
    sites_listen: Option<SocketAddr>,
    sites_tls_certificate: Option<std::path::PathBuf>,
    sites_tls_key: Option<std::path::PathBuf>,
}

fn detail(e: twodb_contract::Error) -> String {
    e.detail.unwrap_or_else(|| e.message.into_owned())
}

/// All plugins of the server program.
pub fn plugins(k: Builder<host::Server>) -> Builder<host::Server> {
    k.plugin::<tworouter::TwoRouter>().plugin::<::engage::Engage>().plugin::<fincal::Fincal>().plugin::<tacktick::Tacktick>().plugin::<cord::Cord>().plugin::<decode::Decode>().plugin::<dispatch::Dispatch>().plugin::<unpack::Unpack>().plugin::<folio::Folio>().plugin::<kinetic::Kinetic>().plugin::<layers::Layers>().plugin::<membrain::Membrain>().plugin::<keeper::Keeper>().plugin::<publish::Publish>().plugin::<twodrive::TwoDrive>()
}

impl Server {
    /// `plugins` adds the plugins: `|k| k.plugin::<Example>()`. The error lists what is wrong.
    pub async fn new(s: Settings, plugins: impl FnOnce(Builder<host::Server>) -> Builder<host::Server>) -> Result<Server, Vec<String>> {
        let one = |e: String| vec![e];
        std::fs::create_dir_all(&s.folder).map_err(|e| one(format!("{}: {e}", s.folder.display())))?;
        tworouter::configure(s.antigravity_secret);
        let google = s.providers.iter().find(|p| p.id == "google").map(|p| (p.client_id.clone(), p.client_secret.clone()));
        ::engage::configure(&s.public_url, google);
        cord::configure(s.livekit);
        let mut kernel = Kernel::server().acme(s.acme_directory.clone(), s.acme_contact.clone()).master_key(s.master_key).file_limits(s.file_limits).time_zone(s.time_zone).private_hosts(s.private_hosts).contact(&s.public_url);
        let changed = s.old_master_key.is_some();
        if let Some(old) = s.old_master_key {
            kernel = kernel.old_master_key(old);
        }
        let editors = s.editor_url.map(|e| editors::Editors::new(&e, &s.public_url)).transpose().map_err(one)?;
        let storage = s.s3.as_ref().map(|c| c.public_endpoint.as_deref().unwrap_or(&c.endpoint));
        let site_policy = sites::policy(storage);
        let hub_policy = sites::policy_with_scanner(&sites::policy_with_editor(&site_policy, editors.as_ref().map(|e| &*e.address)));
        let image_policy = sites::policy_with_images(&site_policy);
        let file_policy = sites::policy_with_files(&site_policy, storage);
        if let Some(config) = s.s3 {
            let files = S3::new(config).map_err(|e| one(detail(e)))?;
            files.check().await.map_err(|e| one(detail(e)))?;
            kernel = kernel.files(files);
        }
        // A server that ran without a storage so far still starts.
        let kernel = plugins(kernel.mounts(s.mount_roots))
            .files_are_optional("unpack")
            .files_are_optional("fincal")
            .files_are_optional("keeper")
            .files_are_optional("tacktick")
            .files_are_optional("cord")
            .files_are_optional("folio")
            .files_are_optional("membrain");
        let (kernel, engage_less) = kernel.leave_out_without_files("engage");
        let (kernel, drive_less) = kernel.leave_out_without_files("twodrive");
        if engage_less {
            tracing::warn!("engage is missing on this server, because it needs a file storage: set TWODB_S3_ENDPOINT and the others");
        }
        if drive_less {
            tracing::warn!("TwoDrive is missing on this server, because it needs a file storage: set TWODB_S3_ENDPOINT and the others");
        }
        let for_admins = kernel.contracts().iter().flat_map(|c| c.methods).filter(|m| matches!(m.only, Some(Only::SuperAdmin))).map(|m| m.name).collect();
        let kernel = kernel.start(&s.folder).map_err(|e| e.0)?;
        if changed {
            // One broken workspace must not keep the server from starting.
            match kernel.workspaces().renew_secrets().await {
                Ok(()) => tracing::info!("everything is encrypted with the new master key. TWODB_OLD_MASTER_KEY can be removed; keep it for older backups"),
                Err(e) => tracing::error!(detail = e.detail, "keep TWODB_OLD_MASTER_KEY: not everything is encrypted with the new master key: {e}"),
            }
        }
        let identity = Identity::open(kernel.workspaces().clone(), s.registration).await.map_err(|e| one(e.to_string()))?;
        let settings = twodb_signin::Settings { public_url: s.public_url.clone(), providers: s.providers, apps: s.apps };
        let page = SignInPage::new(identity.clone(), settings).map_err(|e| one(e.to_string()))?;
        let (stopper, stop) = watch::channel(false);
        Ok(Server(Arc::new(Inner {
            kernel,
            identity,
            methods: methods::Methods::new(),
            public_cookie_secure: s.public_url.starts_with("https://"),
            public_url: s.public_url.trim_end_matches('/').to_string(),
            behind_proxy: s.behind_proxy,
            page: Arc::new(page),
            hub_policy,
            site_policy,
            image_policy,
            file_policy,
            for_admins,
            call_limit: limits::Limit::new(50.0, 300.0),
            address_limit: limits::Limit::new(100.0, 1000.0),
            sign_in_limit: limits::Limit::new(2.0, 100.0),
            workers: Default::default(),
            editors,
            stop,
            stopper,
            sites_listen: s.sites_listen,
            sites_tls_certificate: s.sites_tls_certificate,
            sites_tls_key: s.sites_tls_key,
        })))
    }

    pub fn kernel(&self) -> &Kernel {
        &self.0.kernel
    }
    pub fn identity(&self) -> &Identity {
        &self.0.identity
    }

    /// Answers requests and works in the background until `stop`. Running calls and jobs then have 20
    /// seconds.
    pub async fn run(&self, listener: TcpListener, stop: impl Future<Output = ()>) -> std::io::Result<()> {
        if let Ok(Some(code)) = self.0.identity.setup_code().await {
            tracing::warn!("this server has no users yet. Open {} and enter this setup code: {code}", self.0.public_url);
        }
        if !hub::is_built() {
            tracing::warn!("this server was built without its website: nobody can sign in");
        }
        let app = http::router(self.clone(), routes(self.0.page.clone())).into_make_service_with_connect_info::<SocketAddr>();
        let stopped = |mut s: watch::Receiver<bool>| async move { drop(s.wait_for(|s| *s).await) };
        let web = axum::serve(listener, app.clone()).with_graceful_shutdown(stopped(self.0.stop.clone()));
        let sites = match self.0.sites_listen {
            Some(address) => {
                let (chain, key) = match (&self.0.sites_tls_certificate, &self.0.sites_tls_key) {
                    (Some(chain), Some(key)) => (Some(std::fs::read_to_string(chain)?), Some(std::fs::read_to_string(key)?)),
                    (None, None) => (None, None),
                    _ => return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Set both TWODB_SITES_TLS_CERTIFICATE and TWODB_SITES_TLS_KEY for the optional built-in wildcard")),
                };
                let certs = tls::SiteCertificates::new(self.0.kernel.domains().clone(), chain.as_deref(), key.as_deref()).map_err(std::io::Error::other)?;
                let listener = TcpListener::bind(address).await?;
                // `TlsListener` is a normal Axum listener, so connection lifecycle and graceful shutdown stay in Axum.
                let listener = tls::TlsListener { listener, certificates: certs }.tap_io(|_| {});
                Some(axum::serve(listener, app).with_graceful_shutdown(stopped(self.0.stop.clone())).into_future())
            }
            None => None,
        };
        let web = async {
            tokio::select! {
                r = web.into_future() => r,
                // For those that do not end by themselves.
                _ = async { stopped(self.0.stop.clone()).await; tokio::time::sleep(Duration::from_secs(20)).await } => Ok(()),
            }
        };
        let clean = async {
            loop {
                if let Err(e) = self.0.identity.clean_up().await {
                    tracing::error!(detail = e.detail, "clean-up of accounts failed: {e}");
                }
                tokio::time::sleep(HOUR).await;
            }
        };
        let signal = async {
            stop.await;
            let _ = self.0.stopper.send(true);
        };
        let work = async {
            if let Some(sites) = sites { tokio::join!(web, sites, self.0.kernel.run(stopped(self.0.stop.clone())), signal).0 }
            else { tokio::join!(web, self.0.kernel.run(stopped(self.0.stop.clone())), signal).0 }
        };
        tokio::select! {
            r = work => r,
            _ = clean => Ok(()),
        }
    }
}
