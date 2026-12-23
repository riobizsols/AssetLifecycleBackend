# Production image for Express API (multi-tenant backend)
FROM node:20-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY . .

# RUN chown -R node:node /app

ENV NODE_ENV=production
ENV TESSERACT_BIN=tesseract
EXPOSE 5001

USER node
CMD ["node", "server.js"]
