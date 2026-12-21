# Database migration image: sqlcmd (mssql-tools18) + the RetailView SQL scripts.
# Runs as the db-migrate Container Apps job in Azure (inside the VNet, so it reaches the private endpoint).
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl gnupg ca-certificates \
 && curl -fsSL https://packages.microsoft.com/keys/microsoft.asc | gpg --dearmor -o /usr/share/keyrings/microsoft-prod.gpg \
 && curl -fsSL https://packages.microsoft.com/config/debian/12/prod.list -o /etc/apt/sources.list.d/mssql-release.list \
 && apt-get update \
 && ACCEPT_EULA=Y apt-get install -y --no-install-recommends mssql-tools18 unixodbc \
 && apt-get purge -y gnupg curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /db
COPY init ./init
COPY azure ./azure
COPY migrate.sh ./migrate.sh
RUN chmod +x migrate.sh && useradd --uid 1000 migrate
USER migrate
ENTRYPOINT ["/db/migrate.sh"]
