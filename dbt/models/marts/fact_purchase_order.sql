-- Grain: one row per purchase order line.
select
    po_number,
    po_line,
    supplier_id,
    product_id,
    location_id as store_key,
    order_date,
    due_date,
    received_date,
    status,
    ordered_qty,
    received_qty,
    {{ bool_expr("(status = 'OPEN' and due_date < " ~ as_of_date() ~ ") or (received_date > due_date)") }} as is_late
from {{ ref('stg_purchase_order_line') }}
