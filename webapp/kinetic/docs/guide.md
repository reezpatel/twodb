# Guide

A workflow does work by itself: something starts it, then its steps run one after the other.

## The first one

1. Press **+** beside **Projects**, and give the project a name and a space.
2. **New workflow**, then **Choose a trigger**: by hand, a schedule, an event such as "Mail received", or a webhook.
3. Press the **+** behind it and choose a step.
4. Fill in its settings on the right. The draft is saved by itself.
5. **Run** tries the draft. It really does everything, with your access. Only you see this run.
6. **Publish**. From now on it runs by itself, **with your access**, and all members can see what it did.

## Projects and folders

- A project holds workflows that belong together. It is linked to **one space**, and all its workflows and runs are there.
- With another space, everything in the project moves along. Its workflows then only hear of what happens in that space.
- In a project, folders can hold workflows and other folders. The search looks in all of them.
- A new workflow is made in the folder that is open, or was open last. **Name and place** in its menu moves it.
- Runs, approvals and credentials are shared by all projects.
- Workflows from before there were projects are in one project for each space, with the name of the space.

## What it did

Each workflow has two sides: **Editor** and **Runs**. Under Runs, choose a run, then a step to see what it got and gave.

## Values from earlier steps

Every text field can take `{{ .. }}`. Suggestions appear while you type.

| Write | Gives |
|---|---|
| `{{ trigger.message.subject }}` | What started it |
| `{{ steps.find.tickets }}` | The result of the step called `find` |
| `{{ entry }}`, `{{ round }}` | Inside "For each" |
| `{{ steps.a.note \| default('none') }}` | Something else if it is missing. Without this, a missing value is an error |
| `{{ now \| format_time('%d.%m.%Y', 'Europe/Berlin') }}` | Today |

## Try without doing everything

- **Try this step** does only this one, with the data of the run that is shown.
- **Pin** keeps a result. Runs of the draft then take it instead of doing the step. Published runs never use it.

## If something fails

| Setting of a step | |
|---|---|
| Try again | Up to 20 times, with longer and longer waits |
| If it fails | End the run, go on, or go another way |

- **Go on from the failed step** repeats a run without doing again what worked.
- In the settings of the workflow you choose who gets a notice, at most one each hour. Switch notices on for your browser under **Approvals**.
- After 20 failures in a row a workflow is switched off.

## Good to know

- **A step can happen twice** if the server stops in the middle of it. Mails, tickets and messages in TwoDB are safe from this; requests to other services are not.
- Code and commands need a [worker](../../decode/README.md) on a machine. If it is offline, the run waits for it: an hour, unless you change it.
- An agent only has the tools you choose. MCP servers and skills come from the shared settings of Decode.
- A credential is only sent to the servers written in it, and nobody can read it again.
- Copy steps with Ctrl C and paste them into another workflow. Press **?** for all keys.
