# NearStake profile API service. Separate from the app image: this one holds
# state (published profiles, media, analytics) on a mounted volume.
FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

COPY src ./src

ENV DATA_DIR=/data
RUN mkdir -p /data && chown -R node:node /data

USER node
EXPOSE 8080
CMD ["node", "src/index.mjs"]
