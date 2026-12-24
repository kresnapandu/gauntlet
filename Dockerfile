FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY scripts ./scripts
ENV PORT=8080 GAUNTLET_DB=/data/gauntlet.db TRUST_PROXY=1
# Fly volumes are mounted root-owned, so the process runs as root inside the isolated VM.
RUN mkdir -p /data
EXPOSE 8080
CMD ["node", "src/server.js"]
