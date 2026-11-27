#!/usr/bin/env bash
# Run once per deployed project. Creates empty token containers, never reads a token.
set -euo pipefail
project=${1:-}
case "$project" in
  hauau-dev|hauau-prod) ;;
  *) echo "Usage: bash scripts/setup_ad_connection_storage.sh hauau-dev|hauau-prod" >&2; exit 2 ;;
esac
region=us-central1
runtime_account() {
  gcloud functions describe "$1" --gen2 --region="$region" --project="$project" --format='value(serviceConfig.serviceAccountEmail)'
}
writer=$(runtime_account manageAdConnections)
test -n "$writer"
readers=("$writer")
for function_name in paidPromotion processPromotionCampaigns startCampaignAdBooking retryCampaignAdBookings; do
  reader=$(runtime_account "$function_name")
  test -n "$reader"
  readers+=("$reader")
done
for secret in HAUAU_AD_META_TOKEN HAUAU_AD_TIKTOK_TOKEN; do
  if ! gcloud secrets describe "$secret" --project="$project" >/dev/null 2>&1; then
    gcloud secrets create "$secret" --replication-policy=automatic --project="$project" --quiet
  fi
  gcloud secrets add-iam-policy-binding "$secret" --project="$project" --member="serviceAccount:$writer" --role=roles/secretmanager.secretVersionAdder --quiet >/dev/null
  printf '%s\n' "${readers[@]}" | sort -u | while IFS= read -r service_account; do
    gcloud secrets add-iam-policy-binding "$secret" --project="$project" --member="serviceAccount:$service_account" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
  done
done
printf '%s\n' "Werbekonto-Speicher für $project eingerichtet. Zugangsdaten im Adminbereich unter Werbekonten eintragen."
