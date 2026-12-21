# Databricks workspace configuration (applied after ../platform, by the infra workflow):
# Unity Catalog storage credential + external locations on the lake, the environment catalog and schema,
# the external `landing` volume that Data Factory fills, and the secret scope the pipelines job reads.
# Assumes the workspace is attached to the region's Unity Catalog metastore (automatic for new workspaces).

terraform {
  required_version = ">= 1.9.0"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.16"
    }
    databricks = {
      source  = "databricks/databricks"
      version = "~> 1.147"
    }
  }
  backend "azurerm" {
    use_oidc         = true
    use_azuread_auth = true
  }
}

provider "azurerm" {
  subscription_id = var.subscription_id
  features {}
}

provider "databricks" {
  host      = var.workspace_url
  auth_type = "azure-cli" # the workflow signs in with OIDC (azure/login) first
}

variable "subscription_id" {
  type = string
}

variable "environment" {
  type = string
}

variable "workspace_url" {
  description = "Databricks workspace URL (platform output databricks.workspace_url)."
  type        = string
}

variable "access_connector_id" {
  description = "Databricks access connector resource ID (platform output databricks.access_connector_id)."
  type        = string
}

variable "lake" {
  description = "Lake URLs (platform output lake)."
  type = object({
    lake_url    = string
    landing_url = string
    catalog_url = string
  })
}

variable "key_vault_id" {
  description = "Key Vault holding the platform secrets (platform output key_vault_id)."
  type        = string
}

variable "job_node_types" {
  description = "Node types the RetailView job cluster policy allows."
  type        = list(string)
  default     = ["Standard_D4ds_v5", "Standard_D8ds_v5"]
}

locals {
  catalog = "rv_${var.environment}"
}

# ---------------------------------------------------------------- Unity Catalog storage
resource "databricks_storage_credential" "lake" {
  name    = "rv-${var.environment}-lake"
  comment = "RetailView ${var.environment} lake via the access connector (managed identity)"
  azure_managed_identity {
    access_connector_id = var.access_connector_id
  }
}

resource "databricks_external_location" "location" {
  for_each        = { lake = var.lake.lake_url, landing = var.lake.landing_url, catalog = var.lake.catalog_url }
  name            = "rv-${var.environment}-${each.key}"
  url             = each.value
  credential_name = databricks_storage_credential.lake.name
  comment         = "RetailView ${var.environment} ${each.key}"
}

resource "databricks_catalog" "rv" {
  name         = local.catalog
  comment      = "RetailView ${var.environment}"
  storage_root = var.lake.catalog_url
  depends_on   = [databricks_external_location.location]
}

resource "databricks_schema" "retailview" {
  catalog_name = databricks_catalog.rv.name
  name         = "retailview"
  comment      = "RetailView pipelines"
}

# Landing files copied by Data Factory; the pipelines read them as LANDING_DIR=/Volumes/<catalog>/retailview/landing
resource "databricks_volume" "landing" {
  name             = "landing"
  catalog_name     = databricks_catalog.rv.name
  schema_name      = databricks_schema.retailview.name
  volume_type      = "EXTERNAL"
  storage_location = "${var.lake.landing_url}files"
  comment          = "Source files from the landing share (Data Factory pl_copy_landing)"
  depends_on       = [databricks_external_location.location]
}

# ---------------------------------------------------------------- secrets for the pipelines job
data "azurerm_key_vault_secret" "secret" {
  for_each     = toset(["eventhubs-kafka-jaas", "sql-pipeline-password", "tokenisation-key"])
  name         = each.key
  key_vault_id = var.key_vault_id
}

resource "databricks_secret_scope" "retailview" {
  name = "retailview"
}

resource "databricks_secret" "secret" {
  for_each     = data.azurerm_key_vault_secret.secret
  scope        = databricks_secret_scope.retailview.name
  key          = each.key
  string_value = each.value.value
}

# ---------------------------------------------------------------- job cluster policy
resource "databricks_cluster_policy" "jobs" {
  name = "retailview-${var.environment}-jobs"
  definition = jsonencode({
    "node_type_id"       = { type = "allowlist", values = var.job_node_types }
    "num_workers"        = { type = "range", maxValue = 4 }
    "data_security_mode" = { type = "fixed", value = "SINGLE_USER" }
    "custom_tags.app"    = { type = "fixed", value = "retailview" }
  })
}

output "landing_dir" {
  value = "/Volumes/${databricks_catalog.rv.name}/${databricks_schema.retailview.name}/${databricks_volume.landing.name}"
}

output "secret_scope" {
  value = databricks_secret_scope.retailview.name
}
