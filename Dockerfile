# syntax=docker/dockerfile:1

# ---- Build: install, test and build the static site ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/client/package.json apps/client/
RUN npm ci --no-audit --no-fund
COPY . .
# Unit tests run as part of the image build: a broken engine never ships.
RUN npm run test -w @pinaction/core && npm run build

# ---- Serve: nginx with only the built files ----
FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/apps/client/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
