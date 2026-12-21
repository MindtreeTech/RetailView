# RetailView Power BI semantic model

Source: Snowflake `ANALYTICS.MART` in production (locally: SQL Server `RetailView.mart`, built by dbt).
Storage: Import for dimensions and `customer_*`; DirectQuery (or Dual) for `fact_sales_line` when sub-hour freshness is needed in reports.

## Relationships (single direction, dimension -> fact)

| From (one) | To (many) | Key |
|---|---|---|
| dim_date[date_key] | fact_sales_line[date_key] | date |
| dim_date[date_key] | fact_stock_daily[date_key] | date |
| dim_date[date_key] | fact_supplier_delivery[date_key] | delivered date |
| dim_store[store_key] | fact_sales_line[store_key] | location |
| dim_store[store_key] | fact_stock_daily[store_key] | location |
| dim_store[store_key] | fact_purchase_order[store_key] | location |
| dim_store[store_key] | fact_supplier_delivery[store_key] | location |
| dim_product[product_sk] | fact_sales_line[product_sk] | product version (SCD2) |
| dim_channel[channel] | fact_sales_line[channel] | channel |
| dim_supplier[supplier_id] | fact_purchase_order[supplier_id] | supplier |
| dim_supplier[supplier_id] | fact_supplier_delivery[supplier_id] | supplier |
| dim_promotion[promotion_id] | fact_sales_line[promotion_id] | promotion |
| dim_customer_token[customer_token] | fact_customer_month[customer_token] | token |

`fact_stock_daily[product_id]` and `fact_purchase_order[product_id]` relate to a current-product view
(`dim_product` filtered `is_current = TRUE`, exposed as table `dim_product_current`).
Mark `dim_date` as the date table.

## Row-level security

Roles mirror the API scopes (`ops.user_scope`, synchronised from Entra ID groups) and Snowflake row access policies.

| Role | Table filter (DAX) on dim_store |
|---|---|
| All locations (EXECUTIVE, MERCHANDISER, SUPPLY_CHAIN_PLANNER, MARKETING_ANALYST, ADMIN) | no filter |
| Region | `[region] IN VALUES ( 'user_region'[region] )` where `user_region` is loaded from `ops.user_scope` and filtered with `USERPRINCIPALNAME()`; DCs and Online excluded |
| Store | `[store_key] IN VALUES ( 'user_store'[store_key] )`, same pattern |

Example dynamic rule for the Region role:

```dax
VAR Regions =
    CALCULATETABLE (
        VALUES ( user_scope[scope_value] ),
        user_scope[user_id] = USERPRINCIPALNAME (),
        user_scope[scope_type] = "REGION"
    )
RETURN dim_store[region] IN Regions && dim_store[location_type] = "STORE"
```

Customer tables (`fact_customer_month`, `customer_kpi`, `customer_segment_summary`, `dim_customer_token`) are only
visible to the Customers audience (EXECUTIVE, MARKETING_ANALYST, ADMIN) through object-level security.
Segment measures blank any group below 100 customers. Customer exports require an approved request (FR-8).
