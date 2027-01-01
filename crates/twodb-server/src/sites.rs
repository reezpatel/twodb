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
    more: More,
}
/// What a website may do besides the others.
#[derive(PartialEq)]
enum More {
    Nothing,
    /// It has a service worker for notices.
    Notices,
    /// It can be installed and has a service worker. It plays recordings and videos, uses camera and microphone, and reaches the
    /// server for calls.
    Calls,
    /// Same-origin camera and the packaged scanner's local WASM worker; no microphone or display capture.
    Scanner,
    /// Authenticated image previews; no active uploaded content.
    Images,
    /// Same-origin file previews; active uploads remain untrusted.
    Files,
}
macro_rules! sites {
    ($($files:ident: $id:literal, $name:literal, $folder:literal, $more:ident;)*) => {
        $(
            #[derive(RustEmbed)]
            #[folder = $folder]
            #[allow_missing = true]
            struct $files;
        )*
        pub(crate) const SITES: &[Site] = &[$(Site { id: $id, name: $name, file: $files::get, more: More::$more }),*];
    };
}
sites! {
    Cord: "cord", "Cord", "../../webapp/cord/dist", Calls;
    DecodeSite: "decode", "Decode", "../../webapp/decode/dist", Notices;
    Engage: "engage", "Engage", "../../webapp/engage/dist", Nothing;
    FolioSite: "folio", "Folio", "../../webapp/folio/dist", Nothing;
    KineticSite: "kinetic", "Kinetic", "../../webapp/kinetic/dist", Notices;
    LayersSite: "layers", "Layers", "../../webapp/layers/dist", Nothing;
    MembrainSite: "membrain", "Membrain", "../../webapp/membrain/dist", Notices;
    KeeperSite: "keeper", "Keeper", "../../webapp/keeper/dist", Images;
    PublishSite: "publish", "Publish", "../../webapp/publish/dist", Nothing;
    Tacktick: "tacktick", "Tacktick", "../../webapp/tacktick/dist", Nothing;
    Unpack: "unpack", "Unpack", "../../webapp/unpack/dist", Scanner;
    TwoDriveSite: "twodrive", "TwoDrive", "../../webapp/twodrive/dist", Files;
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

pub(crate) fn policy_with_images(rules: &HeaderValue) -> HeaderValue {
    rules
        .to_str()
        .unwrap_or_default()
        .replace("img-src 'self' data: blob:;", "img-src 'self' data: blob: https:;")
        .parse()
        .expect("safe image policy")
}

pub(crate) fn policy_with_files(rules: &HeaderValue, storage: Option<&str>) -> HeaderValue {
    let storage = storage.and_then(origin).map(|o| format!(" {o}")).unwrap_or_default();
    let text = rules
        .to_str()
        .unwrap_or_default()
        .replace("img-src 'self' data: blob:;", &format!("img-src 'self' data: blob:{storage};"))
        .replace("frame-src 'none'", "frame-src 'self'");
    format!("{text}; media-src 'self' blob:{storage}; worker-src 'self'").parse().expect("safe preview policy")
}

/// The rules of `policy`, and what `Calls` needs besides them. `calls` is the address of LiveKit, e.g. `wss://calls.example.com`. It
/// is asked by HTTP as well, to say why a connection failed.
fn policy_with_calls(rules: &HeaderValue, calls: Option<&str>) -> HeaderValue {
    let text = rules.to_str().unwrap_or_default();
    let storage = text.split_once("connect-src 'self'").and_then(|(_, rest)| rest.split_once(';')).map(|(o, _)| o).unwrap_or_default();
    let calls = calls
        .and_then(|c| origin(&c.replacen("ws", "http", 1)))
        .map(|o| format!(" {o} {}", o.replacen("http", "ws", 1)))
        .unwrap_or_default();
    let text = text.replace(&format!("connect-src 'self'{storage};"), &format!("connect-src 'self'{storage}{calls};"));
    format!("{text}; worker-src 'self'; manifest-src 'self'; media-src blob:{storage}")
        .parse()
        .expect("only letters that are allowed in a header")
}

fn policy_with_notices(rules: &HeaderValue) -> HeaderValue {
    format!("{}; worker-src 'self'", rules.to_str().unwrap_or_default()).parse().expect("only letters that are allowed in a header")
}

/// Unpack's scanner may ask for this origin's camera. Its packaged ZXing decoder may use a local
/// WebAssembly worker; neither another origin nor the microphone/display can be captured.
pub(crate) const SCANNER_DEVICES: &str = "camera=(self), microphone=(), display-capture=()";
pub(crate) fn policy_with_scanner(rules: &HeaderValue) -> HeaderValue {
    let text = rules
        .to_str()
        .unwrap_or_default()
        .replace("script-src 'self';", "script-src 'self' 'wasm-unsafe-eval';");
    format!("{text}; media-src 'self' blob:; worker-src 'self' blob:")
        .parse()
        .expect("only letters that are allowed in a header")
}

pub(crate) fn policy_with_editor(rules: &HeaderValue, editor: Option<&str>) -> HeaderValue {
    let Some(at) = editor.and_then(origin) else { return rules.clone() };
    rules
        .to_str()
        .unwrap_or_default()
        .replace("frame-src 'none'", &format!("frame-src {at}"))
        .parse()
        .expect("only letters that are allowed in a header")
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
    let (rules, devices) = match site.more {
        More::Images => (s.0.image_policy.clone(), "camera=(), microphone=(), display-capture=()"),
        More::Nothing => (s.0.site_policy.clone(), "camera=(), microphone=(), display-capture=()"),
        More::Notices => (policy_with_notices(&s.0.site_policy), "camera=(), microphone=(), display-capture=()"),
        More::Calls => {
            (policy_with_calls(&s.0.site_policy, cord::calls_address().as_deref()), "camera=(self), microphone=(self), display-capture=()")
        }
        More::Files => (s.0.file_policy.clone(), "camera=(), microphone=(), display-capture=()"),
        More::Scanner => (policy_with_scanner(&s.0.site_policy), SCANNER_DEVICES),
    };
    let Some(mut r) = hub::answer(method, path, site.file, rules) else {
        return no(format!("This server was built without {name}. Build webapp/{id} first."));
    };
    r.headers_mut().insert("permissions-policy", HeaderValue::from_static(devices));
    r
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
        for odd in [
            "https://a.com;script-src *",
            "https://a.com https://b.com",
            "https://*",
            "javascript://x",
            "https://",
            "s3.example.com",
            "https://a.com\n",
        ] {
            assert!(text(Some(odd)).contains("connect-src 'self'; "), "{odd}");
        }
    }
    #[test]
    fn calls_get_a_little_more() {
        let text = |storage, calls| policy_with_calls(&policy(storage), calls).to_str().unwrap().to_string();
        let all = text(Some("https://s3.example.com"), Some("wss://calls.example.com/x"));
        assert!(all.contains("connect-src 'self' https://s3.example.com https://calls.example.com wss://calls.example.com; "), "{all}");
        assert!(all.ends_with("; worker-src 'self'; manifest-src 'self'; media-src blob: https://s3.example.com"), "{all}");
        let local = text(None, Some("ws://127.0.0.1:7880"));
        assert!(local.contains("connect-src 'self' http://127.0.0.1:7880 ws://127.0.0.1:7880; "), "{local}");
        for none in [text(None, None), text(None, Some("wss://a.com;script-src *"))] {
            assert!(none.contains("connect-src 'self'; ") && none.ends_with("media-src blob:"), "{none}");
        }
    }
    #[test]
    fn only_the_editor_is_shown_in_a_frame() {
        let text = |e| policy_with_editor(&policy(None), e).to_str().unwrap().to_string();
        assert!(text(None).contains("; frame-src 'none'; "));
        assert!(text(Some("https://e.example.com")).contains("; frame-src https://e.example.com; "));
        assert!(text(Some("https://e.example.com;script-src *")).contains("; frame-src 'none'; "));
    }
    #[test]
    fn scanner_needs_only_its_own_camera_and_a_local_worker() {
        let policy = policy_with_scanner(&policy(None)).to_str().unwrap().to_string();
        assert!(policy.contains("script-src 'self' 'wasm-unsafe-eval';"));
        assert!(policy.contains("media-src 'self' blob:"));
        assert!(policy.contains("worker-src 'self' blob:"));
        assert_eq!(SCANNER_DEVICES, "camera=(self), microphone=(), display-capture=()");
        assert!(!policy.contains("'unsafe-eval'") && !policy.contains("https://") && !policy.contains("worker-src *"));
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
            assert!(
                docker.contains(&format!("COPY webapp/{name}/package.json webapp/{name}/")),
                "the package.json of {name} is not in the Dockerfile"
            );
        }
    }
}
