# One-time bootstrap, run by a subscription Owner (plus an Entra admin for the Graph permission):
#   - remote state storage for the platform and databricks stacks
#   - the GitHub Actions deployment identity (user-assigned managed identity + OIDC federated credentials)
#   - its role assignments (Contributor + constrained role-assignment rights + state access + Graph permission)
# State for this stack is local; keep it with the platform team (it holds no secrets).

terraform {
  required_version = ">= 1.9.0"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.16"
    }
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 3.10"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }
}

provider "azurerm" {
  subscription_id     = var.subscription_id
  storage_use_azuread = true
  features {}
}

provider "azuread" {}

variable "subscription_id" {
  description = "Subscription that hosts RetailView environments."
  type        = string
}

variable "location" {
  type    = string
  default = "australiaeast"
}

variable "github_repository" {
  description = "GitHub repository as owner/name, e.g. my-org/retailview."
  type        = string
}

variable "github_environments" {
  description = "GitHub environments allowed to deploy (each gets a federated credential)."
  type        = list(string)
  default     = ["dev"]
}

variable "grant_graph_app_permission" {
  description = "Grant Microsoft Graph Application.ReadWrite.OwnedBy so Terraform can manage the RetailView app registrations."
  type        = bool
  default     = true
}

data "azurerm_subscription" "current" {}

resource "random_string" "suffix" {
  length  = 5
  upper   = false
  special = false
}

locals {
  tags = { workload = "retailview", managed_by = "terraform", purpose = "bootstrap" }
  # Roles the platform stack assigns to managed identities; the deployer may assign only these.
  assignable_roles = [
    "AcrPull", "AcrPush", "Key Vault Secrets User", "Key Vault Secrets Officer",
    "Storage Blob Data Contributor", "Storage Blob Data Owner", "Storage Queue Data Contributor",
  ]
}

resource "azurerm_resource_group" "state" {
  name     = "rg-rv-tfstate"
  location = var.location
  tags     = local.tags
}

resource "azurerm_storage_account" "state" {
  name                            = "strvtfstate${random_string.suffix.result}"
  resource_group_name             = azurerm_resource_group.state.name
  location                        = var.location
  account_tier                    = "Standard"
  account_replication_type        = "ZRS"
  min_tls_version                 = "TLS1_2"
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true
  allow_nested_items_to_be_public = false
  tags                            = local.tags

  blob_properties {
    versioning_enabled = true
    delete_retention_policy {
      days = 30
    }
    container_delete_retention_policy {
      days = 30
    }
  }
}

resource "azurerm_storage_container" "state" {
  name                  = "tfstate"
  storage_account_id    = azurerm_storage_account.state.id
  container_access_type = "private"
}

# ---------------------------------------------------------------- GitHub deployment identity
resource "azurerm_user_assigned_identity" "github" {
  name                = "id-rv-github-deployer"
  resource_group_name = azurerm_resource_group.state.name
  location            = var.location
  tags                = local.tags
}

locals {
  federated_subjects = merge(
    { for env in var.github_environments : "env-${env}" => "repo:${var.github_repository}:environment:${env}" },
    # "<env>-ops": nightly stop / on-demand start workflow (env-power.yml), no reviewers, any branch
    { for env in var.github_environments : "env-${env}-ops" => "repo:${var.github_repository}:environment:${env}-ops" },
    {
      "pull-request" = "repo:${var.github_repository}:pull_request"
      "main"         = "repo:${var.github_repository}:ref:refs/heads/main"
    }
  )
}

resource "azurerm_federated_identity_credential" "github" {
  for_each                  = local.federated_subjects
  name                      = "github-${each.key}"
  user_assigned_identity_id = azurerm_user_assigned_identity.github.id
  audience                  = ["api://AzureADTokenExchange"]
  issuer                    = "https://token.actions.githubusercontent.com"
  subject                   = each.value
}

resource "azurerm_role_assignment" "contributor" {
  scope                = data.azurerm_subscription.current.id
  role_definition_name = "Contributor"
  principal_id         = azurerm_user_assigned_identity.github.principal_id
  principal_type       = "ServicePrincipal"
}

data "azurerm_role_definition" "assignable" {
  for_each = toset(local.assignable_roles)
  name     = each.key
  scope    = data.azurerm_subscription.current.id
}

locals {
  assignable_role_guids = join(", ", [for r in data.azurerm_role_definition.assignable : r.role_definition_id])
}

# Role Based Access Control Administrator, constrained to the roles above (no Owner / User Access Administrator).
resource "azurerm_role_assignment" "rbac_admin_constrained" {
  scope                = data.azurerm_subscription.current.id
  role_definition_name = "Role Based Access Control Administrator"
  principal_id         = azurerm_user_assigned_identity.github.principal_id
  principal_type       = "ServicePrincipal"
  condition_version    = "2.0"
  condition            = <<-EOT
    (
     (
      !(ActionMatches{'Microsoft.Authorization/roleAssignments/write'})
     )
     OR
     (
      @Request[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${local.assignable_role_guids}}
     )
    )
    AND
    (
     (
      !(ActionMatches{'Microsoft.Authorization/roleAssignments/delete'})
     )
     OR
     (
      @Resource[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${local.assignable_role_guids}}
     )
    )
  EOT
}

resource "azurerm_role_assignment" "state_data" {
  scope                = azurerm_storage_account.state.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_user_assigned_identity.github.principal_id
  principal_type       = "ServicePrincipal"
}

# Microsoft Graph: manage only the app registrations it owns (API + portal). Needs an Entra admin to apply.
data "azuread_application_published_app_ids" "well_known" {}

data "azuread_service_principal" "msgraph" {
  count     = var.grant_graph_app_permission ? 1 : 0
  client_id = data.azuread_application_published_app_ids.well_known.result["MicrosoftGraph"]
}

resource "azuread_app_role_assignment" "graph_owned_apps" {
  count               = var.grant_graph_app_permission ? 1 : 0
  app_role_id         = data.azuread_service_principal.msgraph[0].app_role_ids["Application.ReadWrite.OwnedBy"]
  principal_object_id = azurerm_user_assigned_identity.github.principal_id
  resource_object_id  = data.azuread_service_principal.msgraph[0].object_id
}

# ---------------------------------------------------------------- outputs: copy into GitHub repository variables
output "github_variables" {
  description = "Set these as GitHub repository (or environment) variables."
  value = {
    AZURE_CLIENT_ID         = azurerm_user_assigned_identity.github.client_id
    AZURE_TENANT_ID         = azurerm_user_assigned_identity.github.tenant_id
    AZURE_SUBSCRIPTION_ID   = data.azurerm_subscription.current.subscription_id
    TFSTATE_RESOURCE_GROUP  = azurerm_resource_group.state.name
    TFSTATE_STORAGE_ACCOUNT = azurerm_storage_account.state.name
    TFSTATE_CONTAINER       = azurerm_storage_container.state.name
  }
}
