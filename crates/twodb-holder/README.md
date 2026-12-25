# twodb-holder

Holds the terminals and background jobs of [`twodb-worker`](../twodb-worker), so that they go on while the worker is restarted or updated. It is small and does nothing else, so it is rarely changed itself.

```sh
twodb-holder --data <folder>
```

Nobody has to start it: the worker does this when it needs it. It then runs in a session of its own, without anything from the environment of the worker.

## For the worker

```rust,no_run
use twodb_holder::{Holder, Piece, Start};

# async fn example() -> Result<(), twodb_holder::Problem> {
let holder = Holder::new("/home/me/.local/share/twodb-worker/holder".into(), "/usr/bin/twodb-holder".into());
let program = ["bash", "-lc", "pnpm dev"].map(String::from).into();
let run = holder.start(Start { id: "job-1".into(), folder: "/home/me/project".into(), program, ..Start::default() }).await?;

let mut watching = holder.watch(&run.id, 0).await?;
while let Some(piece) = watching.next().await? {
    if let Piece::Output { at, data } = piece {
        println!("{} bytes from {at}", data.len());
    }
}
# Ok(())
# }
```

- **Job or terminal:** with `terminal` it gets a real one, otherwise pipes. Errors and normal output come together, in their order.
- **`env` is the whole environment.** It is not saved. The only thing added is `TWODB_RUN` with the id.
- **Watching:** all output from a place on, then what comes, as often and by as many as wanted. If the first piece starts later than asked for, the part before is not kept any more. A slow one holds up nobody.
- **Input** waits until the program reads it, at most 1 MB. More is refused.

## When something ends

| What | Happens |
|---|---|
| `stop` | All that it started is asked to end, and forced after 3 seconds. It returns when that is done |
| A job ends by itself | What it left in the background is stopped |
| A terminal ends by itself, e.g. with `exit` | Programs that do not listen to the end of their terminal go on, as usual |
| The worker | Nothing. It finds everything again |
| The holder is asked to (`SIGTERM`) | It stops all runs first |
| The holder is killed, or the machine starts again | The next one tells these runs as `Lost`, with their output. On Linux it also ends what is left of them |

A program that starts another one with `setsid` takes it out of the session of the run. It is not stopped, and not found.

## On the disk

| In the folder | |
|---|---|
| `socket`, `lock` | For the worker; only one holder for each folder. Only this user can open it |
| `runs/<id>/run.json` | What it is and how it ended |
| `runs/<id>/<place>.out` | Output, at least the last 10 MB (`--keep`) |
| `log` | What went wrong in the holder itself |

At most 200 can run at once. Of those that ended the last 200 are kept.

## Changes

- One line of JSON is one request, see [`speak.rs`](src/speak.rs), and each has a connection of its own. Requests and fields can be added, but never changed: the holder may be older than the worker.
- After a change that is worth it, raise `VERSION`. An older holder goes on until nothing runs in it; before the next start it is replaced.

## Run it as a service

If the worker is a service, the system may stop everything that the service started, also the holder: systemd does this with the usual `KillMode=control-group`. Then the holder needs a service of its own.
