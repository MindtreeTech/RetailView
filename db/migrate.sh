#!/usr/bin/env bash
# Apply RetailView database scripts in name order.
#   MIGRATE_TARGET=local : init/*.sql against the server (00_database.sql creates the database and logins)
#   MIGRATE_TARGET=azure : azure/00_contained_users.sql, then init/*.sql except 00_database.sql,
#                          against the existing Azure SQL database (created by Terraform)
# Required: RV_DB_HOST, RV_DB_ADMIN_USER, RV_DB_ADMIN_PASSWORD and the four service passwords.
set -euo pipefail

target="${MIGRATE_TARGET:-azure}"
host="${RV_DB_HOST:?RV_DB_HOST is required}"
db="${RV_DB_NAME:-RetailView}"
user="${RV_DB_ADMIN_USER:?RV_DB_ADMIN_USER is required}"
export SQLCMDPASSWORD="${RV_DB_ADMIN_PASSWORD:?RV_DB_ADMIN_PASSWORD is required}"
sqlcmd=/opt/mssql-tools18/bin/sqlcmd
here="$(cd "$(dirname "$0")" && pwd)"

vars=(-v "RV_API_DB_PASSWORD=${RV_API_DB_PASSWORD:?}" "RV_PIPELINE_DB_PASSWORD=${RV_PIPELINE_DB_PASSWORD:?}"
         "RV_DBT_DB_PASSWORD=${RV_DBT_DB_PASSWORD:?}" "RV_NOTIFIER_DB_PASSWORD=${RV_NOTIFIER_DB_PASSWORD:?}")

run() {  # run <file> [database]
  local file="$1" database="${2:-$db}" attempt=1
  echo "Applying $(basename "$file") to ${database}"
  until "$sqlcmd" -S "tcp:${host},1433" -d "$database" -U "$user" -N -b -l 30 -i "$file" "${vars[@]}"; do
    if (( attempt >= 5 )); then echo "Failed: $file" >&2; return 1; fi
    echo "Retrying in 20s (attempt $attempt)"; sleep 20; attempt=$((attempt + 1))
  done
}

if [[ "$target" == "azure" ]]; then
  run "$here/azure/00_contained_users.sql"
  for f in $(ls "$here"/init/*.sql | sort); do
    [[ "$(basename "$f")" == "00_database.sql" ]] && continue
    run "$f"
  done
else
  for f in $(ls "$here"/init/*.sql | sort); do
    [[ "$(basename "$f")" == "00_database.sql" ]] && run "$f" master || run "$f"
  done
fi
# Portal users (Entra UPNs) from Terraform variable portal_users, as JSON:
# [{"upn":"a@contoso.com","name":"A","role":"EXECUTIVE","scope_type":"ALL","scope_value":"*"}]
if [[ -n "${USER_SCOPE_JSON:-}" && "${USER_SCOPE_JSON}" != "[]" ]]; then
  json="${USER_SCOPE_JSON//\'/\'\'}"
  cat > /tmp/user_scope.sql <<SQL
MERGE ops.user_scope AS t
USING (SELECT LOWER(upn) AS user_id, name AS display_name, LOWER(upn) AS email, role, scope_type, scope_value
         FROM OPENJSON(N'${json}')
         WITH (upn NVARCHAR(100) '\$.upn', name NVARCHAR(100) '\$.name', role VARCHAR(30) '\$.role',
               scope_type VARCHAR(10) '\$.scope_type', scope_value VARCHAR(20) '\$.scope_value')) AS s
ON t.user_id = s.user_id AND t.scope_type = s.scope_type AND t.scope_value = s.scope_value
WHEN MATCHED THEN UPDATE SET display_name = s.display_name, role = s.role, email = s.email, updated_at = SYSUTCDATETIME()
WHEN NOT MATCHED THEN INSERT (user_id, display_name, email, role, scope_type, scope_value)
     VALUES (s.user_id, s.display_name, s.email, s.role, s.scope_type, s.scope_value);
SQL
  run /tmp/user_scope.sql
fi
echo "Database migration complete"
