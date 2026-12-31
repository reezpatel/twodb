#![doc = include_str!("../README.md")]
mod methods;
mod types;
pub use methods::*;
pub use types::*;
use twodb_contract::prelude::*;

contract!("folio", methods = [
    Start,
    CreatePage, ChangePage, PreviewMove, MovePage, CopyPage, GetPage, WriteBlocks, TrashPages, RestorePages, ListTrash, DeletePage, SetFavorite, Backlinks,
    ListVersions, GetVersion, RestoreVersion, StartExport, GetExport,
    CreateDatabase, ConvertDatabase, GetDatabase, ChangeDatabase, AddColumn, ChangeColumn, PreviewColumn, ConvertColumn, DeleteColumn, UndoColumn, SaveChoices, SaveView, DeleteView,
    ListRows, GroupRows, SaveRows, TrashRows, RestoreRows, OpenRow, CheckFormula, RunSql,
    Search, AddFile, FinishFile, FileLink, Live
]);
