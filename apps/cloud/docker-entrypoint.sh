#!/bin/sh
set -eu
if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is required in production. MarketPro Cloud cannot start without PostgreSQL." >&2
  exit 1
fi
cd /app/apps/cloud
# Runner image has no node_modules/.bin, so invoke the Prisma CLI by path.
node /app/node_modules/prisma/build/index.js migrate deploy
cd /app
if [ -f apps/cloud/server.js ]; then
  exec node apps/cloud/server.js
fi
exec node server.js
