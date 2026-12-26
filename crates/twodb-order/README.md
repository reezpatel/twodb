# twodb-order

Places in a list: texts that sort between their neighbours, so moving something changes one row.

```rust
use twodb_order::between;

let first = between(None, None).unwrap();
let last = between(Some(&first), None).unwrap();
let middle = between(Some(&first), Some(&last)).unwrap();
assert!(first < middle && middle < last);
```

- They are compared by their bytes. If two are equal, let the id decide.
- `a0` is an integer. Its first letter says how many digits it has: `a` one, `b` two, and `Z` one below zero, `Y` two. So adding at an end does not make places longer. After it comes a fraction for what is in between.
- `is_place` says whether a text is one. Check it if it comes from outside, or `between` finds nothing beside it.
- After thousands of moves to the same spot, places get longer than `LONG`. Then number the list again with `spread`.
