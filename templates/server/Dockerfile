# Build from the repository root: docker build -f templates/server/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
COPY packages/i18n packages/i18n
COPY templates/server/package.json templates/server/package-lock.json templates/server/
WORKDIR /repo/templates/server
RUN npm ci --install-links
COPY templates/server/tsconfig.json ./
COPY templates/server/src ./src
RUN npm run build && npm prune --omit=dev --install-links

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/templates/server/node_modules ./node_modules
COPY --from=build /repo/templates/server/dist ./dist
COPY templates/server/package.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
