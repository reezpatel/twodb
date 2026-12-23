//! Two made-up contracts. They exist only in these tests.
#![allow(dead_code)]

pub mod example_api {
    use twodb_contract::prelude::*;

    contract!("example", methods = [CreateItem, CountItems, Cleanup, WhoCalls, Crash, Slow, Loop, OneSpace]);

    #[method("example.create", public)]
    pub struct CreateItem {
        pub title: String,
    }
    impl Returns for CreateItem {
        type Output = Item;
        type Error = ExampleError;
    }

    #[method("example.count")]
    pub struct CountItems;
    impl Returns for CountItems {
        type Output = u32;
        type Error = ExampleError;
    }

    #[method("example.cleanup", allow_system, spaces = "none")]
    pub struct Cleanup;
    impl Returns for Cleanup {
        type Output = ();
        type Error = Error;
    }

    #[method("example.who", public)]
    pub struct WhoCalls {}
    impl Returns for WhoCalls {
        type Output = String;
        type Error = Error;
    }

    #[method("example.crash", public)]
    pub struct Crash;
    impl Returns for Crash {
        type Output = ();
        type Error = Error;
    }

    #[method("example.slow", public)]
    pub struct Slow;
    impl Returns for Slow {
        type Output = ();
        type Error = Error;
    }

    #[method("example.loop", public)]
    pub struct Loop;
    impl Returns for Loop {
        type Output = ();
        type Error = Error;
    }

    #[method("example.one_space", public, spaces = "single")]
    pub struct OneSpace;
    impl Returns for OneSpace {
        type Output = SpaceId;
        type Error = Error;
    }

    #[data]
    pub struct Item {
        pub id: Id<Item>,
        pub title: String,
        pub user: UserId,
    }

    #[contract_error]
    pub enum ExampleError {
        /// The title is empty.
        TitleEmpty,
        /// The title is too long.
        TitleTooLong { most: u32 },
    }
}

pub mod second_api {
    use super::example_api::Item;
    use twodb_contract::prelude::*;

    contract!("second", methods = [Import, AskWho, EachSpace]);

    /// Creates one item per title, with the other plugin.
    #[method("second.import", public)]
    pub struct Import {
        pub titles: Vec<String>,
    }
    impl Returns for Import {
        type Output = Imported;
        type Error = SecondError;
    }

    #[method("second.ask_who", public)]
    pub struct AskWho;
    impl Returns for AskWho {
        type Output = String;
        type Error = SecondError;
    }

    #[method("second.each_space", public)]
    pub struct EachSpace;
    impl Returns for EachSpace {
        type Output = Vec<SpaceId>;
        type Error = SecondError;
    }

    #[data]
    pub struct Imported {
        pub items: Vec<Item>,
        pub skipped: u32,
        pub total: u32,
    }

    #[contract_error]
    pub enum SecondError {
        /// There is nothing to import.
        Nothing,
    }
}
