# Edge: Front Door Premium + WAF (public entry), API Management (internal), Entra ID app registrations.

# ---------------------------------------------------------------- API Management (internal VNet mode)
resource "azurerm_public_ip" "apim" {
  count               = var.enable_apim ? 1 : 0
  name                = "pip-${local.name}-apim"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["network"].name
  allocation_method   = "Static"
  sku                 = "Standard"
  domain_name_label   = "apim-${local.compact}"
  tags                = local.tags
}

resource "azurerm_api_management" "main" {
  count                = var.enable_apim ? 1 : 0
  name                 = "apim-${local.compact}"
  location             = var.location
  resource_group_name  = azurerm_resource_group.rg["app"].name
  publisher_name       = "RetailView platform team"
  publisher_email      = var.apim_publisher_email
  sku_name             = var.apim_sku
  virtual_network_type = "Internal"
  public_ip_address_id = azurerm_public_ip.apim[0].id
  tags                 = local.tags

  virtual_network_configuration {
    subnet_id = azurerm_subnet.subnet["apim"].id
  }

  identity {
    type = "SystemAssigned"
  }

  security {
    frontend_tls10_enabled = false
    frontend_tls11_enabled = false
    backend_tls10_enabled  = false
    backend_tls11_enabled  = false
  }

  depends_on = [azurerm_subnet_network_security_group_association.nsg]
}

# Internal APIM needs private DNS for its gateway host name.
resource "azurerm_private_dns_zone" "apim" {
  count               = var.enable_apim ? 1 : 0
  name                = "azure-api.net"
  resource_group_name = azurerm_resource_group.rg["network"].name
  tags                = local.tags
}

resource "azurerm_private_dns_a_record" "apim" {
  count               = var.enable_apim ? 1 : 0
  name                = azurerm_api_management.main[0].name
  private_dns_zone_id = azurerm_private_dns_zone.apim[0].id
  ttl                 = 300
  records             = azurerm_api_management.main[0].private_ip_addresses
}

resource "azurerm_private_dns_zone_virtual_network_link" "apim" {
  for_each            = var.enable_apim ? azurerm_virtual_network.vnet : {}
  name                = "link-${each.key}"
  private_dns_zone_id = azurerm_private_dns_zone.apim[0].id
  virtual_network_id  = each.value.id
}

resource "azurerm_api_management_api" "retailview" {
  count                 = var.enable_apim ? 1 : 0
  name                  = "retailview"
  display_name          = "RetailView API"
  resource_group_name   = azurerm_resource_group.rg["app"].name
  api_management_name   = azurerm_api_management.main[0].name
  revision              = "1"
  path                  = "api"
  protocols             = ["https"]
  service_url           = "https://${azurerm_container_app.api.ingress[0].fqdn}/api"
  subscription_required = false # callers authenticate with Entra ID bearer tokens, checked by the API
}

resource "azurerm_api_management_api_operation" "all" {
  for_each            = var.enable_apim ? toset(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) : toset([])
  operation_id        = "all-${lower(each.key)}"
  api_name            = azurerm_api_management_api.retailview[0].name
  api_management_name = azurerm_api_management.main[0].name
  resource_group_name = azurerm_resource_group.rg["app"].name
  display_name        = "${each.key} /*"
  method              = each.key
  url_template        = "/*"
}

resource "azurerm_api_management_api_policy" "retailview" {
  count               = var.enable_apim ? 1 : 0
  api_name            = azurerm_api_management_api.retailview[0].name
  api_management_name = azurerm_api_management.main[0].name
  resource_group_name = azurerm_resource_group.rg["app"].name
  xml_content         = <<-XML
    <policies>
      <inbound>
        <base />
        <rate-limit-by-key calls="600" renewal-period="60"
            counter-key="@(context.Request.Headers.GetValueOrDefault("X-Forwarded-For", context.Request.IpAddress))" />
        <set-header name="X-Forwarded-Host" exists-action="skip">
          <value>@(context.Request.OriginalUrl.Host)</value>
        </set-header>
      </inbound>
      <backend>
        <forward-request timeout="60" />
      </backend>
      <outbound>
        <base />
        <set-header name="X-Powered-By" exists-action="delete" />
      </outbound>
      <on-error>
        <base />
      </on-error>
    </policies>
  XML
}

