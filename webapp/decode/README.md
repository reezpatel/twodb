# decode

The old address of Decode, `/decode`. Decode itself is in the [hub](../twodb-hub/README.md) now, see [decode-ui](../decode-ui/README.md).

- **Old addresses go on working**: they open the same page in the hub, in the workspace that was used last.
- `public/sw.js` stays here, so that browsers with notifications keep them. It shows notifications while Decode is closed. They are switched on in the settings, under *You*.

```sh
pnpm --filter decode build
```
