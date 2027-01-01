# Das Ergebnis ist auf jeder Architektur gleich, daher ohne Emulation bauen.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN node lists.mjs && npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node LICENSE lists.json ./
COPY --chown=node --from=build /app/data data
COPY --chown=node shared shared
COPY --chown=node server server
COPY --chown=node --from=build /app/dist dist
USER node
EXPOSE 3000
CMD ["node", "server/index.ts"]
