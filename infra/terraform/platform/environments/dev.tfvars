# RetailView - Azure dev environment.
# subscription_id is supplied by the pipeline (TF_VAR_subscription_id from the AZURE_SUBSCRIPTION_ID variable).
environment = "dev"
location    = "australiaeast"

tags = {
  cost_centre = "retail-analytics"
  owner       = "retailview-platform"
}

# Dev keeps the design's shape but at the smallest sizes.
sql_sku                        = "GP_S_Gen5_2" # serverless, auto-pauses after 60 minutes
redis_sku                      = "Balanced_B0"
eventhubs_capacity             = 1
eventhubs_max_throughput_units = 4

enable_apim       = true # Developer SKU, internal VNet mode (first deployment takes 45-60 minutes)
apim_sku          = "Developer_1"
enable_front_door = true
enable_bastion    = false

auth_mode                = "entra"
create_app_registrations = true

# Who can sign in to the dev portal (Entra UPNs) and what they see. Applied by the db-migrate job.
portal_users = [
  # { upn = "first.last@yourtenant.com", name = "First Last", role = "ADMIN", scope_type = "ALL", scope_value = "*" },
]

enable_simulator = true
simulator_settings = {
  stores            = 50
  products          = 2000
  suppliers         = 40
  customers         = 20000
  events_per_second = 20
  history_days      = 400
}

# Turn on after configuring an SMTP relay (e.g. Azure Communication Services Email) in the `smtp` variable.
enable_alert_notifier = false

dbt_schedule                  = "*/15 * * * *"
landing_copy_interval_minutes = 15

monthly_budget        = 1500
budget_contact_emails = ["retailview-platform@example.com"]
