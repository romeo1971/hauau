#!/usr/bin/env bash
set -euo pipefail

# Neue Revisionen ohne Verkehr für alle Services im gewählten Projekt vorbereiten.
# Nutzung:
#   bash scripts/cloud_run_tune_all.sh -p hauau-dev
# Optional via Env:
#   MIN=0 MAX=2 CONC=100 MEM=512Mi CPU=0.5 bash scripts/cloud_run_tune_all.sh -p hauau-dev

if [[ $# != 2 || "$1" != -p || ! "$2" =~ ^hauau-(dev|prod)$ ]]; then
  echo "Usage: $0 -p hauau-dev|hauau-prod" >&2
  exit 1
fi
PROJECT="$2"

MIN="${MIN:-0}"
MAX="${MAX:-2}"
CONC="${CONC:-100}"
MEM="${MEM:-512Mi}"
CPU="${CPU:-0.5}"

echo "Tuning ALL Cloud Run services in ${PROJECT}: min=${MIN} max=${MAX} conc=${CONC} mem=${MEM} cpu=${CPU}"

gcloud run services list --project="$PROJECT" --platform=managed --format='value(metadata.name,metadata.labels."cloud.googleapis.com/location")' | while read -r SVC REG; do
  if [[ ! "$SVC" =~ ^[a-z][a-z0-9-]*$ || ! "$REG" =~ ^[a-z][a-z0-9-]*$ ]]; then
    echo "Ungültiger Service oder fehlende Region im Cloud-Run-Verzeichnis." >&2
    exit 1
  fi
  echo "→ ${SVC} (${REG})"
  gcloud run services update "${SVC}" --project="$PROJECT" --region="${REG}" --no-traffic \
    --min-instances="${MIN}" --max-instances="${MAX}" \
    --concurrency="${CONC}" --memory="${MEM}" --cpu="${CPU}"
done

echo "OK"


