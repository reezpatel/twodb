#![doc = include_str!("../README.md")]
mod connector;

pub use connector::{Connector, Stream};
pub use reqwest;
/// The error of everything here.
pub use twodb_contract::Error as Problem;
use reqwest::{
    Client, Method, RequestBuilder, Url,
    dns::{Addrs, Name, Resolve, Resolving},
    redirect::Policy,
};
use std::{collections::BTreeSet, net::IpAddr, sync::Arc, time::Duration};
use twodb_contract::{Error, Result};

/// A copy is cheap and shares the connections.
#[derive(Clone)]
pub struct Http {
    client: Client,
    allowed: Arc<BTreeSet<String>>,
}

impl Http {
    /// `allowed` are hosts that may be in the own network, without port.
    pub fn new(allowed: &[String]) -> Result<Http> {
        let allowed: Arc<BTreeSet<_>> = Arc::new(allowed.iter().map(|h| plain(h)).filter(|h| !h.is_empty()).collect());
        let client = Client::builder()
            .no_proxy() // it would look up the names itself
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .dns_resolver(Arc::new(Resolver(allowed.clone())))
            .build();
        Ok(Http { client: client.map_err(Error::internal)?, allowed })
    }

    pub fn request(&self, method: Method, url: &str) -> Result<RequestBuilder> {
        let url = self.check(url)?;
        Ok(self.client.request(method, url))
    }
    pub fn get(&self, url: &str) -> Result<RequestBuilder> {
        self.request(Method::GET, url)
    }
    pub fn post(&self, url: &str) -> Result<RequestBuilder> {
        self.request(Method::POST, url)
    }

    /// Whether requests may go there, as far as the address itself says. For checking what a user enters.
    pub fn check(&self, url: &str) -> Result<Url> {
        let wrong = || Error::new("address.invalid", "This is not a web address. It must start with https:// or http://.");
        let url = Url::parse(url.trim()).map_err(|_| wrong())?;
        if !["http", "https"].contains(&url.scheme()) || !url.username().is_empty() || url.password().is_some() {
            return Err(wrong());
        }
        let host = plain(url.host_str().ok_or_else(wrong)?);
        // A number is never looked up.
        let own = host.parse().map_or(host == "localhost" || host.ends_with(".localhost"), is_own);
        if own && !self.allowed.contains(&host) { Err(refused()) } else { Ok(url) }
    }
}

fn refused() -> Error {
    Error::new("address.private", "This address is in the network of the server. Its admin can allow it with TWODB_PRIVATE_HOSTS.")
}
fn plain(host: &str) -> String {
    host.trim().trim_start_matches('[').trim_end_matches(']').trim_end_matches('.').to_ascii_lowercase()
}

struct Resolver(Arc<BTreeSet<String>>);
impl Resolve for Resolver {
    fn resolve(&self, name: Name) -> Resolving {
        let allowed = self.0.contains(&plain(name.as_str()));
        Box::pin(async move {
            let found: Vec<_> = tokio::net::lookup_host((name.as_str(), 0)).await?.filter(|a| allowed || !is_own(a.ip())).collect();
            if found.is_empty() {
                return Err(refused().into());
            }
            Ok(Box::new(found.into_iter()) as Addrs)
        })
    }
}

/// Everything that is not an ordinary address on the internet.
fn is_own(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            a == 0 || a == 10 || a == 127 || a >= 224
                || (a == 100 && (64..128).contains(&b))
                || (a == 169 && b == 254)
                || (a == 172 && (16..32).contains(&b))
                || (a == 192 && (b == 168 || (b == 0 && c == 0)))
                || (a == 198 && (b == 18 || b == 19))
        }
        IpAddr::V6(ip) => {
            if let Some(v4) = ip.to_ipv4_mapped() {
                return is_own(v4.into());
            }
            let s = ip.segments();
            let v4 = |hi: u16, lo: u16| is_own(IpAddr::from([(hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8]));
            match s[0] {
                // NAT64 and 6to4 have an IPv4 address inside.
                0x64 if s[1] == 0xff9b => s[2] != 0 || v4(s[6], s[7]),
                0x2002 => v4(s[1], s[2]),
                // Ordinary ones start with 2 or 3.
                first => first & 0xe000 != 0x2000,
            }
        }
    }
}
