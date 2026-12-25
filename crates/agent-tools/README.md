# agent-tools

Tools with which an AI agent works on a computer: files, search, commands and web pages. They are [`Tool`](../agent-core/src/tool.rs)s for `agent-core`.

**Never use this crate in the server.** It reads and writes files and runs commands with the rights of the program it is in. A test fails if `twodb-server` depends on it.

```rust
use agent_tools::{ToolSettings, Tools};

let folder = std::env::temp_dir();
let tools = Tools::new(ToolSettings::new(&folder, folder.join("outputs"))).unwrap();
let names: Vec<_> = tools.all().iter().map(|t| t.info().name).collect();
assert_eq!(names, ["read", "list", "glob", "grep", "edit", "write", "shell", "fetch"]);
```

`tools.conditions()` is for pokes that wait for a command. `tools.shorten()` treats long results of other tools, e.g. of an MCP server, in the same way.

## Tools

| Tool | Does |
|---|---|
| `read` | Text with line numbers, up to 2000 lines at once. Pictures up to 5 MB, recognised by their content |
| `list` | What is in a folder |
| `glob` | Files by name, the newest first |
| `grep` | Regular expression in files, line by line: the lines, only the names, or how many |
| `edit` | Replaces exact text, several places at once: all or none |
| `write` | Writes a whole file and makes its folders |
| `shell` | Runs a command with `bash -lc`, or `sh`. 2 minutes, at most 10 |
| `fetch` | Web page as Markdown, other text, pictures. 5 MB, 30 seconds, 5 redirects |

- No result is longer than 20,000 characters. If something is left out, the result says so and how to go on. Long outputs of `shell` and `fetch` are saved in `outputs`, in a folder for each session. Nobody deletes them here.
- `list`, `glob` and `grep` leave out hidden files and those of `.gitignore`, `.ignore` and `.git/info/exclude`, unless `all` is set. The ignore file of the user (`core.excludesFile`) is not used. Links are not followed.
- Devices, pipes and sockets are never opened.
- `fetch` gives only the text of a page that would take too long to turn into Markdown, e.g. with thousands of elements in each other.

## Changing files

- `edit` and `write` refuse if the session did not read the file, or if it changed since. After a restart, or `tools.forget(session)`, files have to be read again.
- A file is replaced at once by a new one. It keeps its permissions, attributes and links to it, and its group and owner where the system allows it. Another name of the same file (hard link) keeps the old content.
- If somebody saves in the same moment, their version stays and the tool says so. On a disk that cannot exchange two files, a very short gap remains. Agents that use these tools save one after the other in a folder, also from different programs.
- `edit` keeps CRLF, the mark at the start (BOM) and a missing last line break.
- Files over 50 MB are only read.

## Commands

- A command gets no input. Its output is shown while it runs. The result has no colours and other signs for terminals.
- It has a process group of its own. When it ends, takes too long or is cancelled, everything in the group is stopped: first kindly, after 2 seconds by force. So **nothing stays in the background**. Only a program that leaves the group, e.g. with `setsid`, is not reached.
- `remove_env` takes variables away from commands. This is no wall: a command runs as the same user and can look for them elsewhere, e.g. in `/proc`.

## Limits

| Setting | Effect |
|---|---|
| `commands: false` | `shell` starts nothing and fails with "Commands are switched off here. Nothing was run." |
| `inside_only: true` | Files only in `folder`, and long outputs of the own session for reading. `..` and links that lead out are refused, also links that are changed meanwhile. `outputs` must be elsewhere |
| `private_addresses: false` | `fetch` refuses this computer and the private network, also after a redirect |

`inside_only` does not hold for commands, so a safe setup needs both. Links with a full path are refused too, even if they lead into the folder.

Made for Linux and macOS.
