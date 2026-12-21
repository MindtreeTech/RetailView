<#
.SYNOPSIS
  Build and start the RetailView local stack with Docker Compose.
.PARAMETER Tools
  Also start optional tools (Redpanda Console on http://localhost:8080).
.PARAMETER Reset
  Remove all containers and volumes first (deletes local data).
#>
param([switch]$Tools, [switch]$Reset)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error 'Docker is not installed. Install Docker Desktop (WSL 2 backend) and try again.'
}

if ($Reset) { docker compose down -v --remove-orphans }

$profileArgs = @()
if ($Tools) { $profileArgs = @('--profile', 'tools') }

docker compose @profileArgs up -d --build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ''
Write-Host 'RetailView is starting. First start takes 5-10 minutes while history is generated and loaded.'
Write-Host '  Portal        http://localhost:4200'
Write-Host '  API (Swagger) http://localhost:3000/api/docs'
Write-Host '  Email (alerts) http://localhost:8025'
Write-Host '  Spark UI      http://localhost:4040'
if ($Tools) { Write-Host '  Kafka console http://localhost:8080' }
Write-Host ''
Write-Host 'Follow progress: docker compose logs -f simulator pipelines dbt'
