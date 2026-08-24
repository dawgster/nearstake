# NearStake profile API service. Separate from the app image: this one holds
# state (published profiles, media, analytics) on a mounted volume.
FROM node:22-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends gosu && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

COPY src ./src
COPY docker-entrypoint.sh ./

ENV DATA_DIR=/data
RUN chmod +x docker-entrypoint.sh

EXPOSE 8080
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "src/index.mjs"]
