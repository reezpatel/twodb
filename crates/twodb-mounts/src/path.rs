use crate::{Error, ErrorCode, MAX_DEPTH, Result};
use std::{
    ffi::{OsStr, OsString},
    fmt,
};

/// A root-relative, host-native path. No component is `.`, `..`, empty or a separator.
///
/// Invalid UTF-8 is supported. Do not persist this as a public node id or expose it in errors.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct RelativePath(Vec<OsString>);

impl RelativePath {
    /// The mount root itself.
    pub fn root() -> Self {
        Self(Vec::new())
    }

    /// Parses a platform-native relative path using `/` separators.
    pub fn new(path: impl AsRef<OsStr>) -> Result<Self> {
        let bytes = path.as_ref().as_encoded_bytes();
        if bytes.is_empty() {
            return Ok(Self::root());
        }
        if bytes.starts_with(b"/") || bytes.ends_with(b"/") || bytes.contains(&0) {
            return Err(Error::new(ErrorCode::InvalidPath, "Use a normalized root-relative path."));
        }
        let mut result = Self::root();
        for part in bytes.split(|b| *b == b'/') {
            // Unix host names are bytes; split cannot split inside a non-ASCII codepoint because '/'
            // is ASCII and UTF-8 continuation bytes are >= 0x80.
            let name = unsafe { OsStr::from_encoded_bytes_unchecked(part) };
            result.push(name)?;
        }
        Ok(result)
    }

    /// One host-native file or directory name, not a path.
    pub fn child(&self, name: impl AsRef<OsStr>) -> Result<Self> {
        let mut result = self.clone();
        result.push(name)?;
        Ok(result)
    }

    pub fn push(&mut self, name: impl AsRef<OsStr>) -> Result<()> {
        let name = name.as_ref();
        if name.is_empty()
            || name == OsStr::new(".")
            || name == OsStr::new("..")
            || name.as_encoded_bytes().contains(&b'/')
            || name.as_encoded_bytes().contains(&0)
        {
            return Err(Error::new(ErrorCode::InvalidPath, "A host name is not a safe path component."));
        }
        if self.0.len() == MAX_DEPTH {
            return Err(Error::new(ErrorCode::TooDeep, "The mount path exceeds the maximum depth."));
        }
        self.0.push(name.to_owned());
        Ok(())
    }

    pub fn parent(&self) -> Option<Self> {
        if self.0.is_empty() {
            return None;
        }
        let mut result = self.clone();
        result.0.pop();
        Some(result)
    }

    pub fn file_name(&self) -> Option<&OsStr> {
        self.0.last().map(OsString::as_os_str)
    }

    pub fn depth(&self) -> usize {
        self.0.len()
    }

    pub fn components(&self) -> impl Iterator<Item = &OsStr> {
        self.0.iter().map(OsString::as_os_str)
    }

    /// Display-only escaped form for privileged diagnostics; not suitable for host lookup.
    pub fn display_escaped(&self) -> String {
        self.0.iter().map(|s| s.to_string_lossy().into_owned()).collect::<Vec<_>>().join("/")
    }
}

impl fmt::Debug for RelativePath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_tuple("RelativePath").field(&self.display_escaped()).finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_are_normalized_components_not_strings() {
        assert_eq!(RelativePath::new("").unwrap().depth(), 0);
        assert_eq!(RelativePath::new("a/b").unwrap().depth(), 2);
        for bad in ["/", "/a", "a//b", "./a", "a/./b", "..", "a/..", "a\\..\\outside"] {
            // Backslash is a valid Unix name, not traversal. It is retained by this Unix backend.
            if bad == "a\\..\\outside" {
                assert_eq!(RelativePath::new(bad).unwrap().depth(), 1);
            } else {
                assert!(RelativePath::new(bad).is_err(), "{bad}");
            }
        }
        assert_eq!(RelativePath::new("a").unwrap().push("a/b").unwrap_err().code(), ErrorCode::InvalidPath);
        assert_eq!(RelativePath::root().file_name(), None);
    }
}
