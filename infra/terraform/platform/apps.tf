# Container Apps (design: "Container Apps: Node.js, NestJS"), Functions host, simulator and jobs.
# Images start as a placeholder; .github/workflows/deploy-apps.yml sets the real images on every release.

resource "azurerm_container_app_environment" "main" {
  name                               = "cae-${local.name}"
  location                           = var.location
  resource_group_name                = azurerm_resource_group.rg["app"].name
  log_analytics_workspace_id         = azurerm_log_analytics_workspace.main.id
  infrastructure_subnet_id           = azurerm_subnet.subnet["aca"].id
  infrastructure_resource_group_name = "rg-${local.name}-aca-managed"
  internal_load_balancer_enabled     = true
  public_network_access              = "Disabled" # reached only through Front Door Private Link and the VNet
  zone_redundancy_enabled            = false
  tags                               = local.tags

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
}

# Private DNS for the internal environment domain (APIM and peered VNets resolve app FQDNs).
resource "azurerm_private_dns_zone" "aca" {
  name                = azurerm_container_app_environment.main.default_domain
  resource_group_name = azurerm_resource_group.rg["network"].name
  tags                = local.tags
}

resource "azurerm_private_dns_a_record" "aca" {
  for_each            = toset(["*", "@"])
  name                = each.key
  private_dns_zone_id = azurerm_private_dns_zone.aca.id
  ttl                 = 300
  records             = [azurerm_container_app_environment.main.static_ip_address]
}

resource "azurerm_private_dns_zone_virtual_network_link" "aca" {
  for_each            = azurerm_virtual_network.vnet
  name                = "link-${each.key}"
  private_dns_zone_id = azurerm_private_dns_zone.aca.id
  virtual_network_id  = each.value.id
}

resource "azurerm_container_app_environment_storage" "share" {
  for_each                     = azurerm_storage_share.files
  name                         = each.key
  container_app_environment_id = azurerm_container_app_environment.main.id
  account_name                 = azurerm_storage_account.files.name
  share_name                   = each.value.name
  access_key                   = azurerm_storage_account.files.primary_access_key
  access_mode                  = "ReadWrite"
}

locals {
  db_env = {
    RV_DB_HOST                     = azurerm_mssql_server.main.fully_qualified_domain_name
    RV_DB_PORT                     = "1433"
    RV_DB_NAME                     = azurerm_mssql_database.main.name
    RV_DB_ENCRYPT                  = "true"
    RV_DB_TRUST_SERVER_CERTIFICATE = "false"
  }

  entra = var.create_app_registrations ? {
    tenant_id     = data.azurerm_client_config.current.tenant_id
    api_audience  = one(azuread_application.api[0].identifier_uris)
    spa_client_id = azuread_application.spa[0].client_id
    } : {
    tenant_id     = data.azurerm_client_config.current.tenant_id
    api_audience  = try(var.existing_app_registrations.api_audience, "")
    spa_client_id = try(var.existing_app_registrations.spa_client_id, "")
  }

  # Built from the environment domain (not the app resources) to avoid a dependency cycle
  # web -> api -> app registration -> portal URL -> web.
  portal_url   = var.enable_front_door ? "https://${azurerm_cdn_frontdoor_endpoint.main[0].host_name}" : "https://ca-${local.name}-web.${azurerm_container_app_environment.main.default_domain}"
  api_upstream = var.enable_apim ? azurerm_api_management.main[0].gateway_url : "https://${azurerm_container_app.api.ingress[0].fqdn}"
}

