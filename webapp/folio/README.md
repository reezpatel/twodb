# folio

Folio as a website: pages at `/folio` of a TwoDB server. The screens are in [folio-ui](../folio-ui/README.md); this is what they need from a browser.

| Part | What it does |
|---|---|
| `src/main.tsx` | Starts the website with [app-kit](../app-kit/README.md), which signs in and lets the user choose exactly one space |
| `src/host.ts` | The `Host` of folio-ui: the one of app-kit, addresses of pages, and the page that was open last |

## Addresses

| Address | Screen |
|---|---|
| `/folio` | The space that was open last, else the first |
| `/folio/<space>` | The page that was open last in this space |
| `/folio/<space>/p/<page>` | A page or a database |
| `/folio/<space>/p/<page>?view=<id>&row=<id>` | One view of a database, with a row beside it. A calendar has `day=` too |
| `/folio/<space>/all` | All pages of the space as a table |
| `/folio/<space>/p/<page>/history?version=<id>` | What was on it before |
| `/folio/<space>/search?text=`, `/folio/<space>/trash` | |
| `/folio?workspace=<id>` | Opens a certain workspace. The hub links to it |

The space is in every address, so a link opens the right one, and two tabs can show two spaces.

## Rules

- **Nothing of a page is stored in the browser.** Only the ids of the workspace, the space and the page that were open last are in `localStorage`.
- The page reaches the server and the file storage, nothing else. `twodb-server` sets these rules for `/folio`.
- The bucket has to allow the website (CORS): `GET` and `PUT` from the address of the server, with the headers `content-type` and `if-none-match`.

## Work on it

```bash
pnpm --filter folio build                                                    # twodb-server takes the files in dist
CHROMIUM=$(which chromium) RUSTFS=.. cargo test -p twodb-server --test folio # in a real browser, also with two people
```

