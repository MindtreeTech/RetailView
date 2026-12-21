select
    po_number, po_line, supplier_id, product_id, location_id, ordered_qty, received_qty,
    order_date, due_date, received_date, status
from {{ source('stage', 'purchase_order_line') }}
