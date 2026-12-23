//! Code that must not compile, and what the compiler says about it.
//! After a change on purpose: `TRYBUILD=overwrite cargo test -p twodb-kernel --test wrong`
#[test]
fn does_not_compile() {
    trybuild::TestCases::new().compile_fail("tests/wrong/*.rs");
}
