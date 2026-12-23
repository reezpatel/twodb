#![doc = include_str!("../README.md")]
use futures_util::future::BoxFuture;
use reqwest::{Client, Response, StatusCode, Url};
use rusty_s3::{
    Bucket, Credentials, S3Action, UrlStyle,
    actions::{DeleteObject, GetObject, HeadObject, ListObjectsV2, PutObject},
};
use std::{fmt, time::Duration};
use twodb_sdk::{Error, Result, UploadLink, runtime::Storage};

/// For the server's own requests.
const SHORT: Duration = Duration::from_secs(60);

/// How to reach the S3 server.
#[derive(Clone)]
pub struct S3Config {
    /// As the server reaches it, e.g. `http://rustfs:9000`.
    pub endpoint: String,
    /// As apps reach it, if that is different, e.g. `https://s3.example.com`.
    pub public_endpoint: Option<String>,
    /// It must exist, and should be used for nothing else.
    pub bucket: String,
    /// `us-east-1` if the server has no regions.
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
}
impl fmt::Debug for S3Config {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "S3Config({}/{})", self.endpoint, self.bucket)
    }
}

/// Files in an S3 bucket.
pub struct S3 {
    inside: Bucket,
    outside: Bucket,
    credentials: Credentials,
    http: Client,
}

impl S3 {
    pub fn new(c: S3Config) -> Result<S3> {
        let bucket = |endpoint: &str| {
            let url: Url = endpoint.parse().map_err(|e| Error::internal(format!("{endpoint}: {e}")))?;
            Bucket::new(url, UrlStyle::Path, c.bucket.clone(), c.region.clone()).map_err(|e| Error::internal(format!("{endpoint}: {e}")))
        };
        Ok(S3 {
            inside: bucket(&c.endpoint)?,
            outside: bucket(c.public_endpoint.as_deref().unwrap_or(&c.endpoint))?,
            credentials: Credentials::new(c.access_key, c.secret_key),
            http: Client::builder().connect_timeout(Duration::from_secs(10)).read_timeout(SHORT).build().map_err(Error::internal)?,
        })
    }

    /// Fails if the bucket cannot be used. Call it when the server starts.
    pub async fn check(&self) -> Result<()> {
        self.list("check/").await.map(|_| ())
    }
}

/// The link is a password, so it must not get into the log.
fn hide(e: reqwest::Error) -> Error {
    Error::internal(format!("file storage: {}", e.without_url()))
}
async fn good(r: Response) -> Result<Response> {
    if r.status().is_success() {
        return Ok(r);
    }
    let status = r.status();
    let text: String = r.text().await.unwrap_or_default().chars().take(500).collect();
    Err(Error::internal(format!("file storage: {status} {text}")))
}

impl Storage for S3 {
    fn upload_link(&self, key: &str, size: u64, seconds: u64) -> Result<UploadLink> {
        let mut put = PutObject::new(&self.outside, Some(&self.credentials), key);
        // Signed, so the storage refuses another size, and a second upload with the same link.
        let headers = [("content-length", size.to_string()), ("if-none-match", "*".to_string())];
        for (name, value) in &headers {
            put.headers_mut().insert(*name, value.clone());
        }
        let url = put.sign(Duration::from_secs(seconds)).to_string();
        Ok(UploadLink { url, headers: headers.map(|(n, v)| (n.into(), v)).to_vec() })
    }

    fn download_link(&self, key: &str, name: &str, kind: &str, seconds: u64) -> Result<String> {
        let mut get = GetObject::new(&self.outside, Some(&self.credentials), key);
        // As an attachment, so a browser never runs an uploaded web page.
        let name: String = name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
        get.query_mut().insert("response-content-disposition", format!("attachment; filename*=UTF-8''{name}"));
        get.query_mut().insert("response-content-type", kind.to_string());
        Ok(get.sign(Duration::from_secs(seconds)).to_string())
    }

    fn size<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Option<u64>>> {
        Box::pin(async move {
            let url = HeadObject::new(&self.inside, Some(&self.credentials), key).sign(SHORT);
            let r = self.http.head(url).send().await.map_err(hide)?;
            if r.status() == StatusCode::NOT_FOUND {
                return Ok(None);
            }
            let r = good(r).await?;
            // Not `content_length()`, which is the length of the empty body here.
            let size = r.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok());
            size.map(Some).ok_or_else(|| Error::internal("file storage: no size"))
        })
    }

    fn put<'a>(&'a self, key: &'a str, bytes: Vec<u8>) -> BoxFuture<'a, Result<()>> {
        Box::pin(async move {
            let url = PutObject::new(&self.inside, Some(&self.credentials), key).sign(SHORT);
            good(self.http.put(url).body(bytes).send().await.map_err(hide)?).await.map(|_| ())
        })
    }

    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Vec<u8>>> {
        Box::pin(async move {
            let url = GetObject::new(&self.inside, Some(&self.credentials), key).sign(SHORT);
            let r = good(self.http.get(url).send().await.map_err(hide)?).await?;
            Ok(r.bytes().await.map_err(hide)?.to_vec())
        })
    }

    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<()>> {
        Box::pin(async move {
            let url = DeleteObject::new(&self.inside, Some(&self.credentials), key).sign(SHORT);
            let r = self.http.delete(url).send().await.map_err(hide)?;
            if r.status() == StatusCode::NOT_FOUND { Ok(()) } else { good(r).await.map(|_| ()) }
        })
    }

    fn list<'a>(&'a self, prefix: &'a str) -> BoxFuture<'a, Result<Vec<String>>> {
        Box::pin(async move {
            let mut list = ListObjectsV2::new(&self.inside, Some(&self.credentials));
            list.with_prefix(prefix.to_string());
            let r = good(self.http.get(list.sign(SHORT)).send().await.map_err(hide)?).await?;
            let found = ListObjectsV2::parse_response(&r.text().await.map_err(hide)?).map_err(Error::internal)?;
            Ok(found.contents.into_iter().map(|c| c.key).collect())
        })
    }
}
