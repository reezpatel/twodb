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

#[method("example.nobody", allow_system, only = "super_admin")]
pub struct Nobody;

#[method("example.whoever", only = "admin")]
pub struct Whoever;

fn main() {}
