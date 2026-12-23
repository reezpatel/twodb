use twodb_contract::prelude::*;
contract!("example", methods = [Wrong]);

#[method("other.create")]
pub struct Wrong;
impl Returns for Wrong {
    type Output = ();
    type Error = Error;
}

#[method("example.forgotten")]
pub struct Forgotten;
impl Returns for Forgotten {
    type Output = ();
    type Error = Error;
}

#[method("example.typo", pubic)]
pub struct Typo;

fn main() {}
