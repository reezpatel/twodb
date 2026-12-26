#![doc = include_str!("../README.md")]
#![forbid(unsafe_code)]

mod config;
mod error;
mod manifest;
mod path;
mod pattern;

pub use config::{
    BLOCKED_RESPONSE_HEADERS, Header, HeaderRule, Redirect, Resolved, Rewrite, SiteConfig, TrailingSlash, resolve_request,
    resolve_request_with_query,
};
pub use config::{
    MAX_CONFIG_BYTES, MAX_HEADER_NAME_BYTES, MAX_HEADER_RULES, MAX_HEADER_VALUE_BYTES, MAX_HEADERS_PER_RULE, MAX_REDIRECTS, MAX_REWRITES,
};
pub use error::{Error, Result};
pub use manifest::{FileEntry, MAX_MANIFEST_FILES, validate_manifest};
pub use path::{
    MAX_CHANNEL_BYTES, MAX_HOST_BYTES, MAX_MANIFEST_PATH_BYTES, MAX_PATH_SEGMENTS, MAX_REQUEST_PATH_BYTES, MAX_SLUG_BYTES, normalize_host,
    normalize_path, normalize_request_path, validate_channel, validate_slug,
};
pub use pattern::{MAX_DESTINATION_BYTES, MAX_PATTERN_BYTES};
pub use pattern::{headers_for, match_path};
