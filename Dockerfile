# Node 26 — pure standard-library server, so there is nothing to npm install.
FROM node:26-alpine

WORKDIR /app

# App code
COPY package.json ./
COPY server.js ./
COPY public ./public

# Runtime data dir (mounted as a volume in production so redeploys keep the data)
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "server.js"]
