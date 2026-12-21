# ---------------------------------------------------------------- environment
variable "subscription_id" {
  description = "Azure subscription for this environment."
  type        = string
}

variable "environment" {
  description = "Environment short name: dev, test or prod."
  type        = string
  validation {
    condition     = contains(["dev", "test", "prod"], var.environment)
    error_message = "environment must be dev, test or prod."
  }
}

variable "location" {
  description = "Primary region (design: Australia East; recovery plan for Australia Southeast)."
  type        = string
  default     = "australiaeast"
}

variable "prefix" {
  description = "Short workload prefix used in resource names."
  type        = string
  default     = "rv"
}

variable "tags" {
  description = "Extra tags applied to every resource."
  type        = map(string)
  default     = {}
}

# ---------------------------------------------------------------- network
variable "address_space" {
  description = "Address spaces for the hub and the two spokes."
  type = object({
    hub        = string
    app_spoke  = string
    data_spoke = string
  })
  default = {
    hub        = "10.40.0.0/22"
    app_spoke  = "10.41.0.0/20"
    data_spoke = "10.42.0.0/20"
  }
}

variable "enable_bastion" {
  description = "Deploy Azure Bastion in the hub for operator access."
  type        = bool
  default     = false
}

variable "deployer_ip_ranges" {
  description = <<-EOT
    Public IP ranges (CIDR) allowed through the Key Vault firewall when the vault is first created, so Terraform can
    write the secrets. Later runs open the firewall for their own runner IP (infra/scripts/kv-firewall.sh).
    Use self-hosted runners inside the VNet to remove this.
  EOT
  type        = list(string)
  default     = []
}

# ---------------------------------------------------------------- platform options
variable "enable_apim" {
  description = "Deploy API Management (internal VNet mode) between the portal and the APIs."
  type        = bool
  default     = true
}

variable "apim_sku" {
  description = "API Management SKU (Developer_1 for dev, Premium_1 for prod VNet injection with SLA)."
  type        = string
  default     = "Developer_1"
}

variable "apim_publisher_email" {
  description = "Publisher email for API Management notifications."
  type        = string
  default     = "platform-team@example.com"
}

variable "enable_front_door" {
  description = "Deploy Front Door Premium + WAF with Private Link to the Container Apps environment."
  type        = bool
  default     = true
}

variable "acr_public_network_access" {
  description = "Allow the registry's public endpoint (needed for GitHub-hosted runners to push images)."
  type        = bool
  default     = true
}

variable "sql_sku" {
  description = "Azure SQL Database SKU."
  type        = string
  default     = "GP_S_Gen5_2"
}

variable "sql_entra_admin" {
  description = "Microsoft Entra admin for Azure SQL (a group is recommended). Defaults to the deploying identity."
  type = object({
    login_username = string
    object_id      = string
  })
  default = null
}

variable "redis_sku" {
  description = "Azure Managed Redis SKU."
  type        = string
  default     = "Balanced_B0"
}

variable "eventhubs_capacity" {
  description = "Event Hubs Standard throughput units (design peak: 2,000 events/s, tested at 2x)."
  type        = number
  default     = 1
}

variable "eventhubs_max_throughput_units" {
  description = "Auto-inflate ceiling for Event Hubs throughput units."
  type        = number
  default     = 4
}

# ---------------------------------------------------------------- applications
variable "auth_mode" {
  description = "Portal/API sign-in: entra (Microsoft Entra ID) or dev (persona picker; never expose publicly)."
  type        = string
  default     = "entra"
  validation {
    condition     = contains(["entra", "dev"], var.auth_mode)
    error_message = "auth_mode must be entra or dev."
  }
}

variable "create_app_registrations" {
  description = "Create the Entra ID app registrations for the API and the portal (needs Graph permission)."
  type        = bool
  default     = true
}

variable "existing_app_registrations" {
  description = "Use existing app registrations instead of creating them (when create_app_registrations = false)."
  type = object({
    api_audience  = string
    spa_client_id = string
  })
  default = null
}

variable "container_images" {
  description = <<-EOT
    Initial images per app. CI/CD (deploy-apps workflow) replaces them; Terraform ignores later image changes.
  EOT
  type        = map(string)
  default     = {}
}

variable "enable_simulator" {
  description = "Run the synthetic data simulator (dev and test use synthetic data per the design)."
  type        = bool
  default     = true
}

variable "simulator_settings" {
  description = "Simulator volume settings."
  type = object({
    stores            = number
    products          = number
    suppliers         = number
    customers         = number
    events_per_second = number
    history_days      = number
  })
  default = {
    stores            = 50
    products          = 2000
    suppliers         = 40
    customers         = 20000
    events_per_second = 20
    history_days      = 400
  }
}

variable "enable_alert_notifier" {
  description = "Run the stock alert notifier. Needs SMTP settings (e.g. Azure Communication Services Email)."
  type        = bool
  default     = false
}

variable "smtp" {
  description = "SMTP relay for alert emails. The password is stored in Key Vault."
  type = object({
    host     = string
    port     = number
    secure   = bool
    user     = string
    password = string
    from     = string
  })
  default   = null
  sensitive = true
}

variable "dbt_schedule" {
  description = "Cron schedule (UTC) for the dbt build job."
  type        = string
  default     = "*/15 * * * *"
}

# ---------------------------------------------------------------- data platform
variable "databricks_sku" {
  description = "Databricks workspace SKU (premium is needed for Unity Catalog)."
  type        = string
  default     = "premium"
}

variable "landing_copy_interval_minutes" {
  description = "How often Data Factory copies landing files from the simulator share into the lake."
  type        = number
  default     = 15
}

# ---------------------------------------------------------------- cost
variable "monthly_budget" {
  description = "Monthly budget (in the billing currency) per resource group; 0 disables budgets."
  type        = number
  default     = 0
}

variable "budget_contact_emails" {
  description = "Recipients of budget alerts."
  type        = list(string)
  default     = []
}

variable "portal_users" {
  description = <<-EOT
    Portal users and their access (written to ops.user_scope by the db-migrate job; production syncs Entra ID groups).
    role: EXECUTIVE | REGIONAL_MANAGER | STORE_MANAGER | MERCHANDISER | MARKETING_ANALYST | SUPPLY_CHAIN_PLANNER | ADMIN
    scope_type: ALL (scope_value "*") | REGION (e.g. "NSW") | STORE (location id, e.g. "101")
  EOT
  type = list(object({
    upn         = string
    name        = string
    role        = string
    scope_type  = string
    scope_value = string
  }))
  default = []
  validation {
    condition = alltrue([for u in var.portal_users : contains(
      ["EXECUTIVE", "REGIONAL_MANAGER", "STORE_MANAGER", "MERCHANDISER", "MARKETING_ANALYST", "SUPPLY_CHAIN_PLANNER", "ADMIN"], u.role)
    && contains(["ALL", "REGION", "STORE"], u.scope_type)])
    error_message = "Each portal user needs a valid role and scope_type (ALL, REGION or STORE)."
  }
}
