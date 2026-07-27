#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${AI_GATEWAY_API_KEY:-}" ]]; then
  echo "AI_GATEWAY_API_KEY is required" >&2
  exit 1
fi
if [[ -z "${PIL_USER_ID:-}" ]]; then
  echo "PIL_USER_ID is required" >&2
  exit 1
fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
remote_app="/home/opsuser/pil"
remote_config="/home/opsuser/.config/pil"
local_port=37100
adapter_token="${PIL_ADAPTER_TOKEN:-$(openssl rand -hex 32)}"
gateway_base_url="${AI_GATEWAY_BASE_URL:-https://ai-gateway-test.mcdchina.net/v1}"
temporary_directory="$(mktemp -d)"
trap 'rm -rf "$temporary_directory"' EXIT
umask 077

printf '%s\n' \
  "NODE_ENV=production" \
  "PORT=3000" \
  "HOST=127.0.0.1" \
  "DATABASE_URL=postgres://pil:pil@127.0.0.1:5433/pil" \
  "LOG_LEVEL=info" \
  "AI_GATEWAY_BASE_URL=$gateway_base_url" \
  "AI_GATEWAY_API_KEY=$AI_GATEWAY_API_KEY" \
  "EMBEDDING_MODEL=text-embedding-v4" \
  "EMBEDDING_DIMENSIONS=1024" \
  "JUDGE_MODEL=gpt-5.4-mini" \
  "AGENT_ADAPTER_TOKEN=$adapter_token" \
  "PIL_PIPELINE_BASE_URL=http://127.0.0.1:3000" \
  "PIL_PIPELINE_USER_IDS=$PIL_USER_ID" \
  "PIL_CONTROL_USER_ID=$PIL_USER_ID" \
  "PIL_PIPELINE_MAX_ITEMS_PER_RUN=20" \
  "PIL_PIPELINE_MAX_EVALUATIONS_24H=50" \
  "PIL_PIPELINE_BRIEF_LOCAL_TIME=08:00" \
  "PIL_PIPELINE_ACTIVITY_LOCAL_TIME=02:00" \
  >"$temporary_directory/pil.env"

jq -n \
  --arg baseUrl "http://127.0.0.1:$local_port" \
  --arg userId "$PIL_USER_ID" \
  --arg token "$adapter_token" \
  '{
    baseUrl: $baseUrl,
    userId: $userId,
    token: $token,
    autoInject: false,
    observeActivity: false,
    stateDirectory: ".pil-adapter",
    resolveTimeoutMs: 1500,
    eventTimeoutMs: 500,
    tokenBudget: 1200,
    maxItems: 3
  }' >"$temporary_directory/adapter.json"

rsync -az --delete \
  --exclude node_modules \
  --exclude dist \
  --exclude .env \
  --exclude .pil-adapter.json \
  --exclude .pil-adapter \
  "$repo_root/pil/" \
  "dev-server:$remote_app/"

scp \
  "$temporary_directory/pil.env" \
  "$repo_root/ops/systemd/pil.service" \
  "$repo_root/ops/systemd/pil-pipeline.service" \
  "$repo_root/ops/systemd/pil-pipeline.timer" \
  dev-server:/tmp/

ssh dev-server "
  set -euo pipefail
  mkdir -p '$remote_config' /home/opsuser/.config/systemd/user
  if [[ -f '$remote_config/pil.env' ]]; then
    if ! grep -q '^SMTP_HOST=' /tmp/pil.env; then
      grep '^SMTP_' '$remote_config/pil.env' >> /tmp/pil.env || true
    fi
    if ! grep -q '^AGENTMAIL_API_KEY=' /tmp/pil.env; then
      grep '^AGENTMAIL_' '$remote_config/pil.env' >> /tmp/pil.env || true
    fi
    if ! grep -q '^PIL_FEEDBACK_' /tmp/pil.env; then
      grep '^PIL_FEEDBACK_' '$remote_config/pil.env' >> /tmp/pil.env || true
    fi
    if ! grep -q '^HTTPS_PROXY=' /tmp/pil.env; then
      grep '^HTTPS_PROXY=' '$remote_config/pil.env' >> /tmp/pil.env || true
    fi
  fi
  install -m 600 /tmp/pil.env '$remote_config/pil.env'
  install -m 644 /tmp/pil.service /home/opsuser/.config/systemd/user/pil.service
  install -m 644 /tmp/pil-pipeline.service /home/opsuser/.config/systemd/user/pil-pipeline.service
  install -m 644 /tmp/pil-pipeline.timer /home/opsuser/.config/systemd/user/pil-pipeline.timer
  rm -f /tmp/pil.env /tmp/pil.service /tmp/pil-pipeline.service /tmp/pil-pipeline.timer
  cd '$remote_app'
  docker compose up -d postgres
  npm ci
  npm run db:migrate
  npm run typecheck
  npm test
  npm run build
  systemctl --user daemon-reload
  systemctl --user enable pil
  systemctl --user restart pil
  systemctl --user enable --now pil-pipeline.timer
"

mkdir -p "$HOME/Library/LaunchAgents"
install -m 600 \
  "$repo_root/ops/launchd/ai.mcd.pil-tunnel.plist" \
  "$HOME/Library/LaunchAgents/ai.mcd.pil-tunnel.plist"
install -m 600 "$temporary_directory/adapter.json" "$repo_root/.pil-adapter.json"

launchctl bootout \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/ai.mcd.pil-tunnel.plist" \
  >/dev/null 2>&1 || true
launchctl bootstrap \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/ai.mcd.pil-tunnel.plist"
launchctl kickstart -k "gui/$(id -u)/ai.mcd.pil-tunnel"

for attempt in {1..15}; do
  if curl -fsS "http://127.0.0.1:$local_port/health" >/dev/null; then
    echo "PIL service and local tunnel are ready"
    exit 0
  fi
  sleep 1
done

echo "PIL health check failed" >&2
exit 1
