# decode

Decode as a website at `/decode` of a TwoDB server. The screens are in [decode-ui](../decode-ui/README.md), sign-in and workspace in [app-kit](../app-kit/README.md).

- **Everything goes through the server**, also to the workers: a browser would not accept their certificates.
- Nothing of a chat is stored in the browser.

```sh
pnpm --filter decode build
```
