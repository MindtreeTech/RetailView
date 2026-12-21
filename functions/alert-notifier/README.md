# RetailView alert notifier

An Azure Function (v4 Node.js programming model, TypeScript, timer trigger) that emails new high-priority stock alerts to the people responsible for them (backlog item BE-12). The Databricks alert job writes alerts to `ops.stock_alert`. This function only reads them and sets `notified_at`. It never changes alert decisions or purchase orders.

## What it does on each run

The run schedule is set by `NOTIFY_SCHEDULE`, an NCRONTAB expression. Compose uses every minute.

1. Loads alerts with `status = 'OPEN'`, `priority <= 2` and `notified_at IS NULL`, up to `NOTIFY_BATCH_SIZE` per run.
2. Groups them by location, most urgent first.
3. Works out who receives them from `ops.user_scope`:
   - **STORE_MANAGER** with STORE scope for the location.
   - **REGIONAL_MANAGER** with REGION scope for the location's region (store locations only, the same rule the API uses).
   - **SUPPLY_CHAIN_PLANNER** gets a digest of priority-1 alerts. Locations with no manager (for example online) are added to the digest at any priority.
4. Sends one email per recipient, as HTML plus plain text, with issue labels written out in words and a link to the portal's Stock screen. Each send is retried with exponential backoff (`NOTIFY_SEND_RETRIES`).
5. Sets `notified_at` once an alert has been delivered to at least one recipient.
   - An alert whose only recipient failed stays pending and is retried on the next run.
   - An alert with no possible recipient stays pending and is logged as a warning.

## Settings

| Setting | Default | Purpose |
|---|---|---|
| `NOTIFY_SCHEDULE` | (required) | NCRONTAB schedule, for example `0 */1 * * * *` |
| `RV_DB_HOST` / `RV_DB_PORT` / `RV_DB_NAME` | localhost / 1433 / RetailView | Database |
| `RV_NOTIFIER_DB_USER` / `RV_NOTIFIER_DB_PASSWORD` | rv_notifier / RvLocal#Ntf2026 | Least-privilege login (SELECT on alerts, locations, products and user_scope; UPDATE on alerts) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASSWORD` | localhost / 1025 / false | SMTP relay (Mailpit locally) |
| `NOTIFY_FROM` | alerts@retailview.local | Sender address |
| `PORTAL_URL` | http://localhost:4200 | Base address for links in emails |
| `NOTIFY_BATCH_SIZE` / `NOTIFY_SEND_RETRIES` | 500 / 3 | Run limits |
| `AzureWebJobsStorage` | Azurite | Timer locks and schedule monitor |

## Run

With Docker Compose: `docker compose up -d alert-notifier`. Emails appear in Mailpit at http://localhost:8025.

Natively, this needs Azure Functions Core Tools v4 and Azurite (`docker compose up -d azurite mailpit sqlserver db-init`):

```bash
cd functions/alert-notifier
cp local.settings.json.example local.settings.json
npm ci
npm start        # builds, then runs `func start`
```

## Tests

```bash
npm test         # Jest: grouping, recipients, rendering, retries and marking
npm run build
```

## Mapping to production

| Local | Production |
|---|---|
| Functions host container + Azurite | Azure Functions (Flex Consumption or Premium) with VNet integration and a storage account |
| SQL login `rv_notifier` | Managed identity on Azure SQL with the same grants |
| Mailpit SMTP | Azure Communication Services Email (SMTP relay) or Microsoft Graph `sendMail`; Teams can be added as a second `MailSender` |
| Function logs | Application Insights, with failures raised in ServiceNow |
