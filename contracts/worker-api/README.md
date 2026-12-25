# worker-api

What a worker of Decode offers to its apps. The worker is a program on a machine, not a plugin of the server, but it speaks in the same way: JSON-RPC 2.0 over a WebSocket, methods that stream send `kernel.piece`, and `kernel.cancel` ends one.

- **Log:** all that happens in a session has a number, counted from 1 without gaps. `worker.session.open` gives everything after the number that an app has, then goes on live. So nothing is missing or double after a lost connection.
- **Live pieces** have no number: text while it is written, and output of a running tool. They are only for showing it early. What is final comes with a number.
- **Status** of all sessions comes from `worker.session.watch`.
- An app must ignore kinds of log items, statuses and fields that it does not know.
