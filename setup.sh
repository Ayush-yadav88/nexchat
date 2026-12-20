#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if ! command -v pnpm >/dev/null; then echo 'Install Node.js and pnpm first.' >&2; exit 1; fi
if ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"; then echo "Node.js 22+ is required (Node 24 LTS recommended)." >&2; exit 1; fi
if [[ ! -f .env.local ]]; then
  read -rp 'Supabase publishable key (sb_publishable_... or legacy anon key): ' key
  if [[ -z "$key" || "$key" == sb_secret_* ]]; then echo 'Use a publishable or anon key, never a secret key.' >&2; exit 1; fi
  (umask 077; printf 'VITE_SUPABASE_URL=https://wcmvltcteuhadocqhglw.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=%s\n' "$key" > .env.local)
else
  echo 'Preserving existing .env.local.'
fi
pnpm install
pnpm typecheck
echo 'Next: run supabase/setup.sql in Supabase SQL Editor, configure email + redirect URLs, then pnpm tauri dev.'
