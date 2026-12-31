# @twodb/layers-ui

All screens of Layers: the list of boards, and a board with its diagrams, texts, comments and changes. People look, comment, move whole diagrams, choose the theme and undo; drawing is for agents.

- They know neither the browser's address nor its storage: everything comes through the `Host` in [`src/host.ts`](src/host.ts).
- Inside the hub: `src/hub.ts` registers Layers with react-pluggable, and `LayersHub` is loaded when it is opened. All its addresses begin with `/w/<workspace>/layers`; pages move there with `useNavigate` of `src/parts/nav.tsx`.
- Everything on the screen comes from [`blocks`](../../blocks/README.md); the board is its `SceneView`. If something is missing, add it there.
- `useBoard` in `src/board/live.ts` listens to `layers.live` and reads again what is different. It connects again by itself.
- A new change always comes from an agent, as people cannot make one. So each is said, with "Undo".
- A board with the theme `twodb` is light or dark like the app. The others look the same for everybody.
- `src/api` is generated: `UPDATE=1 cargo test -p twodb-server --test types`.
- `GuestPage` is for somebody with a secret link and without an account. It shares the drawings, texts and the export with the board, but has no `Host`: it asks only what `src/guest/ask.ts` can ask.
