<#
.SYNOPSIS
  Stop the RetailView local stack. Use -Purge to also delete all local data volumes.
#>
param([switch]$Purge)
Set-Location (Join-Path $PSScriptRoot '..')
if ($Purge) { docker compose --profile tools down -v --remove-orphans }
else { docker compose --profile tools down }
