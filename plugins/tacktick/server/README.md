# tacktick

The Tacktick plugin on the server: boards, tickets, todo lists and habits. What it offers is in [tacktick-api](../../../contracts/tacktick-api/README.md), the rules that need no database are in [tacktick-core](../core/README.md).

Every member of a workspace sees all boards, tickets and habits. Only its owner changes a habit, only its author a comment. Notices and settings are private.

| File | Contains |
|---|---|
| `find` | Tickets, boards, statuses, labels and people by name, and errors that list what would have been right |
| `checks` | What a user may change, by a method or in an app that was offline |
| `follow` | What follows from a change: numbers, closing, the next repeating ticket |
| `activity` | What happened to a ticket, who watches it, who is told |
| `lists`, `info` | Lists with filters and pages, smart lists, search |
| `boards`, `tickets`, `habits`, `notices` | The other methods |
| `place` | The order in lists |
| `upkeep` | What happens by itself |

## Names

`TT-42`, a name or an id. Capitals make no difference. People: `me`, the whole name, or one word of it that nobody else has. A ticket that was moved to another board is still found by its old names.

`tacktick.not_found`, `tacktick.no_such_value` and `tacktick.several` have `data` with `what`, `name` and up to 30 `possible` ones.

## When a ticket changes

All of it is saved together with the change, no matter who made it:

- **Number:** the next of its board. None is used twice, also not after deleting.
- **Closed:** `closed_at` is there while the status means done or cancelled.
- **Repeating:** when it is done, the next one is made. Its id comes from that of the old one, so there is only one, no matter how often and where that is closed. The day counts in the time zone of the user.
- **Activity:** changes of the same person within 5 minutes are one entry. What was changed back leaves nothing. A script has entries of its own.
- **Notices:** for whoever is assigned or mentioned, and for those who watch when somebody comments or it is closed. Never about what they did themselves, and never twice.
- **Events** for other plugins: `ticket_created`, `ticket_changed`, `ticket_closed`, `comment_added`.

A ticket that was made offline is kept, also if its status, type or assignee has gone meanwhile: it then has the first open status, or none. Changing an old ticket to such a status is refused.

What one device did offline arrives in this order: what it deleted, then boards, then the rest. So two things are refused, and the user has to do them again: deleting a status right after its tickets got another one, and changing a ticket right before archiving its board.

If the short name of a board is taken when it arrives from an app, it gets a digit: `HOMES` becomes `HOME2`.

## Search

`text` in the filter of `tacktick.ticket.list` looks into titles, descriptions and comments, and finds a ticket by its name. All words have to be in the title and description together, or all in one comment: a word in the title and another one in a comment do not find it. It looks at the 5000 newest that fit.

## What happens by itself

| Name | When | Does |
|---|---|---|
| `morning` | Every 5 minutes | Tells users what is due and overdue, once a day, when the time in their settings has come |
| `tidy` | Every night | Deletes activity older than 2 years, files that did not arrive within 7 days, and what is left of deleted boards |
| `tacktick.clear` | After a board was deleted | Deletes its tickets, 200 at a time |

- Who leaves the workspace is taken off open tickets. Their habits are archived.
- With a space, its boards and habits are deleted.

## Files

Without a storage for files, everything else works. Uploading then gives `file.no_storage`.

## Tests

`cargo test -p tacktick`. More rounds of random edits on three devices: `ROUNDS=1000 cargo test -p tacktick random`. The times with 20,000 tickets: `cargo test -p tacktick speed -- --nocapture`.
