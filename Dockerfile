FROM rust:1-bookworm AS moviebox-build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /moviebox
ARG MOVIEBOX_REV=c2ed2da35259eeba19ec8da0c58a1c4e765c45bd
RUN git init && git remote add origin https://github.com/MasadMoral/moviebox-web.git && git fetch --depth 1 origin "$MOVIEBOX_REV" && git checkout --detach FETCH_HEAD && cargo build --locked --release

FROM node:24-bookworm-slim AS sol-base
WORKDIR /app
COPY public/ public/
COPY catalog.json catalogue.mjs regional.mjs moviebox.mjs omss.mjs server.mjs social.mjs package.json ./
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
