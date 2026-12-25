# worker-client

A connection to a [`twodb-worker`](../twodb-worker), for apps and for the server, which passes on the web page. Messages are passed as they are; what can be said is in [`worker-api`](../../contracts/worker-api).

| | On the same machine | On another one |
|---|---|---|
| Who it is | The key of the worker | A ticket of the hub, which is repeated every 4 minutes. A key from an earlier visit is enough only while the worker cannot reach the hub |
| Encryption | None | Always. Only the certificate with the fingerprint from the hub is accepted, so no other machine can pretend to be the worker |

`Connection` ends when it is dropped, and `next` gives `None` when the other side is gone. It does not come back by itself: whoever uses it knows what it has seen already.
