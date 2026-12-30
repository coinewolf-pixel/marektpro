# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/cloud/package.json apps/cloud/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/mobile/package.json apps/mobile/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/hdm-protocol/package.json packages/hdm-protocol/package.json
COPY packages/camera/package.json packages/camera/package.json
COPY apps/cloud/prisma apps/cloud/prisma
# Только то, что нужно сайту: программа для Windows и приложение тянут за собой Electron и сборщики, это полгигабайта лишнего на сервере.
# Слой один и дальше не копируется: вторая копия node_modules занимала бы на диске столько же.
RUN npm ci --no-audit --no-fund --include-workspace-root --workspace @marketpro/cloud --workspace @marketpro/shared --workspace @marketpro/hdm-protocol --workspace @marketpro/camera \
 && npm cache clean --force
COPY . .
WORKDIR /app/apps/cloud
RUN npx prisma generate
WORKDIR /app
RUN npm --workspace @marketpro/cloud run build
# Stage Prisma CLI + engines + @prisma/config runtime deps for the slim runner.
# Next.js standalone tracing does not include the migrate CLI.
RUN node apps/cloud/scripts/stage-prisma-cli.mjs /prisma-cli /app

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3100
ENV HOSTNAME=0.0.0.0
RUN apk add --no-cache openssl libc6-compat
COPY --from=builder /app/apps/cloud/.next/standalone ./
COPY --from=builder /app/apps/cloud/.next/static ./apps/cloud/.next/static
COPY --from=builder /app/apps/cloud/public ./apps/cloud/public
COPY --from=builder /app/apps/cloud/prisma ./apps/cloud/prisma
COPY --from=builder /app/apps/cloud/package.json ./apps/cloud/package.json
# Overlay Prisma CLI, engines, generated client, and CLI runtime deps.
# prisma is a cloud devDependency and is absent from Next standalone traces.
COPY --from=builder /prisma-cli/node_modules ./node_modules
COPY --from=builder /app/data ./data
COPY apps/cloud/docker-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 3100
ENTRYPOINT ["/entrypoint.sh"]
