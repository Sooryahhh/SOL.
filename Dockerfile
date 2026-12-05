FROM node:24-bookworm-slim
WORKDIR /app
COPY public/ public/
COPY catalog.json catalogue.mjs moviebox.mjs server.mjs social.mjs package.json ./
COPY start-cloud.sh ./
ENV HOST=0.0.0.0 NODE_ENV=production
USER node
CMD ["bash","start-cloud.sh"]
