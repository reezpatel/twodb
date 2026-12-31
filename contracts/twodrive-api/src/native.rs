//! Interactive-device transfers. The returned opaque links are redeemed by the native shell,
//! never fetched by its WebView. A browser keeps using the ordinary file/upload methods.
use crate::{Contract, Node, StartUpload};
use twodb_contract::prelude::*;

#[method("twodrive.native.file.download", public, interactive_only, spaces = "none", tool = false)]
pub struct NativeDownloadFile {
    pub node_id: Id<Node>,
}
impl Returns for NativeDownloadFile {
    type Output = crate::FileLink;
    type Error = Error;
}

#[method("twodrive.native.file.preview", public, interactive_only, spaces = "none", tool = false)]
pub struct NativePreviewFile {
    pub node_id: Id<Node>,
    /// A smaller version of an image. Mounted files use their original bytes.
    pub image: Option<crate::ImagePreview>,
}
impl Returns for NativePreviewFile {
    type Output = crate::FileLink;
    type Error = Error;
}

#[method("twodrive.native.upload.start", public, interactive_only, spaces = "none", tool = false)]
pub struct NativeStartUpload {
    pub upload: StartUpload,
}
impl Returns for NativeStartUpload {
    type Output = crate::TransferLink;
    type Error = Error;
}
