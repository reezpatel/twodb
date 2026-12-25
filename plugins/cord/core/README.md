# cord-core

The rules and answers of Cord, for the server and later for the app on Android, so that both say the same. It has neither the kernel nor a database: whoever uses it brings the rows, with the traits in `store`.

| Module | Does |
|---|---|
| `store` | What it needs: `Rows` to read, `Changes` to change, and `Table` with the check of each table |
| `checks` | What a user may change, by a method or in an app that was offline |
| `chats`, `messages`, `threads`, `people` | The methods. Each is a function with the request |
| `info` | What lists show: last message, unread, receipts, quotes, threads |
| `notify` | Who gets a notification, and with which words. A plain function |
| `text` | Mentions, a text as one line, links, what an emoji is |

**Unread** is what others wrote after one's own position. Notices, calls and deleted messages do not count. A reply that is only in a thread counts there, for those who follow it.
