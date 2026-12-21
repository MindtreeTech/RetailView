# syntax=docker/dockerfile:1
# ---- build ---------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx ng build --configuration production

# ---- serve ---------------------------------------------------------------
FROM nginx:1.31-alpine
# Pick up Alpine security fixes released after the base image was built.
RUN apk upgrade --no-cache
ENV API_UPSTREAM=http://api:3000
# The official image renders /etc/nginx/templates/*.template with envsubst at start-up.
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist/web/browser /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/healthz || exit 1
