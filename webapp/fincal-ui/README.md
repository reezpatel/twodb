# Fincal UI

The production Fincal screens shared by the TwoDB hub and the Tauri Android app. The hub supplies an online `webHost`; Android supplies a `nativeHost` backed by `fincal-client` and its encrypted synchronized database.

Everything visible here comes from `fincal-api`, never from the Blocks design particle or archived v3 plugin. Amounts cross the API in integer paise.

## Checks

```sh
pnpm --filter @twodb/fincal-ui check
RUSTFS=/path/to/rustfs CHROMIUM=chromium node webapp/fincal-ui/test/browser.mjs
```

The browser test starts a disposable Fincal server, RustFS bucket and real hub. It covers account and transaction editing, encrypted receipt upload/download, real CSV/XLSX files, planning, wealth, saved plans, calculators, responsive routes and accessibility.
