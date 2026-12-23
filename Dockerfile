# Smart Garage — production container (SQLite + uploads on /data)
FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

FROM base AS deps
COPY frontend/package.json frontend/package-lock.json* ./
# postinstall runs prisma generate; schema is copied in the builder stage
RUN npm ci --ignore-scripts

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY frontend/ ./
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATABASE_URL="file:/data/smart-garage.db"
RUN npx prisma generate
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV DATABASE_URL="file:/data/smart-garage.db"
ENV UPLOAD_DIR="/data/uploads"

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 --ingroup nodejs nextjs

# Prisma CLI for `migrate deploy` at container start (not included in Next standalone)
RUN npm install -g prisma@6.19.3 && npm cache clean --force

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Standalone trace can include prisma.config.ts; Prisma CLI then requires prisma/config (not in image).
RUN rm -f ./prisma.config.ts
COPY --from=builder /app/prisma ./prisma
# prisma.config.ts imports "prisma/config" (dev-only seed config). Production uses --schema in entrypoint.
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
# Database copy before migrations (see entrypoint.sh)
COPY --from=builder /app/lib/backup/*.mjs ./lib/backup/
COPY docker/entrypoint.sh /entrypoint.sh
COPY docker/ensure-catalog.mjs ./docker/ensure-catalog.mjs
RUN chmod +x /entrypoint.sh && mkdir -p /data/uploads && chown -R nextjs:nodejs /data

USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=900s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/api/health || exit 1
VOLUME ["/data"]
ENTRYPOINT ["/entrypoint.sh"]
