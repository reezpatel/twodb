use twodb_contract::prelude::*;
contract!("example", tables = [LocalRow]);

#[table(sync)]
struct Undecided {
    id: Id<Undecided>,
}

#[table(visible = "owner")]
struct WhoseRow {
    id: Id<WhoseRow>,
}

#[table(visible = "owner", owner = "user")]
struct NoUserRow {
    id: Id<NoUserRow>,
    user: String,
}

#[table(visible = "server")]
struct TextIdRow {
    id: String,
}

#[table(visible = "parent(TextIdRow, other)")]
struct WrongParentRow {
    id: Id<WrongParentRow>,
    other: Id<NoUserRow>,
}

#[table(sync, visible = "workspace")]
struct ForgottenRow {
    id: Id<ForgottenRow>,
    #[merge(sum)]
    title: String,
}

#[table(visible = "workspace")]
struct LocalRow {
    id: Id<LocalRow>,
    size: std::time::Duration,
}

#[table(visible = "server", index = "size, colour")]
struct NoColumnRow {
    id: Id<NoColumnRow>,
    size: i64,
}

#[table(visible = "server", index = "size")]
struct SingleRow {
    id: Id<SingleRow>,
    size: i64,
}

#[table(visible = "server", index = "size, id", index = "size,id")]
struct TwiceRow {
    id: Id<TwiceRow>,
    size: i64,
}

fn main() {}
