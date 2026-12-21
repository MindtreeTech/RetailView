# RetailView web portal

Angular front end for RetailView. It covers the five screens in the design document (Sales overview, Store comparison, Stock alerts, Customer segments, Supplier performance), plus a supplier drill-down and an Admin page. It reads data from the NestJS API described in [`docs/CONTRACT.md`](../docs/CONTRACT.md) §9.

## Stack

| Area | Choice |
|---|---|
| Framework | Angular 22: standalone components, signals, `httpResource`, zoneless change detection, lazy-loaded routes |
| UI | Angular Material 22 (custom RetailView theme), AG Grid Community 37 for grids, Apache ECharts 6 via ngx-echarts 22 (tree-shaken, loaded on demand) |
| Sign-in | `AUTH_MODE=dev`: the API issues JWTs for seeded personas. `AUTH_MODE=entra`: `@azure/msal-browser` (redirect flow, loaded only in this mode) |
| Tests | Vitest + jsdom (Angular CLI unit-test builder), Playwright end-to-end tests |
| Serving | nginx: serves the SPA and proxies `/api` to `api:3000` (local stand-in for Front Door + API Management) |

## Run

**Full stack** (from the repository root): run `docker compose up --build`, then open http://localhost:4200 and choose a persona.

**Front end only, against the real API** (API running on :3000):
```bash
npm install
npm start            # http://localhost:4200, /api proxied to http://localhost:3000 (proxy.conf.json)
```

**Front end only, without the back end**: a mock API that returns contract-shaped synthetic data is included.
```bash
npm run mock-api     # http://localhost:3000
npm start
```

## Scripts

| Command | What it does |
|---|---|
| `npm run build` | Production build into `dist/web/browser` |
| `npm run test:ci` | Unit tests, headless (Vitest + jsdom) |
| `npm test` | Unit tests in watch mode |
| `npm run e2e` | Playwright tests against `E2E_BASE_URL` (default http://localhost:4200). Run `npx playwright install chromium` once first |
| `npm run mock-api` | Contract mock API on `PORT` (default 3000) |

## Structure

```
src/app/
  core/        api models and mutations, auth (service, interceptor, guards, MSAL wrapper),
               URL-backed filters, 60-second auto-refresh, AUD/percent/points formatters and pipes
  shared/      KPI tile, status chip, filter bar, page header, loading/error/empty states,
               icons (inline SVG), AG Grid theme and cell renderers, ECharts setup and options
  layout/      shell: sidebar navigation by role, header, data-delay banner
  features/    login, sales, stores, stock (with decision dialog), customers (with export
               request dialog), suppliers (list and detail), admin, misc (no access / not found)
e2e/           Playwright specs: sales journey, role access, smoke test of every module, alert decision
mock-api/      contract mock (development only; not included in the Docker image)
```

## Behaviour

- **Navigation by role.** The sidebar shows only the modules listed in `/api/v1/me`. Route guards apply the same rules, and the API enforces them again on the server.
- **Filters in the URL.** Period, region, store, channel, category, format, issue and status are kept in the URL query string, so a view can be bookmarked or shared.
- **Freshness.** Operational screens reload every 60 seconds while the tab is visible (matching the API cache) and show when they last updated. A banner appears when `/api/v1/freshness` reports that a feed or store is delayed.
- **Stock alerts.** Alerts are listed by priority. Users accept, dismiss or mark an alert done; dismissing requires a reason. Items with low-confidence stock are marked with `*`. RetailView never places orders.
- **Customers.** Results are always grouped. The page states the "groups of at least 100" rule and reports how many groups were hidden. Exporting needs an admin-approved request; each approval allows one export. Admins cannot approve their own requests.
- **Exports.** CSV downloads go through the secured export API, which logs them. The store comparison export sends the store format as `storeFormat`, because `format` is the file format.

**Accessibility (WCAG 2.2 AA):**
- Status chips always show text, so colour is never the only cue, and their colour pairs have at least 4.5:1 contrast.
- Every chart has a "Show chart data" table.
- Pages have a skip link, focus moves to the new page after navigation, and controls have visible focus and labels.
- Clickable KPI tiles work as keyboard buttons.

**Tablets:** below 960 px the sidebar becomes an overlay. Key grid columns (alert decisions, store status) are pinned so they stay visible. Touch targets are at least 44 px on touch devices.

## Docker

`Dockerfile` builds with `node:24-alpine` and serves with `nginx:1.27-alpine` (`nginx.conf`):
- The SPA fallback serves `index.html` for unknown paths.
- `/api` is proxied to `api:3000`.
- Hashed assets are cached; `index.html` is never cached.
- Security headers include a strict CSP. Critical-CSS inlining is turned off so the page needs no inline script.
- A health check is available at `/healthz`.

## Entra ID mode

Set `AUTH_MODE=entra` and `ENTRA_TENANT_ID` / `ENTRA_CLIENT_ID` (and optionally `apiScope`) on the API. The portal reads them from `/api/v1/auth/config` at start-up, so one image works in every environment.
