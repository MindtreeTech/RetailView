# Data services: Azure SQL (read models + marts), Managed Redis, Event Hubs, ADLS Gen2, Databricks, Data Factory.

# ---------------------------------------------------------------- Azure SQL
resource "azurerm_mssql_server" "main" {
  name                          = "sql-${local.compact}"
  location                      = var.location
  resource_group_name           = azurerm_resource_group.rg["data"].name
  version                       = "12.0"
  administrator_login           = "rvsqladmin"
  administrator_login_password  = random_password.secret["sql-admin"].result
  minimum_tls_version           = "1.2"
  public_network_access_enabled = false
  tags                          = local.tags

  azuread_administrator {
    login_username = local.sql_entra_admin.login_username
    object_id      = local.sql_entra_admin.object_id
    # SQL authentication stays on for the contained service users (rv_api, rv_pipeline, rv_dbt, rv_notifier).
    azuread_authentication_only = false
  }

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_mssql_database" "main" {
  name                        = "RetailView"
  server_id                   = azurerm_mssql_server.main.id
  sku_name                    = var.sql_sku
  max_size_gb                 = 32
  auto_pause_delay_in_minutes = startswith(var.sql_sku, "GP_S_") ? 60 : null
  min_capacity                = startswith(var.sql_sku, "GP_S_") ? 0.5 : null
  zone_redundant              = false
  storage_account_type        = var.environment == "prod" ? "Geo" : "Local"
  tags                        = local.tags

  short_term_retention_policy {
    retention_days = 7
  }
}

resource "azurerm_mssql_server_extended_auditing_policy" "main" {
  server_id              = azurerm_mssql_server.main.id
  log_monitoring_enabled = true
}

resource "azurerm_monitor_diagnostic_setting" "sql_audit" {
  # Server audit events go to Log Analytics (and on to Sentinel) through the master database.
  name                       = "audit-to-log-analytics"
  target_resource_id         = "${azurerm_mssql_server.main.id}/databases/master"
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id

  enabled_log {
    category = "SQLSecurityAuditEvents"
  }

  depends_on = [azurerm_mssql_server_extended_auditing_policy.main]
}

# ---------------------------------------------------------------- Azure Managed Redis
resource "azurerm_managed_redis" "main" {
  name                      = "redis-${local.compact}"
  location                  = var.location
  resource_group_name       = azurerm_resource_group.rg["data"].name
  sku_name                  = var.redis_sku
  high_availability_enabled = var.environment == "prod"
  public_network_access     = "Disabled"
  tags                      = local.tags

  default_database {
    access_keys_authentication_enabled = true
    client_protocol                    = "Encrypted"
    clustering_policy                  = "EnterpriseCluster" # the API uses a non-cluster-aware client
    eviction_policy                    = "VolatileLRU"
  }
}

# ---------------------------------------------------------------- Event Hubs (Kafka endpoint)
resource "azurerm_eventhub_namespace" "main" {
  name                          = "evhns-${local.compact}"
  location                      = var.location
  resource_group_name           = azurerm_resource_group.rg["data"].name
  sku                           = "Standard"
  capacity                      = var.eventhubs_capacity
  auto_inflate_enabled          = true
  maximum_throughput_units      = var.eventhubs_max_throughput_units
  minimum_tls_version           = "1.2"
  public_network_access_enabled = false
  local_authentication_enabled  = true # Kafka SASL PLAIN uses SAS connection strings
  tags                          = local.tags
}

resource "azurerm_eventhub" "topic" {
  for_each          = { "pos-sales" = 6, "stock-movements" = 6, "store-traffic" = 2 }
  name              = each.key
  namespace_id      = azurerm_eventhub_namespace.main.id
  partition_count   = each.value
  message_retention = 3
}

resource "azurerm_eventhub_namespace_authorization_rule" "rule" {
  for_each            = { "simulator-send" = "send", "pipelines-listen" = "listen" }
  name                = each.key
  namespace_name      = azurerm_eventhub_namespace.main.name
  resource_group_name = azurerm_resource_group.rg["data"].name
  send                = each.value == "send"
  listen              = each.value == "listen"
  manage              = false
}

