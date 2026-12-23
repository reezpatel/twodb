# @twodb/blocks

The components of all TwoDB screens. They were copied from the archived library when they were needed; copy more from `archived-v3/blocks` the same way.

- **Import from `@twodb/blocks`**, and `@twodb/blocks/styles.css` once per app. Apps use the source, so nothing has to be built.
- **Apps add no styles of their own.** A different look is a new variant here (`variant`, `size`, `tone`, ..).
- **No knowledge of TwoDB in here:** data comes in as properties.
- Colors follow the system; `data-theme="light"` or `"dark"` on the root sets one.

`pnpm --filter @twodb/blocks check` checks the types.
