FROM rust:1-bookworm AS moviebox-build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /moviebox
ARG MOVIEBOX_REV=c2ed2da35259eeba19ec8da0c58a1c4e765c45bd
RUN git init && git remote add origin https://github.com/MasadMoral/moviebox-web.git && git fetch --depth 1 origin "$MOVIEBOX_REV" && git checkout --detach FETCH_HEAD && cargo build --locked --release

FROM node:22-bookworm AS cinepro-build
WORKDIR /cinepro
ARG CINEPRO_REV=98ba005f75d2675877774f5a676b3bc1c4150c27
RUN git init && git remote add origin https://github.com/cinepro-org/core.git && git fetch --depth 1 origin "$CINEPRO_REV" && git checkout --detach FETCH_HEAD
RUN npm ci \
 && sed -i '/^    await server.start();$/a\    process.once("SIGTERM", () => void server.stop());\n    process.once("SIGINT", () => void server.stop());' src/server.ts \
 && npm run build \
 && rm -rf dist/providers && mkdir dist/providers \
 && npm prune --omit=dev \
 && git rev-parse HEAD >REVISION \
 && printf 'Required Notice: Copyright CinePro Foundation (https://github.com/cinepro-org)\n' >NOTICE

FROM node:22-bookworm AS hls-build
WORKDIR /asset
RUN npm pack hls.js@1.7.4 --ignore-scripts --silent \
 && node -e 'const h=require("node:crypto").createHash("sha512");h.update(require("node:fs").readFileSync("hls.js-1.7.4.tgz"));if(h.digest("base64")!=="3GlxGdPvT2YHvQYOt+yOzT/DEior/qJVNIylHA77kgeoBTdQQqi70GwefNEUmHQeNGyjC8U62+bruqW/Tpm+tg==")process.exit(1)' \
 && tar -xzf hls.js-1.7.4.tgz package/dist/hls.min.js package/LICENSE

FROM node:24-bookworm-slim AS sol-base
WORKDIR /app
COPY public/ public/
COPY catalog.json catalogue.mjs regional.mjs moviebox.mjs omss.mjs server.mjs social.mjs watch-validation.mjs package.json ./
COPY start-cloud.sh ./
ENV HOST=0.0.0.0 NODE_ENV=production
USER node
CMD ["bash","start-cloud.sh"]

FROM sol-base AS bundled
COPY --from=moviebox-build /moviebox/target/release/moviebox-web /usr/local/bin/moviebox-web
ENV SOL_EMBEDDED_PROVIDER=1 MBW_ADDR=127.0.0.1:8787 MBW_CONFIG_CACHE=/tmp/sol-moviebox/provider.json

FROM bundled AS unified
USER root
ADD https://github.com/krallin/tini/releases/download/v0.19.0/tini-static-amd64 /usr/bin/tini
RUN echo 'c5b0666b4cb676901f90dfcb37106783c5fe2077b04590973b885950611b30ee  /usr/bin/tini' | sha256sum -c - && chmod 0555 /usr/bin/tini
COPY start-cloud.sh healthcheck.mjs server.mjs moviebox.mjs ./
RUN chmod 0444 start-cloud.sh healthcheck.mjs server.mjs moviebox.mjs
USER node
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["bash","start-cloud.sh"]
HEALTHCHECK --interval=20s --timeout=4s --start-period=40s --retries=3 CMD ["node","healthcheck.mjs"]

FROM unified AS production
ENV SOL_EMBEDDED_PROVIDER=0
COPY --from=cinepro-build /usr/local/bin/node /opt/cinepro/node
COPY --from=cinepro-build /cinepro/dist /opt/cinepro/dist
COPY --from=cinepro-build /cinepro/node_modules /opt/cinepro/node_modules
COPY --from=cinepro-build /cinepro/package.json /cinepro/LICENSE /cinepro/NOTICE /cinepro/REVISION /opt/cinepro/
COPY --from=hls-build /asset/package/dist/hls.min.js /app/public/hls.min.js
COPY --from=hls-build /asset/package/LICENSE /app/public/hls-license.txt