# ---------------------------------------------------------------- ADLS Gen2 lake
resource "azurerm_storage_account" "lake" {
  name                            = "st${local.compact}lake"
  location                        = var.location
  resource_group_name             = azurerm_resource_group.rg["data"].name
  account_kind                    = "StorageV2"
  account_tier                    = "Standard"
  account_replication_type        = var.environment == "prod" ? "ZRS" : "LRS"
  is_hns_enabled                  = true
  min_tls_version                 = "TLS1_2"
  shared_access_key_enabled       = false # identity-based access only (Unity Catalog, Data Factory)
  default_to_oauth_authentication = true
  allow_nested_items_to_be_public = false
  public_network_access           = "Enabled" # firewall below; data traffic uses private endpoints
  tags                            = local.tags

  network_rules {
    default_action = "Deny"
    bypass         = ["AzureServices"]

    # Unity Catalog reaches the lake through the Databricks access connector.
    private_link_access {
      endpoint_resource_id = azurerm_databricks_access_connector.main.id
    }
  }

  blob_properties {
    delete_retention_policy {
      days = 7
    }
    container_delete_retention_policy {
      days = 7
    }
  }
}

resource "azurerm_storage_container" "lake" {
  for_each              = toset(["lake", "landing", "catalog"])
  name                  = each.key
  storage_account_id    = azurerm_storage_account.lake.id
  container_access_type = "private"
}

# ---------------------------------------------------------------- Azure Files (simulator landing share) + Functions host storage
resource "azurerm_storage_account" "files" {
  name                            = "st${local.compact}files"
  location                        = var.location
  resource_group_name             = azurerm_resource_group.rg["data"].name
  account_kind                    = "StorageV2"
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  shared_access_key_enabled       = true # Container Apps mounts Azure Files with the account key
  allow_nested_items_to_be_public = false
  public_network_access           = "Enabled"
  tags                            = local.tags

  network_rules {
    default_action = "Deny"
    bypass         = ["AzureServices"]
  }
}

resource "azurerm_storage_share" "files" {
  for_each           = { landing = 100, simstate = 10 }
  name               = each.key
  storage_account_id = azurerm_storage_account.files.id
  quota              = each.value
}

resource "azurerm_role_assignment" "files_apps" {
  # Functions host storage (identity-based AzureWebJobsStorage) for the alert notifier.
  for_each             = toset(["Storage Blob Data Owner", "Storage Queue Data Contributor"])
  scope                = azurerm_storage_account.files.id
  role_definition_name = each.key
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
  principal_type       = "ServicePrincipal"
}

# ---------------------------------------------------------------- Databricks (VNet-injected, no public IP)
resource "azurerm_databricks_access_connector" "main" {
  name                = "dbac-${local.name}"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["data"].name
  tags                = local.tags

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_role_assignment" "lake_access_connector" {
  scope                = azurerm_storage_account.lake.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_databricks_access_connector.main.identity[0].principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_databricks_workspace" "main" {
  name                                  = "dbw-${local.name}"
  location                              = var.location
  resource_group_name                   = azurerm_resource_group.rg["data"].name
  sku                                   = var.databricks_sku
  managed_resource_group_name           = "rg-${local.name}-dbw-managed"
  public_network_access_enabled         = true # workspace UI/API; clusters have no public IPs
  network_security_group_rules_required = "AllRules"
  tags                                  = local.tags

  custom_parameters {
    no_public_ip                                         = true
    virtual_network_id                                   = azurerm_virtual_network.vnet["data"].id
    public_subnet_name                                   = azurerm_subnet.subnet["dbw_host"].name
    private_subnet_name                                  = azurerm_subnet.subnet["dbw_container"].name
    public_subnet_network_security_group_association_id  = azurerm_subnet_network_security_group_association.nsg["dbw_host"].id
    private_subnet_network_security_group_association_id = azurerm_subnet_network_security_group_association.nsg["dbw_container"].id
  }

  depends_on = [azurerm_subnet_nat_gateway_association.data]
}

