# Hub-and-spoke network (design section 9).
# Hub: shared private DNS zones and optional Bastion. App spoke: Container Apps, API Management, private endpoints.
# Data spoke: VNet-injected Databricks and data private endpoints.
# Dev simplification: the spokes are also peered directly (no Azure Firewall / ExpressRoute in dev).

locals {
  vnets = {
    hub  = { cidr = var.address_space.hub, rg = "network" }
    app  = { cidr = var.address_space.app_spoke, rg = "network" }
    data = { cidr = var.address_space.data_spoke, rg = "network" }
  }

  subnets = {
    bastion       = { vnet = "hub", name = "AzureBastionSubnet", cidr = cidrsubnet(var.address_space.hub, 4, 0), delegation = null }
    aca           = { vnet = "app", name = "snet-aca", cidr = cidrsubnet(var.address_space.app_spoke, 3, 0), delegation = "Microsoft.App/environments" }
    app_pe        = { vnet = "app", name = "snet-pe", cidr = cidrsubnet(var.address_space.app_spoke, 4, 2), delegation = null }
    apim          = { vnet = "app", name = "snet-apim", cidr = cidrsubnet(var.address_space.app_spoke, 7, 24), delegation = null }
    dbw_host      = { vnet = "data", name = "snet-dbw-host", cidr = cidrsubnet(var.address_space.data_spoke, 4, 0), delegation = "Microsoft.Databricks/workspaces" }
    dbw_container = { vnet = "data", name = "snet-dbw-container", cidr = cidrsubnet(var.address_space.data_spoke, 4, 1), delegation = "Microsoft.Databricks/workspaces" }
    data_pe       = { vnet = "data", name = "snet-pe", cidr = cidrsubnet(var.address_space.data_spoke, 4, 2), delegation = null }
  }

  private_dns_zones = {
    keyvault  = "privatelink.vaultcore.azure.net"
    acr       = "privatelink.azurecr.io"
    sql       = "privatelink.database.windows.net"
    redis     = "privatelink.redis.azure.net"
    blob      = "privatelink.blob.core.windows.net"
    dfs       = "privatelink.dfs.core.windows.net"
    file      = "privatelink.file.core.windows.net"
    eventhubs = "privatelink.servicebus.windows.net"
  }
}

resource "azurerm_virtual_network" "vnet" {
  for_each            = local.vnets
  name                = "vnet-${local.name}-${each.key}"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg[each.value.rg].name
  address_space       = [each.value.cidr]
  tags                = local.tags
}

resource "azurerm_subnet" "subnet" {
  for_each             = { for k, v in local.subnets : k => v if k != "bastion" || var.enable_bastion }
  name                 = each.value.name
  resource_group_name  = azurerm_virtual_network.vnet[each.value.vnet].resource_group_name
  virtual_network_name = azurerm_virtual_network.vnet[each.value.vnet].name
  address_prefixes     = [each.value.cidr]

  default_outbound_access_enabled   = false
  private_endpoint_network_policies = startswith(each.key, "app_pe") || startswith(each.key, "data_pe") ? "Enabled" : "Disabled"

  dynamic "delegation" {
    for_each = each.value.delegation == null ? [] : [each.value.delegation]
    content {
      name = "delegation"
      service_delegation {
        name = delegation.value
      }
    }
  }
}

# ---------------------------------------------------------------- peering
locals {
  peerings = {
    hub-app  = { from = "hub", to = "app" }
    app-hub  = { from = "app", to = "hub" }
    hub-data = { from = "hub", to = "data" }
    data-hub = { from = "data", to = "hub" }
    app-data = { from = "app", to = "data" }
    data-app = { from = "data", to = "app" }
  }
}

resource "azurerm_virtual_network_peering" "peer" {
  for_each                     = local.peerings
  name                         = "peer-${each.key}"
  resource_group_name          = azurerm_virtual_network.vnet[each.value.from].resource_group_name
  virtual_network_name         = azurerm_virtual_network.vnet[each.value.from].name
  remote_virtual_network_id    = azurerm_virtual_network.vnet[each.value.to].id
  allow_virtual_network_access = true
  allow_forwarded_traffic      = true
}

# ---------------------------------------------------------------- network security groups
resource "azurerm_network_security_group" "nsg" {
  for_each            = toset(["aca", "app_pe", "data_pe", "dbw_host", "dbw_container", "apim"])
  name                = "nsg-${local.name}-${replace(each.key, "_", "-")}"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["network"].name
  tags                = local.tags
}

