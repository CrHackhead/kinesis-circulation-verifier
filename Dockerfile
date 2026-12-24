# Build the multi-page UI and a single-file Supply Signals server bundle, then
# run it on Node 24 (node:sqlite is built in). State lives in the /data volume.
FROM node:24-alpine AS build
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund && npm run build:demo && npm run build:server

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4173
ENV SIGNAL_DATA_DIR=/data
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/registry ./registry
COPY --from=build /app/package.json ./package.json
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
EXPOSE 4173
USER node
CMD ["node", "dist-server/signal-server.mjs"]
