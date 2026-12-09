# TwoDB control plane: console, Effect plugin runtime, and gateway compatibility.
# Build from the repository root; no legacy app images or Docker socket required.
FROM node:22-slim AS build

ARG TWODB_VERSION=0.0.0
RUN test "$TWODB_VERSION" != "0.0.0" || (echo "TWODB_VERSION build arg is required" >&2; exit 1)

RUN corepack enable && corepack prepare pnpm@11.11.0 --activate
WORKDIR /repo

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY assets ./assets
COPY core ./core
COPY blocks ./blocks
COPY editor ./editor
COPY apps ./apps
COPY plugins ./plugins
COPY tools ./tools

RUN pnpm install --frozen-lockfile --prod=false
RUN pnpm --filter '@twodb/plugin-sdk...' build \
  && while read -r plugin; do pnpm --filter "@twodb/plugin-$plugin" build; done < tools/release-plugins.txt \
  && pnpm --filter @twodb/twodb-console-webapp build

RUN pnpm deploy --legacy --filter @twodb/twodb-console --prod=true /out
RUN mkdir -p /out/apps/twodb-console \
  && find /out -mindepth 1 -maxdepth 1 ! -name node_modules ! -name apps -exec mv -t /out/apps/twodb-console -- {} +
RUN npm install --prefix /tmp/tsx --omit=dev --no-audit --no-fund tsx@4.20.0 \
  && cp -a /tmp/tsx/node_modules/. /out/node_modules/ \
  && mkdir -p /out/apps/twodb-console/webapp \
  && cp -a apps/twodb-console/webapp/dist /out/apps/twodb-console/webapp/ \
  && mkdir -p /out/plugins \
  && while read -r plugin; do \
    mkdir -p "/out/plugins/$plugin"; \
    cp -a "plugins/$plugin/dist" "plugins/$plugin/plugin.json" "plugins/$plugin/README.md" "/out/plugins/$plugin/"; \
    node -e 'const fs=require("fs");const file=process.argv[1];const manifest=JSON.parse(fs.readFileSync(file));manifest.version=process.argv[2];fs.writeFileSync(file,JSON.stringify(manifest,null,2)+"\n")' "/out/plugins/$plugin/plugin.json" "$TWODB_VERSION"; \
    if [ -d "plugins/$plugin/assets" ]; then cp -a "plugins/$plugin/assets" "/out/plugins/$plugin/"; fi; \
  done < tools/release-plugins.txt \
  && mkdir -p /out/tools \
  && cp -a tools/plugin-release-list.mjs tools/plugin-release-list.d.mts tools/release-plugins.txt /out/tools/

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out ./
EXPOSE 6422
CMD ["sh", "-c", "exec node_modules/.bin/tsx apps/twodb-console/src/index.ts"]

