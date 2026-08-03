#!/usr/bin/env bash
set -euo pipefail

cd /opt/stack/calendar-meeting-bot
set -a
source ./.env.server
set +a

mini_app_url="https://site.altairflow.ru/mini-app/"
payload="$(
  jq -nc \
    --arg url "$mini_app_url" \
    '{menu_button:{type:"web_app",text:"Записаться",web_app:{url:$url}}}'
)"

response="$(
  curl -fsS \
    -X POST \
    "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setChatMenuButton" \
    -H "Content-Type: application/json" \
    --data "$payload"
)"

printf '%s' "$response" | jq '{ok: .ok, result: .result}'
