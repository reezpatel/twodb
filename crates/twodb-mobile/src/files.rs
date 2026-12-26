use crate::{Result, phone::lock, runtime::blocking};
use std::{io::{Read, Seek, SeekFrom}, sync::{Arc, Mutex}};
use twodb_client::OpenFile;
use twodb_contract::Error;

/// Never more at once, whatever Kotlin asks for.
const MOST: u32 = 1 << 20;

/// A file on this phone, decrypted only in memory. It can be read at any place, as for playing a video.
#[derive(uniffi::Object)]
pub struct PhoneFile {
    size: u64,
    kind: String,
    file: Arc<Mutex<OpenFile>>,
}
impl PhoneFile {
    pub(crate) fn new(f: OpenFile) -> Self {
        PhoneFile { size: f.size(), kind: f.kind.clone(), file: Arc::new(Mutex::new(f)) }
    }
}
fn read(file: &Mutex<OpenFile>, at: u64, most: u32) -> Result<Vec<u8>> {
    let mut f = lock(file);
    let read = |f: &mut OpenFile| -> std::io::Result<Vec<u8>> {
        f.seek(SeekFrom::Start(at))?;
        let mut bytes = Vec::with_capacity(most.min(MOST) as usize);
        f.take(most.min(MOST) as u64).read_to_end(&mut bytes)?;
        Ok(bytes)
    };
    Ok(read(&mut f).map_err(|e| Error { detail: Some(e.to_string()), ..Error::new("file.unreadable", "This file cannot be read.") })?)
}
#[uniffi::export]
impl PhoneFile {
    pub fn size(&self) -> u64 {
        self.size
    }
    /// Such as `image/png`. Empty if nobody knows.
    pub fn kind(&self) -> String {
        self.kind.clone()
    }
    /// At most 1 MB. Empty at the end.
    pub async fn read(&self, at: u64, most: u32) -> Result<Vec<u8>> {
        let file = self.file.clone();
        blocking(move || read(&file, at, most)).await
    }
    /// The same on the thread of the caller, for the parts of Android that want it so. Never on the one of the screen.
    pub fn read_now(&self, at: u64, most: u32) -> Result<Vec<u8>> {
        read(&self.file, at, most)
    }
}
