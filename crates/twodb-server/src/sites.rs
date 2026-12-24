//! The websites of plugins, such as Engage at `/engage`. Each is built from `webapp/<id>` and is part of the program, like the
//! hub, but has rules of its own for its pages, and is only there while its plugin is and is switched on.
//!
//! For another one, add it to `SITES`, to `build.rs`, to the `Dockerfile`, and to `build` in the root `package.json`.
use crate::{Server, hub};
use axum::{
    Router,
    extract::State,
    http::{HeaderValue, Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
    routing::any,
};
use rust_embed::{EmbeddedFile, RustEmbed};

pub(crate) struct Site {
    /// Of the plugin, and where the website is: `/<id>`.
    pub id: &'static str,
    pub name: &'static str,
    file: fn(&str) -> Option<EmbeddedFile>,
}
macro_rules! sites {
    ($($files:ident: $id:literal, $name:literal, $folder:literal;)*) => {
        $(
            #[derive(RustEmbed)]
            #[folder = $folder]
            #[allow_missing = true]
            struct $files;
        )*
        pub(crate) const SITES: &[Site] = &[$(Site { id: $id, name: $name, file: $files::get }),*];
    };
}
sites! {
    Engage: "engage", "Engage", "../../webapp/engage/dist";
    Tacktick: "tacktick", "Tacktick", "../../webapp/tacktick/dist";
}

/// `storage` is where browsers send and fetch files, e.g. `https://s3.example.com`. No other address can
/// be reached. Mails are shown in a frame that gets its page from the script (`srcdoc`); that needs no
/// address, and `frame-src` keeps the frame from going anywhere else. It also inherits these rules.
pub(crate) fn policy(storage: Option<&str>) -> HeaderValue {
    let storage = storage.and_then(origin).map(|o| format!(" {o}")).unwrap_or_default();
    let text = format!(
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; \
         connect-src 'self'{storage}; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    text.parse().expect("only letters that are allowed in a header")
}

/// The first part of an address. None if it could change the meaning of the policy.
fn origin(address: &str) -> Option<String> {
    let (scheme, rest) = address.split_once("://").filter(|a| ["http", "https"].contains(&a.0))?;
    let host = rest.split('/').next().filter(|h| !h.is_empty())?;
    host.chars().all(|c| c.is_ascii_alphanumeric() || "-.:[]".contains(c)).then(|| format!("{scheme}://{host}"))
}

pub(crate) fn router() -> Router<Server> {
    SITES.iter().fold(Router::new(), |r, site| {
        let page = async move |State(s): State<Server>, method: Method, uri: Uri| file(&s, site, &method, &uri);
        let at = format!("/{}", site.id);
        r.route(&at, any(page)).route(&format!("{at}/"), any(page)).route(&format!("{at}/{{*path}}"), any(page))
    })
}

fn file(s: &Server, site: &Site, method: &Method, uri: &Uri) -> Response {
    let (id, name) = (site.id, site.name);
    let no = |why: String| (StatusCode::NOT_FOUND, [(header::CACHE_CONTROL, "no-store")], why).into_response();
    match s.0.kernel.plugins().iter().find(|p| p.id == id) {
        None => return no(format!("{name} is not installed on this server.")),
        Some(p) if !p.enabled => return no(format!("{name} is switched off on this server.")),
        Some(_) => {}
    }
    let path = uri.path().trim_start_matches('/').strip_prefix(id).unwrap_or_default().trim_start_matches('/');
    hub::answer(method, path, site.file, s.0.site_policy.clone()).unwrap_or_else(|| no(format!("This server was built without {name}. Build webapp/{id} first.")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_storage_can_be_reached() {
        let text = |s| policy(s).to_str().unwrap().to_string();
        assert!(text(None).contains("connect-src 'self'; "));
        assert!(text(Some("https://s3.example.com/x")).contains("connect-src 'self' https://s3.example.com; "));
        assert!(text(Some("http://127.0.0.1:9000")).contains("connect-src 'self' http://127.0.0.1:9000; "));
        for odd in ["https://a.com;script-src *", "https://a.com https://b.com", "https://*", "javascript://x", "https://", "s3.example.com", "https://a.com\n"] {
            assert!(text(Some(odd)).contains("connect-src 'self'; "), "{odd}");
        }
    }
    /// What has to be changed for another website, as nothing else would notice it before the release.
    #[test]
    fn every_website_is_built() {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../");
        let read = |f: &str| std::fs::read_to_string(format!("{root}{f}")).unwrap();
        let (docker, package, build) = (read("Dockerfile"), read("package.json"), read("crates/twodb-server/build.rs"));
        for s in SITES {
            let id = s.id;
            assert!(docker.contains(&format!("COPY --from=hub /app/webapp/{id}/dist webapp/{id}/dist")), "{id} is not in the Dockerfile");
            assert!(package.contains(&format!("--filter {id} ")), "{id} is not in `build` of package.json");
            assert!(build.contains(&format!("\"{id}\"")), "{id} is not in build.rs");
        }
        // Otherwise `pnpm install` in the Dockerfile does not know them.
        for f in std::fs::read_dir(format!("{root}webapp")).unwrap() {
            let name = f.unwrap().file_name().into_string().unwrap();
            assert!(docker.contains(&format!("COPY webapp/{name}/package.json webapp/{name}/")), "the package.json of {name} is not in the Dockerfile");
        }
    }
}
