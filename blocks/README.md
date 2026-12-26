# @twodb/blocks

The components of all TwoDB screens. They were copied from the archived library when they were needed; copy more from `archived-v3/blocks` the same way.

- **Import from `@twodb/blocks`**, and `@twodb/blocks/styles.css` once per app. Apps use the source, so nothing has to be built.
- **Apps add no styles of their own.** A different look is a new variant here (`variant`, `size`, `tone`, ..).
- **No knowledge of TwoDB in here:** data comes in as properties.
- **Chats:** `Panes` puts list, chat and thread side by side, or one after the other on a phone. `MessageScroller` keeps the place while messages are added above and below; give each entry a `data-key`. `Markdown` with `dialect="chat"` is for what others wrote.
- **Pages:** `PageEditor` writes a flat list of blocks. It gets them from a `PageSource`, which decides what is saved, and `show` brings in what others wrote without moving the cursor. `DocumentPage`, `PageTitle` and `TableOfContents` are around it. `@twodb/blocks/page` has the parts without React, for code that runs in tests: the form of a block, comparing, Markdown.
- **`SidebarTree`** is a tree whose rows can be dragged, also with keys. **`SidePanel mode="screen"`** is a menu that takes a whole phone.
- **`CheckRow whole`** is ticked by pressing it anywhere. **`Section level={2}`** is for sections directly below the title of a page.
- Colors follow the system; `data-theme="light"` or `"dark"` on the root sets one.

`pnpm --filter @twodb/blocks check` checks the types.
