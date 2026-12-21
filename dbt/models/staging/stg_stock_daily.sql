select snapshot_date, product_id, location_id, on_hand, on_order, expected_to_stock, is_available
from {{ source('stage', 'stock_daily') }}
