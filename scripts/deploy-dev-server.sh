#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
remote_app="/home/opsuser/pil"

rsync -az --delete \
  --exclude node_modules \
  --exclude dist \
  --exclude .env \
  --exclude .pil-adapter.json \
  --exclude .pil-adapter \
  "$repo_root/pil/" \
  "dev-server:$remote_app/"

ssh dev-server "
  set -euo pipefail
  cd '$remote_app'
  docker compose up -d postgres
  npm ci
  npm run db:migrate
  npm run typecheck
  npm test
  npm run build
  systemctl --user restart pil
  for attempt in {1..15}; do
    curl -fsS http://127.0.0.1:3000/health >/dev/null && exit 0
    sleep 1
  done
  journalctl --user -u pil -n 100 --no-pager
  exit 1
"
