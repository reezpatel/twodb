# Fincal API

The shared, typed contract for Fincal. Amounts are signed integer paise in INR; quantities are
1e-8 units, prices are 1e-4 rupees and rates are hundredths of a percent. There are no spaces.
Every member sees and may change all household data, including suggestions; `owner_id` only says whose an item is. Preferences are each person’s own. Prices and listings remain server-only.

This crate deliberately contains data and contract definitions only. Validation, calculations and
mutations live in `fincal-core`; HTTP price retrieval and exports live in the server plugin.
