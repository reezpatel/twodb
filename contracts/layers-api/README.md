# layers-api

What Layers offers: methods and their types. Nothing is synced, so there are no tables here.

An agent draws like this:

1. `layers.guide` lists the types of diagrams. With `kind`, it gives the rules, the fields and an example of one.
2. `layers.board.create`, or `layers.board.list` for one that is there.
3. `layers.diagram.put` with the data. **Without positions**, the server places everything. The reply says in words what does not look good.
4. `layers.picture` gives a PNG to look at.

- A diagram has a `key` on its board, chosen by the agent, e.g. `checkout-flow`. The same key again changes that diagram.
- A part of a diagram has a `key` too. `put` changes what is sent and keeps the rest. A field with `null` is removed, `remove` takes parts away together with their arrows, and `replace` starts anew.
- If one part is wrong nothing is saved. The error `layers.data` says where: `{"at": "arrows[2].to"}`.
- Each change can be undone for 30 days, one after the other for each diagram, the newest first.
- Several changes with the same `request` are one for people: `whole` undoes them all, or none.
- People write what they want in comments. An agent reads the open ones, changes the diagram, and finishes them with an answer.
- Only the list and a new board need a selected space. All others work with the id of the board.
- `layers.export` gives SVG with its fonts, JSON or Markdown. The methods for links are only for people. What somebody with a link can ask is not here, see the [plugin](../../plugins/layers/server/README.md#guests).
