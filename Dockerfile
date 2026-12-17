# syntax=docker/dockerfile:1

# ---- Build: install, test the engine, build the site and the server ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
RUN npm ci --no-audit --no-fund
COPY . .
# Engine unit tests run as part of the build: a broken engine never ships.
# (Server tests need PostgreSQL and run in CI.)
RUN npm run test -w @pinaction/core \
 && npm run build -w @pinaction/client \
 && npm run build -w @pinaction/server

# ---- Game server: one bundled file, no node_modules needed ----
FROM node:22-alpine AS server
ENV NODE_ENV=production
WORKDIR /srv
COPY --from=build /app/apps/server/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "--enable-source-maps", "dist/server.mjs"]

# ---- Web: nginx serves the game and forwards /api to the server ----
FROM nginx:1.27-alpine AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/apps/client/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
