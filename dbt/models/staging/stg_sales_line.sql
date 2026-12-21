select
    sale_id,
    transaction_id,
    line_no,
    event_time,
    sales_date,
    location_id,
    channel,
    product_id,
    customer_token,
    quantity,
    net_amount,
    cost_amount,
    is_return,
    promotion_id
from {{ source('stage', 'sales_line') }}
