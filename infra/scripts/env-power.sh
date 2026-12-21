#!/usr/bin/env bash
# Stop, start or report the pay-per-use compute of one RetailView environment.
#
#   env-power.sh stop|start|status <environment>
#
# What it touches (everything else keeps running; see "not stoppable" below):
#   - Container Apps (api, web, simulator, notifier)   -> stop/start (stopped apps are not billed)
#   - dbt Container Apps job                            -> schedule parked on 1 Jan / restored
#   - Data Factory landing-copy trigger                 -> stop/start
#   - Databricks continuous pipelines job               -> paused + runs cancelled / unpaused
#   - Azure SQL serverless                              -> nothing to call: it auto-pauses after
#                                                          60 idle minutes once the above are stopped
# Not stoppable, billed while the environment exists: API Management, Front Door, Managed Redis,
# Event Hubs, NAT gateway, private endpoints, storage, Log Analytics. Use "Destroy dev" for those.
#
# Needs: az CLI logged in (with the containerapp extension), databricks CLI, jq.
# Names follow the platform stack: rg-<prefix>-<env>-app / -data, dbw-<prefix>-<env>, ...
set -euo pipefail

action="${1:?usage: env-power.sh stop|start|status <environment>}"
env_name="${2:?usage: env-power.sh stop|start|status <environment>}"
prefix="${RV_PREFIX:-rv}"
name="${prefix}-${env_name}"
app_rg="rg-${name}-app"
data_rg="rg-${name}-data"
parked_cron="0 0 1 1 *" # Container Apps jobs need a schedule; this fires once a year
script_dir="$(cd "$(dirname "$0")" && pwd)"
tfvars="${script_dir}/../terraform/platform/environments/${env_name}.tfvars"
aca_api="2024-03-01"
adf_api="2018-06-01"

case "$action" in stop | start | status) ;; *) echo "unknown action: $action" >&2; exit 2 ;; esac

summary() { [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$*" >> "$GITHUB_STEP_SUMMARY"; echo "$*"; }

if [ "$(az group exists -n "$app_rg")" != "true" ]; then
  echo "::error::Resource group $app_rg not found: is environment '$env_name' deployed?"
  exit 1
fi

summary "### ${action^} \`${env_name}\`"
summary ""
summary "| Component | Resource | State |"
summary "|---|---|---|"

# ------------------------------------------------------------------ Container Apps
app_ids=$(az resource list -g "$app_rg" --resource-type Microsoft.App/containerApps --query "[].id" -o tsv)
for id in $app_ids; do
  app="${id##*/}"
  case "$action" in
    stop) az rest --method post --url "${id}/stop?api-version=${aca_api}" --output none ;;
    start) az rest --method post --url "${id}/start?api-version=${aca_api}" --output none ;;
  esac
done
# stop/start are long-running; poll until every app reports the target state (max ~10 min).
want=""; [ "$action" = stop ] && want="Stopped"; [ "$action" = start ] && want="Running"
for id in $app_ids; do
  state=""
  for _ in $(seq 1 40); do
    state=$(az resource show --ids "$id" --api-version "$aca_api" --query properties.runningStatus -o tsv 2>/dev/null || echo unknown)
    { [ -z "$want" ] || [ "$state" = "$want" ]; } && break
    sleep 15
  done
  summary "| Container app | ${id##*/} | ${state} |"
  if [ -n "$want" ] && [ "$state" != "$want" ]; then
    echo "::warning::${id##*/} is '$state', expected '$want'"
  fi
done

