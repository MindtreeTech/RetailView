select
    delivery_id, po_number, po_line, supplier_id, product_id, location_id, ordered_qty, delivered_qty,
    due_date, delivered_date, quality_return_qty
from {{ source('stage', 'supplier_delivery') }}
