# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/cloud/package.json apps/cloud/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/hdm-protocol/package.json packages/hdm-protocol/package.json
COPY apps/cloud/prisma apps/cloud/prisma
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
WORKDIR /app/apps/cloud
RUN npx prisma generate
WORKDIR /app
RUN npm --workspace @marketpro/cloud run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3100
ENV HOSTNAME=0.0.0.0
RUN apk add --no-cache openssl
COPY --from=builder /app/apps/cloud/.next/standalone ./
COPY --from=builder /app/apps/cloud/.next/static ./apps/cloud/.next/static
COPY --from=builder /app/apps/cloud/public ./apps/cloud/public
COPY --from=builder /app/apps/cloud/prisma ./apps/cloud/prisma
COPY --from=builder /app/apps/cloud/package.json ./apps/cloud/package.json
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/data ./data
COPY apps/cloud/docker-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 3100
ENTRYPOINT ["/entrypoint.sh"]
