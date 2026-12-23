# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS web
RUN corepack enable && corepack prepare pnpm@11.11.0 --activate
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY blocks ./blocks
COPY editor ./editor
COPY apps/twodb-hub/web ./apps/twodb-hub/web
RUN pnpm install --frozen-lockfile --filter @twodb/hub-web... \
 && pnpm --filter @twodb/hub-web build

FROM rust:1.99-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends clang cmake libclang-dev pkg-config && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY apps/twodb-hub/Cargo.toml apps/twodb-hub/Cargo.lock apps/twodb-hub/build.rs ./apps/twodb-hub/
COPY apps/twodb-hub/migrations ./apps/twodb-hub/migrations
COPY apps/twodb-hub/src ./apps/twodb-hub/src
COPY --from=web /repo/apps/twodb-hub/web/dist ./apps/twodb-hub/web/dist
RUN cargo build --release --locked --manifest-path apps/twodb-hub/Cargo.toml

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 10001 hub && useradd --system --uid 10001 --gid hub --home /var/lib/twodb-hub hub \
 && mkdir -p /var/lib/twodb-hub && chown hub:hub /var/lib/twodb-hub
COPY --from=build /repo/apps/twodb-hub/target/release/twodb-hub /usr/local/bin/twodb-hub
ENV HUB_BIND=0.0.0.0:6531 HUB_DATA_DIR=/var/lib/twodb-hub
VOLUME ["/var/lib/twodb-hub"]
EXPOSE 6531
USER hub
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["curl", "--fail", "--silent", "http://127.0.0.1:6531/api/health/ready"]
ENTRYPOINT ["/usr/local/bin/twodb-hub"]
