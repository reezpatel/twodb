# kinetic

Runs the workflows of a workspace. [What it offers](../../../contracts/kinetic-api/README.md), [the rules](../core/README.md).

| File | |
|---|---|
| `engine` | A run: how it starts, what comes next, how it ends. Only inside of transactions |
| `steps` | Does each step in a job of its own |
| `triggers` | Events, schedules, webhooks |
| `list` | Events and actions of the other plugins |
| `machines` | Code and commands, as jobs of Dispatch. `start.mjs` runs the code there |
| `ask`, `agent` | A question to a model, and an agent with tools. Both go through TwoRouter |
| `web`, `credentials` | The HTTP step, and what it signs in with |
| `workflows`, `runs`, `approvals`, `packages` | Methods |
| `upkeep` | Notices, cleaning up, finding what was lost |
| `templates.json` | Templates that come with Kinetic. A test opens each of them |

## Projects

- Folders and workflows have the id of their project, and are in the same space. `workflows::save_project` moves all of them, as lists and runs only look at the space of the workflow.
- `tables::FIRST_PROJECTS` gives each space that had workflows before a project with the id and the name of the space.

## How a run goes on

- The result of a step and **what follows from it are saved together**, with the jobs of the next steps. So nothing is lost and nothing is started twice.
- Rows have ids made from run, step and round. A second one is not possible.
- If the server stops in a step, the step is done again. What it creates elsewhere gets an id made from the step, so it is there once.
- Waiting needs no job: an answer, an event or a time wakes the step.

- Work on a machine is a job of Dispatch. The step sleeps until `dispatch.job_ended` comes, so a restart of the server does not matter.
- An agent saves everything it does before the next thing begins. After a restart it goes on there. A call without a result is not repeated: the model is told that it is unknown.

## Skills and MCP servers of an agent

- They are those of Decode that were chosen for the step, if they [count](../../decode/server/README.md#where-something-counts) for the space of the workflow, **and those that are only for this workflow**, without being chosen.
- Decode knows the agent of a workflow as `kinetic/<workflow>`. The job `kinetic.tell_decode` tells it all workflows after each change, and once an hour.

## Whose access

- **`cx.as_user` is called where a step begins, an event is looked at, and a chat is told of a failure.** The user always comes from the version or, for a draft, from whoever tries it.
- Everything else works as the server, so a run does not end because the person leaves who happened to start it.

## A new event or action

Add it to `list/<plugin>.rs`. Its form is made from the types there. The last parameter is a text that stays the same if the step is repeated: make ids from it.
