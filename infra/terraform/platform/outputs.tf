# Consumed by the deploy-apps workflow (terraform output -json) and by ../databricks.

output "environment" {
  value = var.environment
}

output "location" {
  value = var.location
}

output "resource_groups" {
  value = { for k, rg in azurerm_resource_group.rg : k => rg.name }
}

output "acr_name" {
  value = azurerm_container_registry.main.name
}

output "acr_login_server" {
  value = azurerm_container_registry.main.login_server
}

output "key_vault_name" {
  value = azurerm_key_vault.main.name
}

output "key_vault_id" {
  value = azurerm_key_vault.main.id
}

output "container_apps" {
  description = "Container app names by role (null when disabled)."
  value = {
    api       = azurerm_container_app.api.name
    web       = azurerm_container_app.web.name
    notifier  = try(azurerm_container_app.notifier[0].name, null)
    simulator = try(azurerm_container_app.simulator[0].name, null)
  }
}

output "container_app_jobs" {
  value = {
    dbt       = azurerm_container_app_job.dbt.name
    dbmigrate = azurerm_container_app_job.db_migrate.name
  }
}

output "container_app_environment_id" {
  value = azurerm_container_app_environment.main.id
}

output "portal_url" {
  value = local.portal_url
}

output "sql_server_fqdn" {
  value = azurerm_mssql_server.main.fully_qualified_domain_name
}

output "sql_database_name" {
  value = azurerm_mssql_database.main.name
}

output "kafka_bootstrap" {
  value = local.kafka_bootstrap
}

output "lake" {
  value = {
    storage_account_name = azurerm_storage_account.lake.name
    storage_account_id   = azurerm_storage_account.lake.id
    lake_url             = "abfss://lake@${azurerm_storage_account.lake.name}.dfs.core.windows.net/"
    landing_url          = "abfss://landing@${azurerm_storage_account.lake.name}.dfs.core.windows.net/"
    catalog_url          = "abfss://catalog@${azurerm_storage_account.lake.name}.dfs.core.windows.net/"
    lake_dir             = local.lake_dir
  }
}

output "files_storage_account_id" {
  value = azurerm_storage_account.files.id
}

output "databricks" {
  value = {
    workspace_url       = "https://${azurerm_databricks_workspace.main.workspace_url}"
    workspace_id        = azurerm_databricks_workspace.main.id
    access_connector_id = azurerm_databricks_access_connector.main.id
  }
}

output "data_factory_name" {
  value = azurerm_data_factory.main.name
}

output "entra" {
  value = {
    tenant_id     = local.entra.tenant_id
    api_audience  = local.entra.api_audience
    spa_client_id = local.entra.spa_client_id
  }
}

output "app_identity_client_id" {
  value = azurerm_user_assigned_identity.apps.client_id
}
