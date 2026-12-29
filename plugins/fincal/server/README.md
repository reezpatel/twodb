# Fincal server plugin

The online Fincal backend. Registers the shared contract, validates methods and offline edits,
provides reports and exports, and maintains listings, prices, suggestions and net-worth history.
Without object storage the finance screens still work; uploading and exporting files return
`file.no_storage`.
Workspace members can read finance data; only owners can change their own data. Budgets are
household-only. All money is INR integer paise. No legacy migration, statement import or AI.