# API Management (internal VNet mode) required rules.
resource "azurerm_network_security_rule" "apim" {
  for_each = {
    mgmt-in     = { priority = 100, direction = "Inbound", src = "ApiManagement", dst = "VirtualNetwork", port = "3443" }
    lb-in       = { priority = 110, direction = "Inbound", src = "AzureLoadBalancer", dst = "VirtualNetwork", port = "6390" }
    vnet-in     = { priority = 120, direction = "Inbound", src = "VirtualNetwork", dst = "VirtualNetwork", port = "443" }
    storage-out = { priority = 100, direction = "Outbound", src = "VirtualNetwork", dst = "Storage", port = "443" }
    sql-out     = { priority = 110, direction = "Outbound", src = "VirtualNetwork", dst = "Sql", port = "1433" }
    kv-out      = { priority = 120, direction = "Outbound", src = "VirtualNetwork", dst = "AzureKeyVault", port = "443" }
    monitor-out = { priority = 130, direction = "Outbound", src = "VirtualNetwork", dst = "AzureMonitor", port = "443" }
  }
  name                        = "allow-${each.key}"
  priority                    = each.value.priority
  direction                   = each.value.direction
  access                      = "Allow"
  protocol                    = "Tcp"
  source_port_range           = "*"
  destination_port_range      = each.value.port
  source_address_prefix       = each.value.src
  destination_address_prefix  = each.value.dst
  resource_group_name         = azurerm_resource_group.rg["network"].name
  network_security_group_name = azurerm_network_security_group.nsg["apim"].name
}

resource "azurerm_subnet_network_security_group_association" "nsg" {
  for_each                  = azurerm_network_security_group.nsg
  subnet_id                 = azurerm_subnet.subnet[each.key].id
  network_security_group_id = each.value.id
}

# ---------------------------------------------------------------- outbound (NAT) for Databricks no-public-IP clusters
resource "azurerm_public_ip" "nat" {
  name                = "pip-${local.name}-nat"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["network"].name
  allocation_method   = "Static"
  sku                 = "Standard"
  tags                = local.tags
}

resource "azurerm_nat_gateway" "data" {
  name                = "ng-${local.name}-data"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["network"].name
  sku_name            = "Standard"
  tags                = local.tags
}

resource "azurerm_nat_gateway_public_ip_association" "data" {
  nat_gateway_id       = azurerm_nat_gateway.data.id
  public_ip_address_id = azurerm_public_ip.nat.id
}

resource "azurerm_subnet_nat_gateway_association" "data" {
  for_each       = toset(["dbw_host", "dbw_container"])
  subnet_id      = azurerm_subnet.subnet[each.key].id
  nat_gateway_id = azurerm_nat_gateway.data.id
}

# ---------------------------------------------------------------- private DNS (central, linked to every VNet)
resource "azurerm_private_dns_zone" "zone" {
  for_each            = local.private_dns_zones
  name                = each.value
  resource_group_name = azurerm_resource_group.rg["network"].name
  tags                = local.tags
}

resource "azurerm_private_dns_zone_virtual_network_link" "link" {
  for_each = { for pair in setproduct(keys(local.private_dns_zones), keys(local.vnets)) : "${pair[0]}-${pair[1]}" => {
    zone = pair[0]
    vnet = pair[1]
  } }
  name                 = "link-${each.value.vnet}"
  private_dns_zone_id  = azurerm_private_dns_zone.zone[each.value.zone].id
  virtual_network_id   = azurerm_virtual_network.vnet[each.value.vnet].id
  registration_enabled = false
  tags                 = local.tags
}

# ---------------------------------------------------------------- Bastion (optional)
resource "azurerm_public_ip" "bastion" {
  count               = var.enable_bastion ? 1 : 0
  name                = "pip-${local.name}-bastion"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["network"].name
  allocation_method   = "Static"
  sku                 = "Standard"
  tags                = local.tags
}

resource "azurerm_bastion_host" "hub" {
  count               = var.enable_bastion ? 1 : 0
  name                = "bas-${local.name}"
  location            = var.location
  resource_group_name = azurerm_resource_group.rg["network"].name
  sku                 = "Standard"
  tunneling_enabled   = true
  tags                = local.tags

  ip_configuration {
    name                 = "ipconfig"
    subnet_id            = azurerm_subnet.subnet["bastion"].id
    public_ip_address_id = azurerm_public_ip.bastion[0].id
  }
}
