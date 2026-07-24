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

scp \
  "$repo_root/ops/systemd/pil.service" \
  "$repo_root/ops/systemd/pil-pipeline.service" \
  "$repo_root/ops/systemd/pil-pipeline.timer" \
  dev-server:/tmp/

ssh dev-server "
  set -euo pipefail
  install -m 644 /tmp/pil.service /home/opsuser/.config/systemd/user/pil.service
  install -m 644 /tmp/pil-pipeline.service /home/opsuser/.config/systemd/user/pil-pipeline.service
  install -m 644 /tmp/pil-pipeline.timer /home/opsuser/.config/systemd/user/pil-pipeline.timer
  rm -f /tmp/pil.service /tmp/pil-pipeline.service /tmp/pil-pipeline.timer
  cd '$remote_app'
  docker compose up -d postgres
  npm ci
  npm run db:migrate
  npm run typecheck
  npm test
  npm run build
  systemctl --user daemon-reload
  systemctl --user restart pil
  for attempt in {1..15}; do
    curl -fsS http://127.0.0.1:3000/health >/dev/null && break
    sleep 1
  done
  curl -fsS http://127.0.0.1:3000/health >/dev/null || {
    journalctl --user -u pil -n 100 --no-pager
    exit 1
  }
  systemctl --user enable --now pil-pipeline.timer
  systemctl --user start pil-pipeline.service
"
