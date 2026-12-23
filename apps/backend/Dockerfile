FROM node:22-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/common/package.json ./packages/common/
COPY packages/account/package.json ./packages/account/
COPY packages/entries/package.json ./packages/entries/
COPY packages/habit-memory/package.json ./packages/habit-memory/
COPY packages/chat/package.json ./packages/chat/
COPY packages/cron/package.json ./packages/cron/
COPY apps/backend/package.json ./apps/backend/
COPY apps/frontend/package.json ./apps/frontend/

RUN npm ci --ignore-scripts

FROM deps AS builder
COPY packages ./packages
COPY apps/backend ./apps/backend

RUN npm run build

FROM node:22-alpine AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/common/package.json ./packages/common/
COPY packages/account/package.json ./packages/account/
COPY packages/entries/package.json ./packages/entries/
COPY packages/habit-memory/package.json ./packages/habit-memory/
COPY packages/chat/package.json ./packages/chat/
COPY packages/cron/package.json ./packages/cron/
COPY apps/backend/package.json ./apps/backend/
COPY apps/frontend/package.json ./apps/frontend/

RUN npm ci --omit=dev --ignore-scripts

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV BACKEND_PORT=8000

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/packages/common/package.json ./packages/common/
COPY --from=builder /app/packages/common/dist ./packages/common/dist
COPY --from=builder /app/packages/account/package.json ./packages/account/
COPY --from=builder /app/packages/account/dist ./packages/account/dist
COPY --from=builder /app/packages/entries/package.json ./packages/entries/
COPY --from=builder /app/packages/entries/dist ./packages/entries/dist
COPY --from=builder /app/packages/habit-memory/package.json ./packages/habit-memory/
COPY --from=builder /app/packages/habit-memory/dist ./packages/habit-memory/dist
COPY --from=builder /app/packages/chat/package.json ./packages/chat/
COPY --from=builder /app/packages/chat/dist ./packages/chat/dist
COPY --from=builder /app/packages/cron/package.json ./packages/cron/
COPY --from=builder /app/packages/cron/dist ./packages/cron/dist
COPY --from=builder /app/apps/backend/package.json ./apps/backend/
COPY --from=builder /app/apps/backend/dist ./apps/backend/dist
COPY config ./config
COPY drizzle ./drizzle

EXPOSE 8000

CMD ["node", "apps/backend/dist/main.js"]
