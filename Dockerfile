FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
# Native SQLite (dev/test only) is not needed to compile TypeScript
RUN npm ci --ignore-scripts
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
# Production uses Postgres; skip dev deps and native build scripts
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
EXPOSE 3000
CMD ["node", "dist/server.js"]
