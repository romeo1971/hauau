#!/usr/bin/env bash
set -euo pipefail

# Kurz: Senkt Cloud Run Kosten durch konservative Limits.
# Nutzung:
#   bash scripts/cloud_run_tune.sh -p hauau-dev -s SERVICE -r REGION
# Optional:
#   ENV: MIN=0 MAX=2 CONC=100 MEM=512Mi CPU=0.5
#
# Beispiel:
#   MIN=0 MAX=2 CONC=100 MEM=512Mi CPU=0.5 bash scripts/cloud_run_tune.sh -p hauau-dev -s my-api -r europe-west1

usage() {
  echo "Usage: $0 -p hauau-dev|hauau-prod -s SERVICE -r REGION"
  echo "Env (optional): MIN MAX CONC MEM CPU"
  exit 1
}

SERVICE=""
REGION=""
PROJECT=""
while getopts "p:s:r:h" opt; do
  case "$opt" in
    p) [[ -z "$PROJECT" ]] || usage; PROJECT="$OPTARG" ;;
    s) SERVICE="$OPTARG" ;;
    r) REGION="$OPTARG" ;;
    h|*) usage ;;
  esac
done

shift "$((OPTIND - 1))"
[[ $# == 0 && "$PROJECT" =~ ^hauau-(dev|prod)$ &&
   "$SERVICE" =~ ^[a-z][a-z0-9-]*$ && "$REGION" =~ ^[a-z][a-z0-9-]*$ ]] || usage

MIN="${MIN:-0}"
MAX="${MAX:-2}"
CONC="${CONC:-100}"
MEM="${MEM:-512Mi}"
CPU="${CPU:-0.5}"

echo "Tuning Cloud Run project=${PROJECT}, service=${SERVICE}, region=${REGION}"
echo "→ min-instances=${MIN}, max-instances=${MAX}, concurrency=${CONC}, memory=${MEM}, cpu=${CPU}"

# Neue Revision ohne Verkehr vorbereiten. Die Freigabe erfolgt gesondert.
gcloud run services update "${SERVICE}" --project="$PROJECT" --region="${REGION}" --no-traffic \
  --min-instances="${MIN}" --max-instances="${MAX}" \
  --concurrency="${CONC}" --memory="${MEM}" --cpu="${CPU}"

gcloud run services describe "${SERVICE}" --project="$PROJECT" --region="${REGION}" \
  --format="value(metadata.name,spec.template.metadata.name,spec.template.spec.containers[0].resources,lifecycle.condition,trafficStatus)"

echo "OK"


