# worker-client

A connection to a [`twodb-worker`](../twodb-worker), for apps and for the server, which passes on the web page. Messages are passed as they are; what can be said is in [`worker-api`](../../contracts/worker-api).

| | On the same machine | On another one |
|---|---|---|
| Who it is | The key of the worker | A ticket of the hub, which is repeated every 4 minutes. A key from an earlier visit is enough only while the worker cannot reach the hub |
| Encryption | None | Always. Only the certificate with the fingerprint from the hub is accepted, so no other machine can pretend to be the worker |

`Connection` ends when it is dropped, and `next` gives `None` when the other side is gone. It does not come back by itself: whoever uses it knows what it has seen already.

## The editor of a worker

A web view neither accepts the certificate of a worker nor sends a key, so it gets an address of its own:

- **In an app**, `EditorAddress` listens on this machine, at a port for each worker. The address has a secret of 64 letters in its path; every other path is answered with 404. It ends when it is dropped.
- **On the website**, the server does the same under another name (`TWODB_EDITOR_URL`), with `Editor`.

Each keeps a connection to the worker and gets another key when that one is over, so an open page goes on after the worker was started again. The editor is a stranger to the page around it: it has another origin, gets none of its cookies, and may use a service worker only below its own address.
