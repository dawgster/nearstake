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

# Serve stage — static files only. No Node runtime in production.
FROM nginx:1.27-alpine

COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

# Railway injects PORT; the nginx:alpine entrypoint runs envsubst over
# /etc/nginx/templates before starting. Default keeps `docker run` working locally.
ENV PORT=8080
EXPOSE 8080
