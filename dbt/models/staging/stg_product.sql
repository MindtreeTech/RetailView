select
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
from {{ source('stage', 'product') }}
