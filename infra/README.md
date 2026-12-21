# RetailView on Azure: infrastructure and pipelines

This folder holds everything needed to run RetailView in an Azure **dev** environment: Terraform for the infrastructure, and GitHub Actions workflows for infrastructure and application delivery. Nothing here has been deployed yet.

## What gets built

| Design (Solution Design Document) | Azure dev resource | Terraform |
|---|---|---|
| Hub-and-spoke network, private endpoints | Hub VNet (private DNS, optional Bastion), app spoke, data spoke, NAT gateway for Databricks | [platform/network.tf](terraform/platform/network.tf) |
| Front Door + WAF | Front Door Premium, WAF (default rule set, bot rules, rate limit), Private Link to Container Apps | [platform/edge.tf](terraform/platform/edge.tf) |
| API Management | APIM Developer, internal VNet mode, pass-through API with rate limiting | [platform/edge.tf](terraform/platform/edge.tf) |
| Container Apps: NestJS APIs | Internal Container Apps environment: `api`, `web`, `notifier` (Functions host), `simulator`; jobs `dbt` (every 15 min) and `dbmigrate` | [platform/apps.tf](terraform/platform/apps.tf) |
| Event Hubs | Standard namespace (Kafka endpoint), hubs `pos-sales`, `stock-movements`, `store-traffic` | [platform/data.tf](terraform/platform/data.tf) |
| Databricks + Delta Lake on ADLS Gen2 | Premium workspace (VNet-injected, no public IPs), access connector, ADLS Gen2 lake | [platform/data.tf](terraform/platform/data.tf) |
| Unity Catalog | Storage credential, external locations, catalog `rv_dev`, schema, landing volume, secret scope | [databricks/main.tf](terraform/databricks/main.tf) |
| Data Factory batch | Data Factory (managed VNet) copying landing files from the simulator share into the lake every 15 min | [platform/data.tf](terraform/platform/data.tf) |
| Azure SQL | Serverless Azure SQL (auto-pause), Entra admin, auditing to Log Analytics | [platform/data.tf](terraform/platform/data.tf) |
| Azure Managed Redis | Balanced B0, private only | [platform/data.tf](terraform/platform/data.tf) |
| Key Vault, managed identities | Key Vault (RBAC, private endpoint, firewall), one apps identity, generated passwords | [platform/shared.tf](terraform/platform/shared.tf) |
| Entra ID | App registrations for the API (scope `access_as_user`) and the portal (SPA) | [platform/edge.tf](terraform/platform/edge.tf) |
| Monitoring | Log Analytics, Application Insights, diagnostics for Front Door, Key Vault and SQL | [platform/shared.tf](terraform/platform/shared.tf) |
| Cost control | Budgets per resource group; manual destroy workflow | [platform/locals.tf](terraform/platform/locals.tf) |

Request path: browser → Front Door + WAF → (Private Link) → `web` (nginx) → APIM (internal) → `api` → Azure SQL / Redis.
Data path: `simulator` → Event Hubs (Kafka) and the landing share → Data Factory → lake → Databricks job → Azure SQL → `dbt` job → marts.

## Terraform stacks

| Stack | Run by | State |
|---|---|---|
| [terraform/bootstrap](terraform/bootstrap/) | An admin, **once**, from a workstation | local |
| [terraform/platform](terraform/platform/) | Infra workflow | `retailview/dev/platform.tfstate` |
| [terraform/databricks](terraform/databricks/) | Infra workflow, after platform | `retailview/dev/databricks.tfstate` |

Environment settings live in `terraform/platform/environments/dev.tfvars`. To add `test` or `prod`, copy that file and the matching `*.backend.hcl` files, then add a GitHub environment.

## Workflows

| Workflow | Trigger | What it does |
|---|---|---|
| [ci.yml](../.github/workflows/ci.yml) | Every pull request and push to main | Builds and tests api, notifier, web, pipelines, simulator; dbt parse; Terraform fmt/validate; Trivy scans; builds every image. Deploys nothing |
| [infra.yml](../.github/workflows/infra.yml) | Pull request touching `infra/` (plan only); push to main or manual run (plan + apply) | Terraform platform → approve private endpoints → Terraform Databricks |
| [deploy-apps.yml](../.github/workflows/deploy-apps.yml) | Push to main touching app code, or manual run | Build + scan + push images to ACR → database migration job → roll out apps and jobs → Databricks bundle → smoke test through Front Door |
| [destroy-dev.yml](../.github/workflows/destroy-dev.yml) | Manual, with confirmation phrase | Destroys the dev environment (keeps state and the deployer identity) |
| [env-power.yml](../.github/workflows/env-power.yml) | Every day at 17:00 local (stop); manual run with branch, action and environment | Stops or starts the environment's pay-per-use compute; see [Cost](#cost) |

Apply and deploy jobs run in the GitHub environment **`dev`**; add required reviewers there to gate them. Authentication is OIDC (no stored Azure secrets).

## First-time setup

1. **Push this repository to GitHub.**
2. **Run the bootstrap stack** as someone who is a subscription Owner and can grant Microsoft Graph permissions:
   ```powershell
   cd infra/terraform/bootstrap
   az login
   terraform init
   terraform apply -var="subscription_id=<subscription-id>" -var="github_repository=<owner>/<repo>"
   terraform output github_variables
   ```
   This creates the state storage, a deployer identity trusted by GitHub OIDC, its roles (Contributor plus role assignment rights limited to the roles the platform needs) and the Graph permission `Application.ReadWrite.OwnedBy` for the app registrations.
