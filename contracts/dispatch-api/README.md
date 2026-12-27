# dispatch-api

What the plugin `dispatch` offers: commands and jobs on the machines that have a worker. Types only.

| Method | Does |
|---|---|
| `dispatch.workers.list` | Machines: online or not, whether they run commands, load |
| `dispatch.run` | A command with its output, piece by piece. It is stopped if the caller goes away |
| `dispatch.job.start`, `list`, `get`, `watch`, `input`, `stop` | Jobs, which go on without the caller |

The event `dispatch.job_ended` tells other plugins that a job is over, so they do not have to wait for it.

- Every member can start jobs on every worker. A job is seen by whoever started it and by the owner of the machine.
- `env` is for secrets: only the names come back.
- **A key of a worker** can call only what is in `worker_calls`: it gets jobs and tells about them, but starts none.
