#![doc = include_str!("../README.md")]
mod methods;
mod tables;
pub use methods::*;
pub use tables::*;
use twodb_contract::prelude::*;
contract!(
    "unpack",
    methods = [
        Inventory,
        SaveLocation,
        SaveItem,
        ChangeQuantity,
        DeleteItem,
        MoveItems,
        DeleteLocation,
        SetArchived,
        AttachPhoto,
        RemovePhoto,
        OrderPhotos,
        GenerateLabels,
        LabelHistory,
        NextLabel,
        FindCode,
        ReadActivity,
        ImportCsv,
        ExportCsv
    ],
    tables = [LocationRow, ItemRow, ItemPhotoRow, LabelClaimRow, LabelBatchRow, LabelHistoryRow, ActivityRow]
);
