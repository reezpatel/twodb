# tworouter

One API for many AI providers. A workspace adds its accounts, with an API key or a subscription, and programs reach all of them through the API of OpenAI. It keeps track of what was used and what is left.

| Folder | What |
|---|---|
| [`contracts/tworouter-api`](../../contracts/tworouter-api/README.md) | Its methods, for other plugins and the hub |
| [`core`](core/README.md) | Providers, formats, sign-in, quotas. Knows neither the kernel nor a database |
| `server` | The plugin: accounts, usage, `/v1/..` |

Its screens are in [`webapp/tworouter-ui`](../../webapp/tworouter-ui/README.md), and open inside the [hub](../../webapp/twodb-hub/README.md).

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
| `GET /v1/models`, `/v1/models/<id>` | All models, with size, price, and whether they see images. An empty `input_modalities` means that it is not known |
| `GET /v1/quotas?model=<id>` | What is left on the account that this model would use: `{"connection", "quotas": [{"name", "unit", "used", "limit", "left", "resets"}], "checked", "problem"}`, times in milliseconds. The provider is asked if the numbers are older than 5 minutes. If it does not say, the old ones stay and `problem` says why. An empty list without a `problem`: it has no quota |
| `POST /v1/audio/transcriptions` | Turns speech into text, if the provider can. Without `stream` |

`model` can be:

1. `<connection>/<model>`
2. The name of a connection, for its default model
3. The id of a model. A connection that works is preferred, then the oldest

The header `x-tworouter-connection` says which one was used, `x-tworouter-ignored` which options the provider does not know. If a stream breaks off, it ends with an error and without `[DONE]`.

## Long conversations

Send every message of the assistant back **with all its fields**, also those you do not know. Then nothing of the thinking is lost, even if TwoRouter was started again meanwhile. These can be in a message or a `delta`:

| Field | From | What |
|---|---|---|
| `reasoning_content` | all | The thinking as text, to show it |
| `thinking_blocks` | Claude | Its blocks with their signatures, also `redacted_thinking`. Each has an `index`, and comes whole |
| `response_items` | Codex | The encrypted thinking |
| `extra_content` in a call or message | Gemini | `{"google": {"thought_signature": ".."}}` |
| `tworouter` | all of these | `from`: which model understands it. `order`: where it stood among text and calls, if that was not the usual order |

In a stream, lists are joined and other values replaced. What came from another model is left out, so the model can be changed at any time. If a provider refuses old thinking, the request is sent again without it, and `x-tworouter-ignored` has `thinking`.

- **Cache:** Claude keeps the tools, the system prompt and the conversation, without any marks from you. Your own `cache_control` counts first, on a tool, a message or a part of it. For OpenAI, send the same `prompt_cache_key` for a whole conversation. `prompt_tokens_details.cached_tokens` says how much was found.
- **Images in results** of tools: a list with `image_url` as `content`. Claude sees them in the result, others in a message after all results.
- While a model thinks without a word, a stream sends comments (`: ..`), so that nobody gives up.

## Errors

`{"error": {"message", "type", "code", "provider_status", "resets_in_seconds"}}`, the last one only if it is known. It is also in the header `retry-after`.

| `code` | Status | What helps |
|---|---|---|
| `context_length_exceeded` | 400 | A shorter conversation |
| `invalid_request`, `unsupported_parameter` | 400 | Another request |
| `model_not_found` | 404 | Another model |
| `rate_limit_exceeded` | 429 | Waiting |
| `insufficient_quota` | 429 | Nothing is left on the account |
| `provider_sign_in_required` | 502 | A new key or sign-in for the connection |
| `provider_error`, `provider_timeout` | 502, 504 | Another try |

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
