# The TwoDB server with its website, as one program.

FROM node:24-bookworm-slim AS hub
WORKDIR /app
RUN npm install -g pnpm@12.9.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY blocks/package.json blocks/
COPY blocks/docs/package.json blocks/docs/
COPY apps/decode/package.json apps/decode/
COPY apps/engage-mac/package.json apps/engage-mac/
COPY webapp/agent-chat/package.json webapp/agent-chat/
COPY webapp/app-kit/package.json webapp/app-kit/
COPY webapp/cord/package.json webapp/cord/
COPY webapp/cord-ui/package.json webapp/cord-ui/
COPY webapp/decode/package.json webapp/decode/
COPY webapp/decode-ui/package.json webapp/decode-ui/
COPY webapp/engage/package.json webapp/engage/
COPY webapp/engage-ui/package.json webapp/engage-ui/
COPY webapp/fincal-ui/package.json webapp/fincal-ui/
COPY webapp/folio/package.json webapp/folio/
COPY webapp/folio-ui/package.json webapp/folio-ui/
COPY webapp/kinetic/package.json webapp/kinetic/
COPY webapp/kinetic-ui/package.json webapp/kinetic-ui/
COPY webapp/layers/package.json webapp/layers/
COPY webapp/layers-ui/package.json webapp/layers-ui/
COPY webapp/membrain/package.json webapp/membrain/
COPY webapp/membrain-ui/package.json webapp/membrain-ui/
COPY webapp/publish/package.json webapp/publish/
COPY webapp/publish-ui/package.json webapp/publish-ui/
COPY webapp/keeper/package.json webapp/keeper/
COPY webapp/keeper-ui/package.json webapp/keeper-ui/
COPY webapp/keeper-extension/package.json webapp/keeper-extension/
COPY webapp/tacktick/package.json webapp/tacktick/
COPY webapp/tacktick-ui/package.json webapp/tacktick-ui/
COPY webapp/unpack/package.json webapp/unpack/
COPY webapp/unpack-ui/package.json webapp/unpack-ui/
COPY webapp/twodb-hub/package.json webapp/twodb-hub/
COPY webapp/tworouter-ui/package.json webapp/tworouter-ui/
COPY webapp/twodb-session/package.json webapp/twodb-session/
COPY webapp/twodrive/package.json webapp/twodrive/
COPY webapp/twodrive-ui/package.json webapp/twodrive-ui/
RUN pnpm install --frozen-lockfile
COPY blocks blocks
COPY webapp webapp
RUN pnpm build

FROM rust:1-bookworm AS server
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY contracts contracts
COPY plugins plugins
COPY --from=hub /app/webapp/twodb-hub/dist webapp/twodb-hub/dist
COPY --from=hub /app/webapp/cord/dist webapp/cord/dist
COPY --from=hub /app/webapp/decode/dist webapp/decode/dist
COPY --from=hub /app/webapp/engage/dist webapp/engage/dist
COPY --from=hub /app/webapp/folio/dist webapp/folio/dist
COPY --from=hub /app/webapp/kinetic/dist webapp/kinetic/dist
COPY --from=hub /app/webapp/layers/dist webapp/layers/dist
COPY --from=hub /app/webapp/membrain/dist webapp/membrain/dist
COPY --from=hub /app/webapp/publish/dist webapp/publish/dist
COPY --from=hub /app/webapp/keeper/dist webapp/keeper/dist
COPY --from=hub /app/webapp/tacktick/dist webapp/tacktick/dist
COPY --from=hub /app/webapp/unpack/dist webapp/unpack/dist
COPY --from=hub /app/webapp/twodrive/dist webapp/twodrive/dist
RUN cargo build --release --locked -p twodb-server

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
  && useradd --uid 10001 --no-create-home twodb && install -d -o twodb -g twodb -m 700 /data
COPY --from=server /app/target/release/twodb /usr/local/bin/twodb
USER twodb
ENV TWODB_DATA_DIR=/data TWODB_LISTEN=0.0.0.0:4000
VOLUME /data
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["twodb", "health"]
CMD ["twodb"]
