#!/usr/bin/env bash
# Open or close the Key Vault firewall for this runner's public IP.
# Usage: kv-firewall.sh allow|revoke <resource-group> <key-vault-name> <ip>
# A missing vault is not an error (first deployment: Terraform creates it with TF_VAR_deployer_ip_ranges).
set -euo pipefail

action="$1" rg="$2" kv="$3" ip="$4"

if ! az keyvault show --resource-group "$rg" --name "$kv" --output none 2>/dev/null; then
  echo "Key Vault $kv not found yet; nothing to $action"
  exit 0
fi

case "$action" in
  allow)
    az keyvault network-rule add --resource-group "$rg" --name "$kv" --ip-address "${ip}/32" --output none
    # Firewall changes take a few seconds to apply.
    sleep 20
    echo "Allowed ${ip} on $kv"
    ;;
  revoke)
    az keyvault network-rule remove --resource-group "$rg" --name "$kv" --ip-address "${ip}/32" --output none || true
    echo "Revoked ${ip} on $kv"
    ;;
  *)
    echo "unknown action: $action" >&2
    exit 2
    ;;
esac
