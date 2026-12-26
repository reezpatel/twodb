//! Search. What is found is for `engage-core` to say, here it goes on in steps.
use crate::{Cx, store::Store};
use engage_api::*;
use engage_core::rules::search::Looking;
use std::time::Instant;
use twodb_sdk::prelude::*;

/// Then it gives what it has, and where to go on.
const LONG: Duration = Duration::from_secs(4);

pub async fn search(cx: Cx, r: Search) -> Result<Found> {
    let began = Instant::now();
    let mut l = cx.db().tx(move |tx| Looking::begin(&Store(tx), r)).await?;
    // The next steps are about mail only. In between, others can use the tables.
    loop {
        let more;
        (l, more) = cx.db().tx(move |tx| { let more = l.step(&Store(tx))?; Ok::<_, Error>((l, more)) }).await?;
        if !more || began.elapsed() > LONG {
            return Ok(l.found());
        }
    }
}
