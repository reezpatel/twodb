use twodb_contract::prelude::*;

fn open(_: SpaceId) {}
fn main() {
    let user: UserId = Id::new();
    open(user);
}
