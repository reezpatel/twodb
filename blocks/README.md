# @twodb/blocks

The components of all TwoDB screens. They were copied from the archived library when they were needed; copy more from `archived-v3/blocks` the same way.

## Component categories

The category folders are stable entrypoints that re-export the original implementations. Existing components and `@twodb/blocks` imports stay as they are; no import migration is needed.

| Entrypoint | Role | Examples |
| --- | --- | --- |
| `@twodb/blocks/photons` | Foundational colors, themes, and typography | `ColorPicker`, `ColorDot`, `PALETTE`, `Text`, semantic `typ-*` roles |
| `@twodb/blocks/atoms` | Basic UI primitives | `Button`, `Input`, `ColorPicker`, `Dialog`, `Checkbox` |
| `@twodb/blocks/elements` | Composite UI patterns | `Sidebar`, `Field`, `FormDialog`, `ConfirmDialog` |
| `@twodb/blocks/compound` | Complex, feature-level components | `PinsList`, `Dashboard`, `DataGrid`, `PageEditor` |
| `@twodb/blocks/particles` | Mock screens of whole plugins, to refine their look. See [`particles`](particles/README.md) | TwoRouter |

New components should live in their category folder and use the atoms/elements below them. Existing `src` modules can be re-exported from a category rather than moved. Each component must also remain exported from the root entrypoint; particles are not, as apps do not use them. Shared colors, pure helpers, and React hooks remain available from the root entrypoint.

## Typography

Use the semantic `typ-*` classes for all text. The optional `Text` component accepts `type="…"` as a convenience; old variants remain compatibility aliases. Never add font-size, font-weight, or text-color utilities to application text. The classes are defined with `@apply` in `src/styles.css`.

```tsx
<h1 className="typ-heading-1">Title</h1>
<p className="typ-base-muted">Supporting description</p>
<Text type="body-bold">Emphasized content</Text>
```

Available roles: `display`, `title`, `heading-1` through `heading-6`, `base`, `base-strong`, `base-muted`, `body`, `body-bold`, `body-bold-inverse`, `body-muted`, `hint`, `hint-strong`, `hint-inverse`, `label`, `caption`, `caption-strong`, `tag`, `code`, `code-strong`, `inverse`, `success`, `danger`, `warning`, `info`, and their body-sized `*-body` equivalents. This is the complete set; `TextRole`, the CSS classes, and the Typography showcase use the same list. Use wrapping, alignment, and truncation for layout, not custom type styles.

```sh
pnpm lint:typography
node blocks/scripts/lint-typography.mjs webapp/keeper-ui/src
node blocks/scripts/lint-typography.mjs --warn blocks/src # explicit migration override
```

The lint fails with a nonzero exit code when it finds custom text styles. Blocks and its docs are clean. `pnpm --filter @twodb/blocks check` includes this lint; `--warn` is an explicit opt-in for migrations, not the default.

## Documentation app

`blocks/docs` is the main visual entrypoint for the library. It has live examples, usage snippets, searchable navigation, direct component links, and light/dark themes.

```sh
pnpm blocks
# Open http://localhost:5174
```

Use `pnpm blocks:build` to typecheck and build the docs. More detail is in [`docs/README.md`](docs/README.md).

- **Import from `@twodb/blocks`**, and `@twodb/blocks/styles.css` once per app. Apps use the source, so nothing has to be built.
- **Apps add no styles of their own.** A different look is a new variant here (`variant`, `size`, `tone`, ..).
- **No knowledge of TwoDB in here:** data comes in as properties.
- **Chats:** `Panes` puts list, chat and thread side by side, or one after the other on a phone. `MessageScroller` keeps the place while messages are added above and below; give each entry a `data-key`. `Markdown` with `dialect="chat"` is for what others wrote. `BubbleButtons` are choices in a bubble, `TypingLine` can open more, and `PaneHead` is the line above a pane.
- **Pages:** `PageEditor` writes a flat list of blocks. It gets them from a `PageSource`, which decides what is saved, and `show` brings in what others wrote without moving the cursor. `DocumentPage`, `PageTitle` and `TableOfContents` are around it. `@twodb/blocks/page` has the parts without React, for code that runs in tests: the form of a block, comparing, Markdown.
- **Tables to write in:** `DataGrid` draws only the rows and columns that are seen. Rows come as `lines`: rows, groups, a line for a new row, and one for rows that are not loaded, which asks for them with `onMore`. It has the keyboard, marking, copy and paste, dragging of rows and columns, and totals; what a cell shows and how it is edited comes from outside. For that there are `CellInput`, `CellPopover` and `PickList`, and for showing `TagValues`, `PeopleValues`, `FileValues`, `LinkValue`, `CheckValue`. `PropertyList` shows the same values below each other. Around it: `ViewTabs`, `FilterEditor`, `TotalPick`, `ListLine`, `CardGrid` with `PictureCard`, `DayDrag` for dragging into a `MonthGrid`, `TwoValues` for a conflict.
- **Relations and problems in cells:** `RowValues` shows rows as links, `ProblemValue` says why there is no value. `PickList` finds its options elsewhere with `onSearch`.
- **`FormulaInput`** writes a formula with `{Name}` while its value has `{id}`. It offers functions and properties, and marks a mistake at its place. **`QueryInput`** is for SQL, also with a mistake at its place, and **`ResultTable`** shows what came out.
- **`SceneView`** shows several SVGs on a ground without edges, to move and zoom. It tells which part was clicked (`data-part`), shows numbers at parts, and its titles can be dragged. Their fonts are in `@twodb/blocks/scene.css`.
- **Workflows:** `FlowCanvas` shows steps with lines between them. It keeps nothing: `onMove`, `onConnect`, `onDelete`, `onAdd` .. say what somebody wants, and the app sets new `nodes` and `lines`, so it can also undo. Places are always those on the canvas, also in a loop; the frame of a loop grows by itself. `StepList` is the same as a list, for the keyboard and for the rounds of a run.
- **Code and data:** `CodeField` loads its editor only when it is shown. `ExpressionField` colors `{{ .. }}` and offers values. `JsonView` draws only what is open. `SchemaForm` makes a form from a JSON Schema; what it does not know stays in the value. Its rules are in `code/schema.ts`, without React.
- **`PrintPages`** prints pictures, one on each page, and nothing else of the screen. With it a PDF needs no program of its own.
- **`SidebarTree`** is a tree whose rows can be dragged, also with keys. **`SidePanel mode="screen"`** is a menu that takes a whole phone.
- **`CheckRow whole`** is ticked by pressing it anywhere. **`Section level={2}`** is for sections directly below the title of a page.
- Colors follow the system; `data-theme="light"` or `"dark"` on the root sets one.

`pnpm --filter @twodb/blocks check` checks the types.
