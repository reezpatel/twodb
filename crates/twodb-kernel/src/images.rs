//! Makes small versions of images. The files come from users, so nothing about them is trusted.
use image::{
    DynamicImage, ImageDecoder, ImageError, ImageReader, Limits,
    codecs::jpeg::JpegEncoder,
    error::{LimitError, LimitErrorKind},
};
use std::io::Cursor;
use tokio::sync::Semaphore;
use twodb_sdk::Error;

/// Each needs a lot of memory.
static AT_ONCE: Semaphore = Semaphore::const_new(2);
const LARGEST_SIDE: u32 = 20_000;
const MOST_MEMORY: u64 = 512 << 20;

/// An image of at most `side` pixels in both directions, and whether it is a PNG. Otherwise a JPEG,
/// which is smaller but cannot be transparent.
pub(crate) async fn shrink(bytes: Vec<u8>, side: u32) -> Result<(Vec<u8>, bool), Error> {
    let _one = AT_ONCE.acquire().await.map_err(Error::internal)?;
    let result = tokio::task::spawn_blocking(move || make(bytes, side)).await;
    result.map_err(|e| e.to_string()).and_then(|r| r.map_err(|e| e.to_string())).map_err(|e| Error {
        detail: Some(e),
        ..Error::new("file.not_an_image", "There is no small version of this file.")
    })
}

fn make(bytes: Vec<u8>, side: u32) -> image::ImageResult<(Vec<u8>, bool)> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format()?;
    let mut limits = Limits::default();
    (limits.max_image_width, limits.max_image_height, limits.max_alloc) = (Some(LARGEST_SIDE), Some(LARGEST_SIDE), Some(MOST_MEMORY));
    reader.limits(limits);
    let mut decoder = reader.into_decoder()?;
    // `from_decoder` does not look at the limits.
    if decoder.total_bytes() > MOST_MEMORY {
        return Err(ImageError::Limits(LimitError::from_kind(LimitErrorKind::InsufficientMemory)));
    }
    let orientation = decoder.orientation()?; // photos of phones are often stored sideways
    let mut image = DynamicImage::from_decoder(decoder)?;
    if image.width() > side || image.height() > side {
        image = image.thumbnail(side, side);
    }
    image.apply_orientation(orientation);
    let image = image.to_rgba8();
    let png = image.pixels().any(|p| p[3] < 255);
    let mut out = Cursor::new(vec![]);
    if png {
        image.write_to(&mut out, image::ImageFormat::Png)?;
    } else {
        // Written anew, so the place where the photo was taken is not in it.
        DynamicImage::ImageRgba8(image).to_rgb8().write_with_encoder(JpegEncoder::new_with_quality(&mut out, 82))?;
    }
    Ok((out.into_inner(), png))
}