# ---------------------------------------------------------------- Data Factory (landing copy)
resource "azurerm_data_factory" "main" {
  name                            = "adf-${local.compact}"
  location                        = var.location
  resource_group_name             = azurerm_resource_group.rg["data"].name
  managed_virtual_network_enabled = true
  public_network_enabled          = true # authoring UI; data movement runs in the managed VNet
  tags                            = local.tags

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_role_assignment" "lake_adf" {
  scope                = azurerm_storage_account.lake.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_data_factory.main.identity[0].principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_data_factory_integration_runtime_azure" "managed_vnet" {
  name                    = "ir-managed-vnet"
  data_factory_id         = azurerm_data_factory.main.id
  location                = var.location
  virtual_network_enabled = true
  time_to_live_min        = 10
}

# Managed private endpoints are created "pending"; the infra workflow approves them on the storage accounts.
resource "azurerm_data_factory_managed_private_endpoint" "mpe" {
  for_each = {
    lake-dfs   = { id = azurerm_storage_account.lake.id, subresource = "dfs" }
    files-file = { id = azurerm_storage_account.files.id, subresource = "file" }
  }
  name               = "mpe-${each.key}"
  data_factory_id    = azurerm_data_factory.main.id
  target_resource_id = each.value.id
  subresource_name   = each.value.subresource
}

resource "azurerm_data_factory_linked_service_azure_file_storage" "landing" {
  name                     = "ls_landing_share"
  data_factory_id          = azurerm_data_factory.main.id
  connection_string        = azurerm_storage_account.files.primary_connection_string
  file_share               = azurerm_storage_share.files["landing"].name
  integration_runtime_name = azurerm_data_factory_integration_runtime_azure.managed_vnet.name
}

resource "azurerm_data_factory_linked_service_data_lake_storage_gen2" "lake" {
  name                     = "ls_lake"
  data_factory_id          = azurerm_data_factory.main.id
  url                      = azurerm_storage_account.lake.primary_dfs_endpoint
  use_managed_identity     = true
  integration_runtime_name = azurerm_data_factory_integration_runtime_azure.managed_vnet.name
}

resource "azurerm_data_factory_custom_dataset" "share" {
  name            = "ds_landing_share"
  data_factory_id = azurerm_data_factory.main.id
  type            = "Binary"
  linked_service {
    name = azurerm_data_factory_linked_service_azure_file_storage.landing.name
  }
  type_properties_json = jsonencode({
    location = { type = "AzureFileStorageLocation" }
  })
}

resource "azurerm_data_factory_custom_dataset" "lake" {
  name            = "ds_landing_lake"
  data_factory_id = azurerm_data_factory.main.id
  type            = "Binary"
  linked_service {
    name = azurerm_data_factory_linked_service_data_lake_storage_gen2.lake.name
  }
  type_properties_json = jsonencode({
    location = { type = "AzureBlobFSLocation", fileSystem = "landing", folderPath = "files" }
  })
}

resource "azurerm_data_factory_pipeline" "copy_landing" {
  name            = "pl_copy_landing"
  data_factory_id = azurerm_data_factory.main.id
  description     = "Moves completed simulator/source files (csv, jsonl) from the landing share into the lake landing volume."
  concurrency     = 1
  activities_json = jsonencode([for ext in ["csv", "jsonl"] : {
    name    = "Copy_${ext}"
    type    = "Copy"
    policy  = { timeout = "0.01:00:00", retry = 2, retryIntervalInSeconds = 60 }
    inputs  = [{ referenceName = azurerm_data_factory_custom_dataset.share.name, type = "DatasetReference" }]
    outputs = [{ referenceName = azurerm_data_factory_custom_dataset.lake.name, type = "DatasetReference" }]
    typeProperties = {
      source = {
        type = "BinarySource"
        storeSettings = {
          type                       = "AzureFileStorageReadSettings"
          recursive                  = true
          wildcardFileName           = "*.${ext}" # .tmp files (still being written) are skipped
          deleteFilesAfterCompletion = true
        }
        formatSettings = { type = "BinaryReadSettings" }
      }
      sink = {
        type          = "BinarySink"
        storeSettings = { type = "AzureBlobFSWriteSettings", copyBehavior = "PreserveHierarchy" }
      }
    }
  }])
}

resource "azurerm_data_factory_trigger_schedule" "copy_landing" {
  name            = "tr_copy_landing"
  data_factory_id = azurerm_data_factory.main.id
  pipeline_name   = azurerm_data_factory_pipeline.copy_landing.name
  frequency       = "Minute"
  interval        = var.landing_copy_interval_minutes
  activated       = true
}
