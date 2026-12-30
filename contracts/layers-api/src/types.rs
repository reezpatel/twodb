use serde_json::Value;
use twodb_contract::prelude::*;

/// Names for ids only.
pub struct Board;
pub struct Diagram;
pub struct Change;
pub struct Comment;
pub struct Link;

#[data]
pub struct Guide {
    /// How to work with boards. Empty if a type was asked for.
    pub how: String,
    /// All methods for agents and their fields. Empty if a type was asked for.
    pub methods: Vec<MethodGuide>,
    /// All types, or only the one that was asked for with its forms.
    pub types: Vec<TypeInfo>,
    /// Of the type that was asked for.
    pub detail: Option<TypeGuide>,
}
#[data]
pub struct MethodGuide {
    pub method: String,
    /// A field with `?` can be left out.
    pub fields: Vec<String>,
    pub about: String,
}
#[data]
pub struct TypeInfo {
    pub kind: String,
    /// Another way to draw it: `"form": "stacked"` in the data. Empty for the usual one.
    pub form: String,
    pub name: String,
    /// When to use it.
    pub about: String,
}
#[data]
pub struct TypeGuide {
    pub rules: Vec<String>,
    /// The JSON schema of `data`.
    pub schema: Value,
    pub example: Value,
}

#[data]
pub struct BoardInfo {
    pub id: Id<Board>,
    pub name: String,
    /// `twodb` is light or dark like the app. The others are the ids of `layers.board.get`.
    pub theme: String,
    pub archived: bool,
    pub spaces: Vec<SpaceId>,
    pub diagrams: u32,
    pub open_comments: u32,
    /// Whether people without an account can see it with a link.
    pub shared: bool,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_by: UserId,
    pub edited_at: i64,
}
#[data]
pub struct BoardContent {
    pub board: BoardInfo,
    pub diagrams: Vec<DiagramInfo>,
    pub themes: Vec<ThemeInfo>,
}
#[data]
pub struct ThemeInfo {
    pub id: String,
    pub name: String,
    /// Role and color, e.g. `ink` and `#18181b`. The page sets them as `--layers-ink`.
    pub colors: Vec<(String, String)>,
}
/// A diagram as it is shown. Its data are in `layers.diagram.get`.
#[data]
pub struct DiagramInfo {
    pub id: Id<Diagram>,
    pub key: String,
    pub kind: String,
    pub form: String,
    pub title: String,
    /// Markdown beside it.
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// With roles instead of colors, e.g. `var(--layers-ink)`. Every part has its key in `data-part`.
    pub svg: String,
    /// Those that can be seen in it.
    pub parts: Vec<PartInfo>,
    pub version: i64,
    pub edited_by: UserId,
    /// The program that changed it last. Empty if it did not say.
    pub agent: String,
    pub edited_at: i64,
}
#[data]
pub struct DiagramData {
    pub diagram: DiagramInfo,
    pub data: Value,
    pub findings: Vec<FindingInfo>,
}
#[data]
pub struct PartInfo {
    pub key: String,
    pub name: String,
}
/// Something that does not look good.
#[data]
pub struct FindingInfo {
    pub code: String,
    /// Keys of the parts it is about.
    pub parts: Vec<String>,
    pub text: String,
}
#[data]
pub struct PutReply {
    pub id: Id<Diagram>,
    /// Whether it is new on the board.
    pub created: bool,
    /// Parts that are new, different and gone.
    pub added: u32,
    pub changed: u32,
    pub removed: u32,
    /// Whether the title or the text beside it is different.
    pub words_changed: bool,
    /// Checked after every change. Correct these if you can. None: it looks good.
    pub findings: Vec<FindingInfo>,
    /// For `layers.change.undo`. None if nothing is different.
    pub change: Option<Id<Change>>,
}
/// What undoing, or bringing back, did.
#[data]
pub struct Swapped {
    /// Of the diagram.
    pub key: String,
    /// Whether the diagram is on the board now.
    pub there: bool,
}
#[data]
pub struct Picture {
    /// `image/png`
    pub kind: String,
    /// base64
    pub data: String,
}
#[data]
pub struct ChangeInfo {
    pub id: Id<Change>,
    pub key: String,
    pub title: String,
    pub what: ChangeKind,
    pub added: u32,
    pub changed: u32,
    pub removed: u32,
    /// The same for all changes of one request, which can be undone together.
    pub request: String,
    /// In the words of the agent. May be empty.
    pub label: String,
    pub by: UserId,
    pub agent: String,
    pub at: i64,
    pub undone: bool,
    /// Whether it can be undone now, or brought back if it is undone. Of each diagram only the newest can.
    pub next: bool,
}
#[data]
#[derive(Copy, Eq)]
pub enum ChangeKind { Created, Changed, Deleted }

/// What somebody wants, or says about it. Agents work through those that are not done.
#[data]
pub struct CommentInfo {
    pub id: Id<Comment>,
    /// Of the diagram. None: about the board.
    pub key: Option<String>,
    /// The key of the part of that diagram.
    pub part: Option<String>,
    /// What the part was called when this was written.
    pub part_name: String,
    /// The part as it is now, from `data` of the diagram. None if it is gone, or if it is about more than a part.
    pub about: Option<Value>,
    pub text: String,
    pub by: UserId,
    /// The program that wrote it. Empty if it was a person.
    pub agent: String,
    pub at: i64,
    pub done: bool,
    pub answers: Vec<Answer>,
}
#[data]
pub struct Answer {
    pub id: Id<Comment>,
    pub text: String,
    pub by: UserId,
    pub agent: String,
    pub at: i64,
}

/// What `layers.live` says. Nothing in it but what to load again.
#[data]
pub enum News {
    /// From here on nothing is missed: now read the board.
    Ready,
    /// Its name, theme or spaces.
    Board,
    /// These are new, different, moved or gone.
    Diagrams { ids: Vec<Id<Diagram>> },
    /// Something about comments.
    Comments,
    /// Who has the board open.
    Here { users: Vec<UserId> },
    /// The chat with the agent of this board works, waits, or has ended.
    Chat,
    /// Something was missed: read the board again.
    LoadAgain,
    StillHere,
}

#[data]
#[derive(Copy, Eq)]
pub enum Format {
    /// With real colors and its fonts, so it looks the same everywhere.
    Svg,
    /// Names, texts and the data of the diagrams.
    Json,
    /// Only names and texts.
    Markdown,
}
#[data]
pub struct Exported {
    /// Such as `image/svg+xml`
    pub kind: String,
    pub text: String,
}
#[data]
pub struct LinkInfo {
    pub id: Id<Link>,
    pub name: String,
    pub by: UserId,
    pub at: i64,
    /// None: never.
    pub until: Option<i64>,
}
#[data]
pub struct NewLink {
    pub link: LinkInfo,
    /// Only now; the server keeps nothing from which it could be made again.
    pub secret: String,
}
#[data]
pub struct Sharing {
    pub allowed: bool,
    /// Only the owner of the workspace.
    pub can_change: bool,
}
/// What one user chose for themselves.
#[data]
pub struct Preference {
    /// `twodb` follows light and dark like the app.
    pub theme: String,
    pub themes: Vec<ThemeInfo>,
}