# ---------------------------------------------------------------- API (NestJS)
resource "azurerm_container_app" "api" {
  name                         = "ca-${local.name}-api"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.rg["app"].name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  dynamic "secret" {
    for_each = toset(["sql-api-password", "redis-url", "jwt-dev-secret"])
    content {
      name                = secret.key
      identity            = azurerm_user_assigned_identity.apps.id
      key_vault_secret_id = azurerm_key_vault_secret.secret[secret.key].versionless_id
    }
  }

  ingress {
    external_enabled = true # VNet-visible (the environment itself is internal)
    target_port      = 3000
    transport        = "auto"
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = 1
    max_replicas = 5

    http_scale_rule {
      name                = "http"
      concurrent_requests = "50"
    }

    container {
      name   = "api"
      image  = local.images.api
      cpu    = 0.5
      memory = "1Gi"

      dynamic "env" {
        for_each = merge(local.db_env, {
          PORT                                  = "3000"
          RV_API_DB_USER                        = "rv_api"
          CACHE_TTL_SECONDS                     = "60"
          AUTH_MODE                             = var.auth_mode
          ENTRA_TENANT_ID                       = local.entra.tenant_id
          ENTRA_API_AUDIENCE                    = local.entra.api_audience
          ENTRA_CLIENT_ID                       = local.entra.spa_client_id
          APPLICATIONINSIGHTS_CONNECTION_STRING = azurerm_application_insights.main.connection_string
        })
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name        = "RV_API_DB_PASSWORD"
        secret_name = "sql-api-password"
      }
      env {
        name        = "REDIS_URL"
        secret_name = "redis-url"
      }
      env {
        name        = "JWT_DEV_SECRET"
        secret_name = "jwt-dev-secret"
      }

      liveness_probe {
        transport = "HTTP"
        port      = 3000
        path      = "/api/health"
      }
      readiness_probe {
        transport = "HTTP"
        port      = 3000
        path      = "/api/health/ready"
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [azurerm_role_assignment.kv_apps, azurerm_role_assignment.acr_pull, azurerm_private_endpoint.pe]
}

# ---------------------------------------------------------------- Portal (Angular on nginx)
resource "azurerm_container_app" "web" {
  name                         = "ca-${local.name}-web"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.rg["app"].name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  ingress {
    external_enabled = true
    target_port      = 80
    transport        = "auto"
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = 1
    max_replicas = 3

    container {
      name   = "web"
      image  = local.images.web
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "API_UPSTREAM"
        value = local.api_upstream
      }

      liveness_probe {
        transport = "HTTP"
        port      = 80
        path      = "/healthz"
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [azurerm_role_assignment.acr_pull]
}

# ---------------------------------------------------------------- Alert notifier (Azure Functions host in Container Apps)
resource "azurerm_container_app" "notifier" {
  count                        = var.enable_alert_notifier ? 1 : 0
  name                         = "ca-${local.name}-notifier"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.rg["app"].name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  dynamic "secret" {
    for_each = toset(["sql-notifier-password", "smtp-password"])
    content {
      name                = secret.key
      identity            = azurerm_user_assigned_identity.apps.id
      key_vault_secret_id = azurerm_key_vault_secret.secret[secret.key].versionless_id
    }
  }

  template {
    min_replicas = 1 # timer trigger: keep one host running
    max_replicas = 1

    container {
      name   = "notifier"
      image  = local.images.notifier
      cpu    = 0.25
      memory = "0.5Gi"

      dynamic "env" {
        for_each = merge(local.db_env, {
          FUNCTIONS_WORKER_RUNTIME              = "node"
          AzureWebJobsStorage__accountName      = azurerm_storage_account.files.name
          AzureWebJobsStorage__credential       = "managedidentity"
          AzureWebJobsStorage__clientId         = azurerm_user_assigned_identity.apps.client_id
          APPLICATIONINSIGHTS_CONNECTION_STRING = azurerm_application_insights.main.connection_string
          RV_NOTIFIER_DB_USER                   = "rv_notifier"
          SMTP_HOST                             = try(var.smtp.host, "")
          SMTP_PORT                             = tostring(try(var.smtp.port, 587))
          SMTP_SECURE                           = tostring(try(var.smtp.secure, false))
          SMTP_USER                             = try(var.smtp.user, "")
          NOTIFY_FROM                           = try(var.smtp.from, "")
          NOTIFY_SCHEDULE                       = "0 */1 * * * *"
          PORTAL_URL                            = local.portal_url
        })
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name        = "RV_NOTIFIER_DB_PASSWORD"
        secret_name = "sql-notifier-password"
      }
      env {
        name        = "SMTP_PASSWORD"
        secret_name = "smtp-password"
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [azurerm_role_assignment.kv_apps, azurerm_role_assignment.acr_pull, azurerm_role_assignment.files_apps]
}

# ---------------------------------------------------------------- Simulator (synthetic sources for dev/test)
resource "azurerm_container_app" "simulator" {
  count                        = var.enable_simulator ? 1 : 0
  name                         = "ca-${local.name}-simulator"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.rg["app"].name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  secret {
    name                = "eventhubs-send-connection"
    identity            = azurerm_user_assigned_identity.apps.id
    key_vault_secret_id = azurerm_key_vault_secret.secret["eventhubs-send-connection"].versionless_id
  }

  template {
    min_replicas = 1
    max_replicas = 1

    dynamic "volume" {
      for_each = azurerm_container_app_environment_storage.share
      content {
        name          = volume.key
        storage_type  = "AzureFile"
        storage_name  = volume.value.name
        mount_options = "dir_mode=0777,file_mode=0777,uid=1000,gid=1000,mfsymlinks,nobrl"
      }
    }

    container {
      name   = "simulator"
      image  = local.images.simulator
      cpu    = 1
      memory = "2Gi"

      volume_mounts {
        name = "landing"
        path = "/data/landing"
      }
      volume_mounts {
        name = "simstate"
        path = "/data/simstate"
      }

      dynamic "env" {
        for_each = {
          KAFKA_BOOTSTRAP       = local.kafka_bootstrap
          KAFKA_SASL_USERNAME   = "$ConnectionString"
          LANDING_DIR           = "/data/landing"
          SIM_STATE_DIR         = "/data/simstate"
          SIM_STORES            = tostring(var.simulator_settings.stores)
          SIM_PRODUCTS          = tostring(var.simulator_settings.products)
          SIM_SUPPLIERS         = tostring(var.simulator_settings.suppliers)
          SIM_CUSTOMERS         = tostring(var.simulator_settings.customers)
          SIM_EVENTS_PER_SECOND = tostring(var.simulator_settings.events_per_second)
          SIM_HISTORY_DAYS      = tostring(var.simulator_settings.history_days)
        }
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name        = "KAFKA_SASL_PASSWORD"
        secret_name = "eventhubs-send-connection"
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [azurerm_role_assignment.kv_apps, azurerm_role_assignment.acr_pull, azurerm_private_endpoint.pe]
}

# ---------------------------------------------------------------- Jobs: dbt build (scheduled) and database migration (manual)
resource "azurerm_container_app_job" "dbt" {
  name                         = "caj-${local.name}-dbt"
  location                     = var.location
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.rg["app"].name
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 1800
  replica_retry_limit          = 1
  tags                         = local.tags

  schedule_trigger_config {
    cron_expression          = var.dbt_schedule
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  secret {
    name                = "sql-dbt-password"
    identity            = azurerm_user_assigned_identity.apps.id
    key_vault_secret_id = azurerm_key_vault_secret.secret["sql-dbt-password"].versionless_id
  }

  template {
    container {
      name   = "dbt"
      image  = local.images.dbt
      cpu    = 1
      memory = "2Gi"

      dynamic "env" {
        for_each = merge(local.db_env, {
          DBT_TARGET     = "azure_sql"
          DBT_RUN_ONCE   = "1"
          RV_DBT_DB_USER = "rv_dbt"
        })
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name        = "RV_DBT_DB_PASSWORD"
        secret_name = "sql-dbt-password"
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [azurerm_role_assignment.kv_apps, azurerm_role_assignment.acr_pull]
}

resource "azurerm_container_app_job" "db_migrate" {
  name                         = "caj-${local.name}-dbmigrate"
  location                     = var.location
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.rg["app"].name
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 1200
  replica_retry_limit          = 0
  tags                         = local.tags

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  dynamic "secret" {
    for_each = toset(["sql-admin-password", "sql-api-password", "sql-pipeline-password", "sql-dbt-password", "sql-notifier-password"])
    content {
      name                = secret.key
      identity            = azurerm_user_assigned_identity.apps.id
      key_vault_secret_id = azurerm_key_vault_secret.secret[secret.key].versionless_id
    }
  }

  template {
    container {
      name   = "dbmigrate"
      image  = local.images.dbmigrate
      cpu    = 0.5
      memory = "1Gi"

      env {
        name  = "MIGRATE_TARGET"
        value = "azure"
      }
      env {
        name  = "RV_DB_HOST"
        value = azurerm_mssql_server.main.fully_qualified_domain_name
      }
      env {
        name  = "RV_DB_NAME"
        value = azurerm_mssql_database.main.name
      }
      env {
        name  = "RV_DB_ADMIN_USER"
        value = azurerm_mssql_server.main.administrator_login
      }
      env {
        name  = "USER_SCOPE_JSON"
        value = jsonencode(var.portal_users)
      }
      dynamic "env" {
        for_each = {
          RV_DB_ADMIN_PASSWORD    = "sql-admin-password"
          RV_API_DB_PASSWORD      = "sql-api-password"
          RV_PIPELINE_DB_PASSWORD = "sql-pipeline-password"
          RV_DBT_DB_PASSWORD      = "sql-dbt-password"
          RV_NOTIFIER_DB_PASSWORD = "sql-notifier-password"
        }
        content {
          name        = env.key
          secret_name = env.value
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [azurerm_role_assignment.kv_apps, azurerm_role_assignment.acr_pull]
}
