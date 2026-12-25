# Dispatch

Runs commands and jobs on the machines of a workspace, for people and for other plugins. The machines are those with a [worker of Decode](../../crates/twodb-worker/README.md).

| | |
|---|---|
| [contract](../../contracts/dispatch-api/README.md) | Methods |
| `server` | Keeps the jobs and their output, and gives them to the workers |

- **A plugin of its own,** so that the limited key of a worker cannot start anything: an agent on one machine must not reach the others.
- **The worker opens the connection,** so nothing has to be open on its machine.
- **Every member can start a job on every worker.** It runs there as the system user of the worker, and can read what that user can.
- **Seen by** whoever started it and by the owner of the machine.

## What happens when something breaks

| What | Happens |
|---|---|
| The worker is offline | The job waits, a day unless it says otherwise. Then it is `expired` |
| The connection is cut | The job goes on. The missing output comes afterwards |
| The worker is started again | The same |
| The machine is started again | `lost`, with the output until then |
| It is not known whether a job was started | The worker knows, as it notes each job before it starts it. So none is started twice |
| The caller of `dispatch.run` goes away | The command is stopped |

Jobs and the last 10 MB of their output are kept for 7 days, at most 1 GB for a workspace. Values of variables are encrypted and deleted when the job is over; only the names are shown. If a command prints one, it is in the output.
