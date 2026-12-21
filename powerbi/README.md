# Power BI (deep analysis)

Power BI is not part of the local Docker stack (it is a SaaS service). This folder holds what the Data Analyst
needs to build the shared semantic model on the dbt marts:

- `measures.dax` - every shared measure (sales, stock, suppliers, customers) with the contract definitions.
- `model.md` - relationships, storage modes, row-level and object-level security.

## Using it locally

1. Start the stack (`docker compose up -d`) and wait for the `dbt` service to finish its first `dbt build`.
2. In Power BI Desktop: Get data > SQL Server, server `localhost,1433`, database `RetailView`, a read-only login,
   and import the `mart.*` tables.
3. Create the relationships from `model.md`, mark `dim_date` as the date table, and paste the measures from `measures.dax`.

In production the same model points at Snowflake `ANALYTICS.MART`, is certified in the Power BI service, and the
portal embeds reports with the user's identity (API `GET /api/v1/powerbi/embed`).
