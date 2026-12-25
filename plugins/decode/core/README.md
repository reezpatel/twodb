# decode-core

What the shared settings and memories of Decode may look like. The server checks each change with it, and a worker uses it before it saves something offline, so that an agent hears at once what is wrong.

- `Check` for each table: names, lengths, addresses.
- `folder_principal("twodb")` gives `folder/twodb`, the name under which a project keeps its memories.
- `same_name` says when two names count as the same.
