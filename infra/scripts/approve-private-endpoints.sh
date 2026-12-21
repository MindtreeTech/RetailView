#!/usr/bin/env bash
# Approve pending private endpoint connections created by Front Door (to the Container Apps environment)
# and by Data Factory managed private endpoints (to the lake and files storage accounts).
# Only connections on the resources passed in are touched.
#
# Usage: approve-private-endpoints.sh <resourceId>=<apiVersion> [...]
#   e.g. approve-private-endpoints.sh \
#          "/subscriptions/.../Microsoft.App/managedEnvironments/cae-rv-dev=2025-01-01" \
#          "/subscriptions/.../Microsoft.Storage/storageAccounts/strvdevab12lake=2023-05-01"
set -euo pipefail

approve_for() {
  local resource_id="$1" api="$2" pending
  pending=$(az rest --method get \
    --url "https://management.azure.com${resource_id}/privateEndpointConnections?api-version=${api}" \
    --query "value[?properties.privateLinkServiceConnectionState.status=='Pending'].id" -o tsv)
  if [[ -z "$pending" ]]; then
    echo "No pending connections on ${resource_id##*/}"
    return 0
  fi
  while read -r conn; do
    [[ -z "$conn" ]] && continue
    echo "Approving ${conn##*/} on ${resource_id##*/}"
    az rest --method put \
      --url "https://management.azure.com${conn}?api-version=${api}" \
      --body '{"properties":{"privateLinkServiceConnectionState":{"status":"Approved","description":"Approved by RetailView infra pipeline"}}}' \
      --output none
  done <<< "$pending"
}

for pair in "$@"; do
  approve_for "${pair%=*}" "${pair##*=}"
done
