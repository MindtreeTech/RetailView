# Monitoring, identities, Key Vault and container registry (design sections 10 and 11).

# ---------------------------------------------------------------- monitoring
resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-${local.name}"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["shared"].name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  tags                = local.tags
}

resource "azurerm_application_insights" "main" {
  name                = "appi-${local.name}"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["shared"].name
  workspace_id        = azurerm_log_analytics_workspace.main.id
  application_type    = "web"
  tags                = local.tags
}

# ---------------------------------------------------------------- identities
# One user-assigned identity for the container apps and jobs (pull images, read secrets, use storage).
# Production: split per app for least privilege.
resource "azurerm_user_assigned_identity" "apps" {
  name                = "id-${local.name}-apps"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["shared"].name
  tags                = local.tags
}

# ---------------------------------------------------------------- Key Vault
resource "azurerm_key_vault" "main" {
  name                          = "kv-${local.compact}"
  location                      = var.location
  resource_group_name           = azurerm_resource_group.rg["shared"].name
  tenant_id                     = data.azurerm_client_config.current.tenant_id
  sku_name                      = "standard"
  rbac_authorization_enabled    = true
  purge_protection_enabled      = var.environment == "prod"
  soft_delete_retention_days    = 7
  public_network_access_enabled = true # firewall below: deny all except the deployment runner
  tags                          = local.tags

  network_acls {
    default_action = "Deny"
    bypass         = "AzureServices"
    ip_rules       = var.deployer_ip_ranges
  }

  lifecycle {
    # The workflows add the runner IP before each run and remove it afterwards (infra/scripts/kv-firewall.sh).
    ignore_changes = [network_acls[0].ip_rules]
  }
}

resource "azurerm_role_assignment" "kv_deployer" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_role_assignment" "kv_apps" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
  principal_type       = "ServicePrincipal"
}

# RBAC changes take a short while to reach the Key Vault data plane.
resource "time_sleep" "kv_rbac" {
  depends_on      = [azurerm_role_assignment.kv_deployer]
  create_duration = "60s"
}

resource "random_password" "secret" {
  for_each         = toset(["sql-admin", "sql-api", "sql-pipeline", "sql-dbt", "sql-notifier"])
  length           = 28
  min_lower        = 2
  min_upper        = 2
  min_numeric      = 2
  min_special      = 2
  override_special = "!#%*-_=+?" # safe in connection strings and sqlcmd variables
}

resource "random_password" "token" {
  for_each = toset(["jwt-dev-secret", "tokenisation-key"])
  length   = 48
  special  = false
}

locals {
  secrets = merge(
    {
      "sql-admin-password"        = random_password.secret["sql-admin"].result
      "sql-api-password"          = random_password.secret["sql-api"].result
      "sql-pipeline-password"     = random_password.secret["sql-pipeline"].result
      "sql-dbt-password"          = random_password.secret["sql-dbt"].result
      "sql-notifier-password"     = random_password.secret["sql-notifier"].result
      "jwt-dev-secret"            = random_password.token["jwt-dev-secret"].result
      "tokenisation-key"          = random_password.token["tokenisation-key"].result
      "redis-url"                 = "rediss://:${urlencode(azurerm_managed_redis.main.default_database[0].primary_access_key)}@${azurerm_managed_redis.main.hostname}:${azurerm_managed_redis.main.default_database[0].port}"
      "eventhubs-send-connection" = azurerm_eventhub_namespace_authorization_rule.rule["simulator-send"].primary_connection_string
      # Databricks Runtime shades the Kafka client classes.
      "eventhubs-kafka-jaas" = "kafkashaded.org.apache.kafka.common.security.plain.PlainLoginModule required username=\"$ConnectionString\" password=\"${azurerm_eventhub_namespace_authorization_rule.rule["pipelines-listen"].primary_connection_string}\";"
    },
    var.enable_alert_notifier ? { "smtp-password" = try(var.smtp.password, "") } : {}
  )
  secret_names = concat([
    "sql-admin-password", "sql-api-password", "sql-pipeline-password", "sql-dbt-password", "sql-notifier-password",
    "jwt-dev-secret", "tokenisation-key", "redis-url", "eventhubs-send-connection", "eventhubs-kafka-jaas",
  ], var.enable_alert_notifier ? ["smtp-password"] : [])
}

resource "azurerm_key_vault_secret" "secret" {
  for_each     = toset(local.secret_names)
  name         = each.key
  value        = local.secrets[each.key]
  key_vault_id = azurerm_key_vault.main.id
  content_type = "text/plain"
  depends_on   = [time_sleep.kv_rbac]
}

# ---------------------------------------------------------------- container registry
resource "azurerm_container_registry" "main" {
  name                          = "acr${local.compact}"
  location                      = var.location
  resource_group_name           = azurerm_resource_group.rg["shared"].name
  sku                           = "Premium"
  admin_enabled                 = false
  public_network_access_enabled = var.acr_public_network_access
  network_rule_bypass_option    = "AzureServices"
  retention_policy_in_days      = 7
  tags                          = local.tags
}

resource "azurerm_role_assignment" "acr_pull" {
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "acr_push" {
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPush"
  principal_id         = data.azurerm_client_config.current.object_id
}

# ---------------------------------------------------------------- private endpoints (all PaaS services)
locals {
  private_endpoints = {
    keyvault   = { id = azurerm_key_vault.main.id, subresource = "vault", subnet = "app_pe", zone = "keyvault" }
    acr        = { id = azurerm_container_registry.main.id, subresource = "registry", subnet = "app_pe", zone = "acr" }
    sql        = { id = azurerm_mssql_server.main.id, subresource = "sqlServer", subnet = "app_pe", zone = "sql" }
    redis      = { id = azurerm_managed_redis.main.id, subresource = "redisEnterprise", subnet = "app_pe", zone = "redis" }
    files-file = { id = azurerm_storage_account.files.id, subresource = "file", subnet = "app_pe", zone = "file" }
    files-blob = { id = azurerm_storage_account.files.id, subresource = "blob", subnet = "app_pe", zone = "blob" }
    lake-dfs   = { id = azurerm_storage_account.lake.id, subresource = "dfs", subnet = "data_pe", zone = "dfs" }
    lake-blob  = { id = azurerm_storage_account.lake.id, subresource = "blob", subnet = "data_pe", zone = "blob" }
    eventhubs  = { id = azurerm_eventhub_namespace.main.id, subresource = "namespace", subnet = "data_pe", zone = "eventhubs" }
  }
}

resource "azurerm_private_endpoint" "pe" {
  for_each            = local.private_endpoints
  name                = "pe-${local.name}-${each.key}"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["network"].name
  subnet_id           = azurerm_subnet.subnet[each.value.subnet].id
  tags                = local.tags

  private_service_connection {
    name                           = "psc-${each.key}"
    private_connection_resource_id = each.value.id
    subresource_names              = [each.value.subresource]
    is_manual_connection           = false
  }

  private_dns_zone_group {
    name                 = "default"
    private_dns_zone_ids = [azurerm_private_dns_zone.zone[each.value.zone].id]
  }
}
