#![doc = include_str!("../README.md")]
mod methods;
mod types;
pub use methods::*;
pub use types::*;
use twodb_contract::prelude::*;

contract!("layers", methods = [
    ReadGuide, SearchIcons,
    ListBoards, CreateBoard, ChangeBoard, DeleteBoard, GetBoard, Live,
    PutDiagram, GetDiagram, MoveDiagram, DeleteDiagram,
    Describe, GetPicture,
    ListChanges, UndoChange, RedoChange,
    ListComments, AddComment, FinishComment, DeleteComment,
    Export, ListLinks, CreateLink, RemoveLink, GetSharing, ChangeSharing
]);