3. **In GitHub → Settings → Secrets and variables → Actions → Variables**, add the six values from `github_variables`:
   `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `TFSTATE_RESOURCE_GROUP`, `TFSTATE_STORAGE_ACCOUNT`, `TFSTATE_CONTAINER`.
4. **In GitHub → Settings → Environments**, create `dev` and add required reviewers. Also create `dev-ops` with **no** reviewers: the nightly stop and on-demand start run there, so they never wait for approval.
5. **Edit `terraform/platform/environments/dev.tfvars`**: add yourself under `portal_users`, set `budget_contact_emails` and `apim_publisher_email`.
6. **Run Infra** (Actions → Infra → Run workflow → `apply`). The first run takes about 60–90 minutes, mostly API Management.
7. **Run Deploy apps.** It migrates the database, deploys the apps and the Databricks job, and smoke-tests the portal URL shown in the run summary.

The simulator starts generating history and live events straight away. Sales views fill within about 30 minutes, after the first Data Factory copy, pipeline batch and dbt run.

## Design choices for dev (and what changes for prod)

| Topic | Dev | Prod recommendation |
|---|---|---|
| Spoke routing | Spokes peered directly; no Azure Firewall or ExpressRoute | Route spokes through Azure Firewall in the hub; ExpressRoute/VPN to stores |
| Deployment runners | GitHub-hosted; Key Vault firewall opened for the runner IP during each run; registry public endpoint on for pushes | Self-hosted runners in the VNet; registry and Key Vault private only |
| Databricks | Workspace UI public, clusters without public IPs | Front-end Private Link, `NoAzureDatabricksRules` |
| Identities | One managed identity for all apps | One identity per app |
| Database auth | SQL contained users with Key Vault passwords | Entra managed identities for each service |
| Snowflake | Marts in Azure SQL (`mart` schema), as in the local stack | dbt `prod` target on Snowflake; pipelines publish to Snowflake |
| Alert emails | Notifier off until an SMTP relay is configured | Azure Communication Services Email (`smtp` variable) |
| Users | `portal_users` list applied by the migration job | Sync `ops.user_scope` from Entra ID groups |

## Cost

The biggest dev costs are the always-on Databricks job cluster, API Management Developer, Front Door Premium and the NAT gateway. Budgets (`monthly_budget`) alert at 80% (forecast) and 100%. Run **Destroy dev** when the environment isn't needed for days.

### Nightly stop and on-demand start

[env-power.yml](../.github/workflows/env-power.yml) runs [scripts/env-power.sh](scripts/env-power.sh):

| Component | Stop | Start |
|---|---|---|
| Container apps (api, web, simulator, notifier) | Stopped (not billed while stopped) | Started |
| dbt job | Schedule parked on `0 0 1 1 *` and running executions stopped | Schedule restored from `dbt_schedule` in the environment's tfvars |
| Data Factory landing copy trigger | Stopped | Started |
| Databricks pipelines job | Paused and runs cancelled, so the job cluster terminates | Unpaused; the cluster starts in about 5 minutes |
| Azure SQL serverless | Nothing to call: auto-pauses after 60 idle minutes | Resumes on first connection |

API Management, Front Door, Managed Redis, Event Hubs, the NAT gateway, private endpoints and storage can't be stopped, and stay billed until **Destroy dev**.

- **Nightly stop:** every day at 17:00 in `COST_TIMEZONE`, default `Europe/London`. The workflow is scheduled at 16:00 and 17:00 UTC and acts only on the run that falls at 17:00 local, so the time stays right across daylight saving. Scheduled runs always use the default branch, and GitHub can delay them by a few minutes.
- **On demand:** Actions → **Environment start/stop** → Run workflow. Choose the branch in **Use workflow from**, then `start`, `stop` or `status`, then the environment. Each run writes a state table to the run summary.
- **Settings**, as optional repository variables: `COST_TIMEZONE` (an IANA name such as `Asia/Kolkata`), `COST_STOP_HOUR` (default `17`), and `COST_STOP_ENVIRONMENTS` (comma-separated, default `dev`; `none` turns the nightly stop off).
- **New environments:** add the name to the `environment` options in the workflow and to `github_environments` in bootstrap, then create its `<env>-ops` GitHub environment.

Things to know:
- **Deploying while stopped:** Deploy apps and Infra apply don't start a stopped environment cleanly. `databricks bundle deploy` unpauses the pipelines job, and an Infra apply restores the dbt schedule, but the container apps stay stopped and the smoke test fails. Run **start** first.
- **Terraform drift:** `terraform plan` shows the parked dbt schedule as a change while the environment is stopped. That's expected.
- **Who can run it:** the `dev-ops` environment has no reviewers and allows any branch, so anyone who can push a branch can use the deployer identity through it. The pull-request plan credential already allows the same. For prod, restrict deployment branches on `<env>-ops`, or give these workflows a separate identity with only start/stop rights.

## Validation status

- `terraform validate` and `terraform fmt -check` pass for all three stacks, against azurerm 5.16, azuread 3.10 and databricks 1.147.
- The workflow YAML parses. The workflows have not run, and nothing has been planned or applied against Azure.
- These need a real deployment to confirm: Front Door Private Link to the internal Container Apps environment, the Data Factory managed private endpoints, Unity Catalog metastore attachment, and API Management internal DNS.