# ------------------------------------------------------------------ dbt job schedule
dbt_job="caj-${name}-dbt"
if az containerapp job show -g "$app_rg" -n "$dbt_job" --output none 2>/dev/null; then
  case "$action" in
    stop)
      az containerapp job update -g "$app_rg" -n "$dbt_job" --cron-expression "$parked_cron" --output none
      # cancel anything still running
      for ex in $(az containerapp job execution list -g "$app_rg" -n "$dbt_job" \
        --query "[?properties.status=='Running'].name" -o tsv); do
        az containerapp job stop -g "$app_rg" -n "$dbt_job" --job-execution-name "$ex" --output none || true
      done
      ;;
    start)
      # schedule from the environment's tfvars (Terraform's value), else the variable default
      schedule=""
      [ -f "$tfvars" ] && schedule=$(sed -n 's/^[[:space:]]*dbt_schedule[[:space:]]*=[[:space:]]*"\(.*\)".*/\1/p' "$tfvars" | head -1)
      schedule="${schedule:-*/15 * * * *}"
      az containerapp job update -g "$app_rg" -n "$dbt_job" --cron-expression "$schedule" --output none
      ;;
  esac
  cron=$(az containerapp job show -g "$app_rg" -n "$dbt_job" \
    --query properties.configuration.scheduleTriggerConfig.cronExpression -o tsv)
  [ "$cron" = "$parked_cron" ] && state="Parked (\`$cron\`)" || state="Scheduled (\`$cron\`)"
  summary "| dbt job | $dbt_job | $state |"
else
  summary "| dbt job | $dbt_job | not found |"
fi

# ------------------------------------------------------------------ Data Factory trigger
adf_id=$(az resource list -g "$data_rg" --resource-type Microsoft.DataFactory/factories --query "[0].id" -o tsv 2>/dev/null || true)
if [ -n "$adf_id" ]; then
  trigger="tr_copy_landing"
  turl="${adf_id}/triggers/${trigger}"
  case "$action" in
    stop) az rest --method post --url "${turl}/stop?api-version=${adf_api}" --output none ;;
    start) az rest --method post --url "${turl}/start?api-version=${adf_api}" --output none ;;
  esac
  state=$(az rest --method get --url "${turl}?api-version=${adf_api}" --query properties.runtimeState -o tsv)
  summary "| Data Factory trigger | ${adf_id##*/}/${trigger} | $state |"
else
  summary "| Data Factory trigger | (no factory in $data_rg) | not found |"
fi

# ------------------------------------------------------------------ Databricks pipelines job
dbw_url=$(az resource show -g "$data_rg" -n "dbw-${name}" --resource-type Microsoft.Databricks/workspaces \
  --query properties.workspaceUrl -o tsv 2>/dev/null || true)
job_name="retailview-pipelines-${env_name}"
if [ -n "$dbw_url" ] && command -v databricks > /dev/null; then
  export DATABRICKS_HOST="https://${dbw_url}" DATABRICKS_AUTH_TYPE=azure-cli
  job_id=$(databricks jobs list --name "$job_name" -o json |
    jq -r '(if type == "array" then . else (.jobs // []) end) | .[0].job_id // empty')
  if [ -n "$job_id" ]; then
    case "$action" in
      stop)
        databricks jobs update --json "{\"job_id\": ${job_id}, \"new_settings\": {\"continuous\": {\"pause_status\": \"PAUSED\"}}}"
        databricks jobs cancel-all-runs --json "{\"job_id\": ${job_id}}"
        ;;
      start)
        databricks jobs update --json "{\"job_id\": ${job_id}, \"new_settings\": {\"continuous\": {\"pause_status\": \"UNPAUSED\"}}}"
        ;;
    esac
    state=$(databricks jobs get "$job_id" -o json | jq -r '.settings.continuous.pause_status // "n/a"')
    summary "| Databricks job | $job_name ($job_id) | $state |"
  else
    summary "| Databricks job | $job_name | not deployed |"
  fi
else
  summary "| Databricks job | $job_name | workspace or CLI not available |"
fi

# ------------------------------------------------------------------ Azure SQL (report only)
sql_server=$(az resource list -g "$data_rg" --resource-type Microsoft.Sql/servers --query "[0].name" -o tsv 2>/dev/null || true)
if [ -n "$sql_server" ]; then
  state=$(az sql db show -g "$data_rg" -s "$sql_server" -n RetailView --query status -o tsv 2>/dev/null || echo unknown)
  summary "| Azure SQL (serverless) | $sql_server/RetailView | $state (auto-pauses after 60 idle min; resumes on first connection) |"
fi

summary ""
summary "Still billed while the environment exists: API Management, Front Door, Managed Redis, Event Hubs, NAT gateway, private endpoints, storage, monitoring."
