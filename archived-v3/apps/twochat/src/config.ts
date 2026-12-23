import { z } from "zod";
import { loadConfig, commonConfigFields } from "@twodb/core-data/config";

export const configSchema = z.object({
  ...commonConfigFields,
  DATABASE_URL: z.string().url().default("postgres://twodb:twodb@localhost:5432/twochat"),
  TWODB_DATA_KEY: z.string().optional(),
  HTTP_URL: z.string().url().default("http://localhost:6405"),
  TWOCHAT_MAX_ATTACHMENT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(25 * 1024 * 1024),
  TWOCHAT_LIVEKIT_URL: z
    .string()
    .url()
    .regex(/^wss?:\/\//)
    .optional(),
  TWOCHAT_LIVEKIT_API_KEY: z.string().min(1).optional(),
  TWOCHAT_LIVEKIT_API_SECRET: z.string().min(1).optional(),
});

export type TwoChatConfig = z.infer<typeof configSchema>;

export function loadTwoChatConfig(source: Record<string, string | undefined> = process.env): TwoChatConfig {
  return loadConfig(configSchema, {
    ...source,
    PORT: source.TWOCHAT_PORT ?? source.PORT,
    DATABASE_URL: source.TWOCHAT_DATABASE_URL ?? source.DATABASE_URL,
    HTTP_URL: source.TWOCHAT_HTTP_URL ?? source.HTTP_URL,
    TWOCHAT_LIVEKIT_URL: source.TWOCHAT_LIVEKIT_URL ?? source.LIVEKIT_URL,
    TWOCHAT_LIVEKIT_API_KEY: source.TWOCHAT_LIVEKIT_API_KEY ?? source.LIVEKIT_API_KEY,
    TWOCHAT_LIVEKIT_API_SECRET: source.TWOCHAT_LIVEKIT_API_SECRET ?? source.LIVEKIT_API_SECRET,
  });
}
