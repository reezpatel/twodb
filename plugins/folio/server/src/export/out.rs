//! The file on the disk. It has no name, so nothing is left of it when the server stops.
use folio_core::zip::Zip;
use std::{fs::File, io::{BufWriter, Read, Result as Io, Seek, SeekFrom, Write}};
use twodb_sdk::{prelude::*, runtime::StoredStream};

const PIECE: usize = 256 << 10;

enum Place {
    /// Only one file.
    Alone(BufWriter<File>, u64),
    Zip(Box<Zip<BufWriter<File>>>),
}
/// Writing can take a while, so it never happens where others wait.
pub struct Out(Option<Place>);
impl Out {
    pub fn new(day: Option<(i32, u32, u32)>) -> Result<Out> {
        let file = BufWriter::with_capacity(PIECE, tempfile::tempfile().map_err(failed)?);
        Ok(Out(Some(match day {
            Some(day) => Place::Zip(Box::new(Zip::new(file, day))),
            None => Place::Alone(file, 0),
        })))
    }
    async fn on<T: Send + 'static>(&mut self, f: impl FnOnce(&mut Place) -> Io<T> + Send + 'static) -> Result<T> {
        let mut place = self.0.take().ok_or_else(|| Error::internal("writing has failed before"))?;
        let (place, r) = tokio::task::spawn_blocking(move || {
            let r = f(&mut place);
            (place, r)
        }).await.map_err(Error::internal)?;
        let r = r.map_err(failed)?;
        self.0 = Some(place);
        Ok(r)
    }
    pub async fn begin(&mut self, name: String, packed: bool) -> Result<()> {
        self.on(move |p| if let Place::Zip(z) = p { z.begin(&name, packed) } else { Ok(()) }).await
    }
    /// Gives the bytes in the file so far.
    pub async fn write(&mut self, bytes: impl AsRef<[u8]> + Send + 'static) -> Result<u64> {
        self.on(move |p| {
            match p {
                Place::Zip(z) => z.write_all(bytes.as_ref()).map(|_| z.len()),
                Place::Alone(w, size) => {
                    w.write_all(bytes.as_ref())?;
                    *size += bytes.as_ref().len() as u64;
                    Ok(*size)
                }
            }
        }).await
    }
    pub async fn finish(mut self) -> Result<(File, u64)> {
        let place = self.0.take().ok_or_else(|| Error::internal("writing has failed before"))?;
        let done = tokio::task::spawn_blocking(move || {
            let (w, size) = match place {
                Place::Zip(z) => z.finish()?,
                Place::Alone(w, size) => (w, size),
            };
            let mut file = w.into_inner().map_err(|e| e.into_error())?;
            file.seek(SeekFrom::Start(0))?;
            Ok((file, size))
        });
        done.await.map_err(Error::internal)?.map_err(failed)
    }
}
fn failed(e: std::io::Error) -> Error {
    Error::internal(format!("the file of an export: {e}"))
}

pub fn stream(file: File) -> StoredStream {
    Box::pin(futures_util::stream::try_unfold(file, |mut file| async {
        let read = tokio::task::spawn_blocking(move || {
            let mut piece = vec![0; PIECE];
            let n = file.read(&mut piece)?;
            piece.truncate(n);
            Ok((piece, file))
        });
        let (piece, file) = read.await.map_err(Error::internal)?.map_err(failed)?;
        Ok(if piece.is_empty() { None } else { Some((bytes::Bytes::from(piece), file)) })
    }))
}
