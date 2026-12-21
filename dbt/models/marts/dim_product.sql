-- SCD2: one row per product version; facts join on the version valid at event time.
select
    {{ dbt.hash(dbt.concat(['product_id', "'|'", dbt.safe_cast('valid_from', dbt.type_string())])) }} as product_sk,
    product_id,
    product_name,
    category,
    subcategory,
    brand,
    supplier_id,
    unit_cost,
    unit_price,
    valid_from,
    valid_to,
    is_current
from {{ ref('stg_product') }}
