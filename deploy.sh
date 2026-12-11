#!/usr/bin/env bash
# Deploy the committed Steptoes build to production on Vercel.
# Usage: ./deploy.sh <vercel-token>   (the token is never printed)
set -euo pipefail
TOKEN="$1"
cd "$(dirname "$0")"

echo "== finding project"
curl -sS -m 30 -H "Authorization: Bearer $TOKEN" \
  "https://api.vercel.com/v9/projects/steptoes" -o /tmp/proj.json
jq -r '{id: .id, name: .name, accountId: .accountId}' /tmp/proj.json
PID=$(jq -r '.id' /tmp/proj.json)
TEAM=$(jq -r '.accountId // empty' /tmp/proj.json)
[ "$PID" = "null" ] && { echo "project not found"; exit 1; }
export PID TEAM

echo "== packaging public/"
python3 - <<'PY' > /tmp/deploy-body.json
import base64, json, os
files = []
root = 'public'
for dirpath, _, names in os.walk(root):
    for n in names:
        p = os.path.join(dirpath, n)
        rel = "public/" + os.path.relpath(p, root)
        files.append({"file": rel, "data": open(p, 'r', encoding='utf-8').read()})
print(json.dumps({
    "name": "steptoes",
    "project": os.environ["PID"],
    "target": "production",
    "files": files,
    "projectSettings": {"framework": None, "buildCommand": None, "outputDirectory": "public", "installCommand": None, "devCommand": None}
}))
PY

echo "== creating deployment"
Q=""; [ -n "$TEAM" ] && Q="?teamId=$TEAM&forceNew=1"
curl -sS -m 180 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  --data @/tmp/deploy-body.json "https://api.vercel.com/v13/deployments$Q" -o /tmp/deploy.json
jq -r '{id: .id, url: .url, readyState: .readyState, aliasError: .aliasError}' /tmp/deploy.json 2>/dev/null || head -c 400 /tmp/deploy.json
