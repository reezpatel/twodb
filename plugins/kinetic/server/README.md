# kinetic

Runs the workflows of a workspace. [What it offers](../../../contracts/kinetic-api/README.md), [the rules](../core/README.md).

| File | |
|---|---|
| `engine` | A run: how it starts, what comes next, how it ends. Only inside of transactions |
| `steps` | Does each step in a job of its own |
| `triggers` | Events, schedules, webhooks |
| `list` | Events and actions of the other plugins |
| `web`, `credentials` | The HTTP step, and what it signs in with |
| `workflows`, `runs`, `approvals`, `packages` | Methods |
| `upkeep` | Notices, cleaning up, finding what was lost |

## How a run goes on

- The result of a step and **what follows from it are saved together**, with the jobs of the next steps. So nothing is lost and nothing is started twice.
- Rows have ids made from run, step and round. A second one is not possible.
- If the server stops in a step, the step is done again. What it creates elsewhere gets an id made from the step, so it is there once.
- Waiting needs no job: an answer, an event or a time wakes the step.

## Whose access

- **`cx.as_user` is called where a step begins, an event is looked at, and a chat is told of a failure.** The user always comes from the version or, for a draft, from whoever tries it.
- Everything else works as the server, so a run does not end because the person leaves who happened to start it.

## A new event or action

Add it to `list/<plugin>.rs`. Its form is made from the types there. The last parameter is a text that stays the same if the step is repeated: make ids from it.
