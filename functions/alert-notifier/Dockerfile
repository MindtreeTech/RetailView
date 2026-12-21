# syntax=docker/dockerfile:1
# RetailView alert notifier on the Azure Functions v4 host (Node 22).

FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM mcr.microsoft.com/azure-functions/node:4-node22
# The Functions host never calls npm at run time; the global copy only adds scanner findings (cross-spawn).
RUN rm -rf /usr/lib/node_modules/npm /usr/bin/npm /usr/bin/npx \
 && apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*
ENV AzureWebJobsScriptRoot=/home/site/wwwroot \
    AzureFunctionsJobHost__Logging__Console__IsEnabled=true \
    FUNCTIONS_WORKER_RUNTIME=node
WORKDIR /home/site/wwwroot
COPY host.json package.json ./
COPY --from=build /src/node_modules ./node_modules
COPY --from=build /src/dist ./dist
