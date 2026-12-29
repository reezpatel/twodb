# Fincal native client

An Android- and Mac-compatible offline facade over `twodb-client::Workspace`. Call `settings` when
opening the client so all Fincal tables sync. Typed methods and `call_json` answer local reads and
writes with the same core implementation as the server. Instrument discovery, historical price
retrieval and exports are forwarded online. Files use the framework's normal upload/finish flow.
