# Build from the repository root: docker build -f templates/web/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
COPY packages/theme packages/theme
COPY packages/i18n packages/i18n
COPY templates/web/package.json templates/web/package-lock.json templates/web/
WORKDIR /repo/templates/web
RUN npm ci --install-links
COPY templates/web ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /repo/templates/web/.next/standalone ./
COPY --from=build /repo/templates/web/.next/static ./templates/web/.next/static
COPY --from=build /repo/templates/web/public ./templates/web/public
USER node
EXPOSE 3000
CMD ["node", "templates/web/server.js"]
