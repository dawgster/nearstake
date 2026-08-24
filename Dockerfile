# Build stage — Vite inlines VITE_* at build time, so these must be present here,
# not at runtime. Railway passes them through as build args (see railway.toml).
FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_PROFILE_API_BASE_URL=""
ARG VITE_VALIDATOR_HISTORY_API_BASE_URL=""
ENV VITE_PROFILE_API_BASE_URL=$VITE_PROFILE_API_BASE_URL
ENV VITE_VALIDATOR_HISTORY_API_BASE_URL=$VITE_VALIDATOR_HISTORY_API_BASE_URL

RUN npm run build

# Serve stage — a tiny dependency-free Node server rather than static nginx.
# The one thing nginx cannot do here is inject per-validator Open Graph tags
# when crawlers unfurl a shared /validator/:id link; this server swaps the
# title/description/url for the account in the path. Everything else matches
# the previous nginx behavior: immutable hashed assets that genuinely 404, an
# SPA fallback for client-side routes, and identical security headers.
FROM node:22-alpine

WORKDIR /app
COPY --from=build /app/dist ./dist
COPY deploy/server.mjs deploy/og-image.mjs ./deploy/

USER node

# Railway injects PORT. Default keeps `docker run` working locally.
ENV PORT=8080
EXPOSE 8080
CMD ["node", "deploy/server.mjs"]