# ---------------------------------------------------------------- Front Door Premium + WAF
resource "azurerm_cdn_frontdoor_profile" "main" {
  count                    = var.enable_front_door ? 1 : 0
  name                     = "afd-${local.name}"
  resource_group_name      = azurerm_resource_group.rg["app"].name
  sku_name                 = "Premium_AzureFrontDoor" # Private Link origins need Premium
  response_timeout_seconds = 60
  tags                     = local.tags
}

resource "azurerm_cdn_frontdoor_endpoint" "main" {
  count                    = var.enable_front_door ? 1 : 0
  name                     = "retailview-${local.compact}"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.main[0].id
  tags                     = local.tags
}

resource "azurerm_cdn_frontdoor_origin_group" "web" {
  count                    = var.enable_front_door ? 1 : 0
  name                     = "og-web"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.main[0].id
  session_affinity_enabled = false

  load_balancing {
    sample_size                 = 4
    successful_samples_required = 3
  }

  health_probe {
    protocol            = "Https"
    path                = "/healthz"
    request_type        = "GET"
    interval_in_seconds = 60
  }
}

# Private Link to the internal Container Apps environment. The connection is created "pending";
# the infra workflow approves it (scripts/approve-private-endpoints.sh).
resource "azurerm_cdn_frontdoor_origin" "web" {
  count                          = var.enable_front_door ? 1 : 0
  name                           = "origin-web"
  cdn_frontdoor_origin_group_id  = azurerm_cdn_frontdoor_origin_group.web[0].id
  enabled                        = true
  host_name                      = azurerm_container_app.web.ingress[0].fqdn
  origin_host_header             = azurerm_container_app.web.ingress[0].fqdn
  certificate_name_check_enabled = true
  http_port                      = 80
  https_port                     = 443
  priority                       = 1
  weight                         = 1000

  private_link {
    location               = var.location
    private_link_target_id = azurerm_container_app_environment.main.id
    target_type            = "managedEnvironments"
    request_message        = "RetailView Front Door"
  }
}

resource "azurerm_cdn_frontdoor_route" "web" {
  count                         = var.enable_front_door ? 1 : 0
  name                          = "route-web"
  cdn_frontdoor_endpoint_id     = azurerm_cdn_frontdoor_endpoint.main[0].id
  cdn_frontdoor_origin_group_id = azurerm_cdn_frontdoor_origin_group.web[0].id
  cdn_frontdoor_origin_ids      = [azurerm_cdn_frontdoor_origin.web[0].id]
  patterns_to_match             = ["/*"]
  supported_protocols           = ["Http", "Https"]
  https_redirect_enabled        = true
  forwarding_protocol           = "HttpsOnly"
  link_to_default_domain        = true
}

resource "azurerm_cdn_frontdoor_firewall_policy" "main" {
  count                             = var.enable_front_door ? 1 : 0
  name                              = "waf${local.compact}"
  resource_group_name               = azurerm_resource_group.rg["app"].name
  sku_name                          = "Premium_AzureFrontDoor"
  mode                              = "Prevention"
  enabled                           = true
  request_body_check_enabled        = true
  custom_block_response_status_code = 403
  tags                              = local.tags

  managed_rule {
    type    = "Microsoft_DefaultRuleSet"
    version = "2.1"
    action  = "Block"
  }

  managed_rule {
    type    = "Microsoft_BotManagerRuleSet"
    version = "1.1"
    action  = "Block"
  }

  custom_rule {
    name                           = "RateLimitPerIp"
    enabled                        = true
    priority                       = 100
    type                           = "RateLimitRule"
    action                         = "Block"
    rate_limit_duration_in_minutes = 1
    rate_limit_threshold           = 1000

    match_condition {
      match_variable = "RemoteAddr"
      operator       = "IPMatch"
      match_values   = ["0.0.0.0/0", "::/0"]
    }
  }
}

