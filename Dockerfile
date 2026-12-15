# --- Build the web app -------------------------------------------------------
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

# --- Runtime: the API server, which also serves the built web app ------------
FROM node:24-slim
ENV NODE_ENV=production \
    PORT=8787 \
    DATA_DIR=/data \
    WEB_DIR=/app/web/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server && npm cache clean --force \
 && mkdir -p /data && chown node:node /data
COPY server/src server/src
COPY --from=build /app/web/dist web/dist
WORKDIR /app/server
USER node
VOLUME /data
EXPOSE 8787
# Node runs the TypeScript sources directly (type stripping); no compile step.
CMD ["node", "src/index.ts"]
