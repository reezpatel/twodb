import { Effect, Schema } from "effect";
import * as D from "./domain.js";
import { decode, safe } from "./errors.js";
import * as service from "./service.js";
import { MailPolicyStore } from "./config.js";

const EmptyInput = Schema.Struct({});

export const handlers = {
  "settings.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(EmptyInput, input);
        return yield* (yield* MailPolicyStore).get();
      }),
    ),
  "settings.update": (input: unknown) => safe(Effect.flatMap(MailPolicyStore, (store) => store.update(input))),
  "accounts.list": (input: unknown) => safe(Effect.zipRight(decode(EmptyInput, input), service.listAccounts())),
  "accounts.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.createAccount(yield* decode(D.CreateAccountInput, input));
      }),
    ),
  "accounts.sync": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.syncAccount((yield* decode(D.AccountIdInput, input)).accountId);
      }),
    ),
  "messages.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.listMessages(yield* decode(D.ListMessagesInput, input));
      }),
    ),
  "messages.send": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.sendMessage(yield* decode(D.SendMessageInput, input));
      }),
    ),
};
