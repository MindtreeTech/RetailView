-- Grain: one row per product, location and day.
select
    snapshot_date as date_key,
    product_id,
    location_id   as store_key,
    on_hand,
    on_order,
    expected_to_stock,
    is_available
from {{ ref('stg_stock_daily') }}