resource "azurerm_cdn_frontdoor_security_policy" "main" {
  count                    = var.enable_front_door ? 1 : 0
  name                     = "secpol-waf"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.main[0].id

  security_policies {
    firewall {
      cdn_frontdoor_firewall_policy_id = azurerm_cdn_frontdoor_firewall_policy.main[0].id
      association {
        patterns_to_match = ["/*"]
        domain {
          cdn_frontdoor_domain_id = azurerm_cdn_frontdoor_endpoint.main[0].id
        }
      }
    }
  }
}

resource "azurerm_monitor_diagnostic_setting" "frontdoor" {
  count                      = var.enable_front_door ? 1 : 0
  name                       = "to-log-analytics"
  target_resource_id         = azurerm_cdn_frontdoor_profile.main[0].id
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id

  enabled_log {
    category = "FrontDoorAccessLog"
  }
  enabled_log {
    category = "FrontDoorWebApplicationFirewallLog"
  }
}

resource "azurerm_monitor_diagnostic_setting" "keyvault" {
  name                       = "to-log-analytics"
  target_resource_id         = azurerm_key_vault.main.id
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id

  enabled_log {
    category = "AuditEvent"
  }
}

# ---------------------------------------------------------------- Entra ID app registrations
resource "random_uuid" "api_scope" {}

resource "azuread_application" "api" {
  count            = var.create_app_registrations ? 1 : 0
  display_name     = "RetailView API (${var.environment})"
  identifier_uris  = ["api://retailview-${var.environment}-${random_string.suffix.result}"]
  sign_in_audience = "AzureADMyOrg"
  owners           = [data.azurerm_client_config.current.object_id]

  api {
    # v1 access tokens: the audience is the identifier URI, which is what the API checks (ENTRA_API_AUDIENCE).
    requested_access_token_version = 1

    oauth2_permission_scope {
      id                         = random_uuid.api_scope.result
      value                      = "access_as_user"
      type                       = "User"
      enabled                    = true
      admin_consent_display_name = "Access RetailView"
      admin_consent_description  = "Allows the RetailView portal to call the RetailView API as the signed-in user."
      user_consent_display_name  = "Access RetailView"
      user_consent_description   = "Allows RetailView to read retail results on your behalf."
    }
  }
}

resource "azuread_application" "spa" {
  count            = var.create_app_registrations ? 1 : 0
  display_name     = "RetailView Portal (${var.environment})"
  sign_in_audience = "AzureADMyOrg"
  owners           = [data.azurerm_client_config.current.object_id]

  single_page_application {
    redirect_uris = distinct([
      "${local.portal_url}/",
      "http://localhost:4200/",
    ])
  }

  required_resource_access {
    resource_app_id = azuread_application.api[0].client_id
    resource_access {
      id   = random_uuid.api_scope.result
      type = "Scope"
    }
  }
}

resource "azuread_service_principal" "api" {
  count     = var.create_app_registrations ? 1 : 0
  client_id = azuread_application.api[0].client_id
  owners    = [data.azurerm_client_config.current.object_id]
}

resource "azuread_service_principal" "spa" {
  count     = var.create_app_registrations ? 1 : 0
  client_id = azuread_application.spa[0].client_id
  owners    = [data.azurerm_client_config.current.object_id]
}

resource "azuread_application_pre_authorized" "spa" {
  count                = var.create_app_registrations ? 1 : 0
  application_id       = azuread_application.api[0].id
  authorized_client_id = azuread_application.spa[0].client_id
  permission_ids       = [random_uuid.api_scope.result]
}
