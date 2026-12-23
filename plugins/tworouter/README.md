# tworouter

One API for many AI providers. A workspace adds its accounts, with an API key or a subscription, and programs reach all of them through the API of OpenAI. It keeps track of what was used and what is left.

| Folder | What |
|---|---|
| [`contracts/tworouter-api`](../../contracts/tworouter-api/README.md) | Its methods, for other plugins and the hub |
| [`core`](core/README.md) | Providers, formats, sign-in, quotas. Knows neither the kernel nor a database |
| `server` | The plugin: accounts, usage, `/v1/..` |

Its screens are in the [hub](../../webapp/twodb-hub/README.md), under each workspace.

## For programs

Base address `https://<server>/api/x/tworouter/v1`, with an API key of the workspace.

```sh
curl https://twodb.example.com/api/x/tworouter/v1/chat/completions \
  -H "Authorization: Bearer $TWODB_KEY" -H "Content-Type: application/json" \
  -d '{"model": "kilo/some-model", "messages": [{"role": "user", "content": "Hi"}], "stream": true}'
```

| Address | What |
|---|---|
| `POST /v1/chat/completions` | Chats, with tools, images, thinking and `stream` |
| `GET /v1/models`, `/v1/models/<id>` | All models, with size and price |
| `POST /v1/audio/transcriptions` | Turns speech into text, if the provider can. Without `stream` |

`model` can be:

1. `<connection>/<model>`
2. The name of a connection, for its default model
3. The id of a model. A connection that works is preferred, then the oldest

The header `x-tworouter-connection` says which one was used, `x-tworouter-ignored` which options the provider does not know. If a stream breaks off, it ends with an error and without `[DONE]`.

## Good to know

- **All members of the workspace can use all connections.** Only somebody who signed in can add, change or delete them; API keys cannot.
- **Secrets** are in the encrypted store, and no method returns them. If the address of a connection changes, they have to be entered again.
- **Subscriptions:** the user signs in at the provider and pastes the address of the page that does not load. Access is renewed by itself, one renewal at a time. Do not use the same sign-in on two servers: a renewal on one can sign out the other.
- **What was asked and answered is never saved.** Single requests are kept for 90 days, sums per day for 400 days.
- Models are read again once a day, quotas every 30 minutes.
- Nothing is offline, and spaces do not matter.

## Settings of the server

| Setting | For |
|---|---|
| `TWODB_PRIVATE_HOSTS` | Model servers in the own network, e.g. Ollama. All others there are refused |
| `TWOROUTER_ANTIGRAVITY_SECRET` | Signing in to Antigravity |

## Not there yet

Other names for models, trying another connection after an error, budgets, image generation.
