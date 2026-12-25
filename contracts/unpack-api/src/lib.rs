#![doc = include_str!("../README.md")]
mod methods;
mod tables;
pub use methods::*;
pub use tables::*;
use twodb_contract::prelude::*;
contract!(
    "unpack",
    methods = [Inventory, SaveLocation, SaveItem, ChangeQuantity, ArchiveItem, ArchiveLocation, AttachPhoto, RemovePhoto, OrderPhotos, FindCode],
    tables = [LocationRow, ItemRow, ItemPhotoRow]
);
