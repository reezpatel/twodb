# The worker beside a TwoDB server, for the website of Decode. No program can be started in it: agents only read, search and
# change files in /projects. Build it from the root of the repository: docker build -f crates/twodb-worker/docker/Dockerfile .
# The server reaches it as `worker`. With another name, bring a settings.json of your own.

FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY contracts contracts
COPY plugins plugins
# As in a release, without the v.
ARG TWODB_VERSION=dev
ENV TWODB_VERSION=$TWODB_VERSION
RUN cargo build --release --locked -p twodb-worker -p twodb-holder -p decode-acp

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
  && useradd --uid 10002 --create-home worker && install -d -o worker -g worker -m 700 /data /projects
COPY --from=build /app/target/release/twodb-worker /app/target/release/twodb-holder /app/target/release/decode-acp /usr/local/bin/
COPY crates/twodb-worker/docker/settings.json /etc/twodb-worker.json
USER worker
VOLUME /data /projects
EXPOSE 4821
ENTRYPOINT ["twodb-worker", "--data", "/data", "--config", "/etc/twodb-worker.json", "--no-commands"]
CMD ["serve"]
