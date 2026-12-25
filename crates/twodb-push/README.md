# twodb-push

Notifications for closed websites (Web Push). This crate only makes the request: the encrypted body and the signature. The [kernel](../twodb-kernel/README.md) keeps the addresses and sends.

- **`encrypt`**: only the browser that made the address can read the message (RFC 8291). Google, Mozilla or Apple, whose service passes it on, see when it came and how large it is.
- **`ServerKey`**: signs each request, so nobody else can send to an address (RFC 8292). Browsers tie an address to this key. With a new key, everybody has to allow notifications again.

A message has at most `LARGEST` bytes.
