-- Grain: one row per supplier delivery.
with d as (
    select * from {{ ref('stg_supplier_delivery') }}
),
po as (
    select po_number, po_line, order_date from {{ ref('stg_purchase_order_line') }}
)
select
    d.delivery_id,
    d.po_number,
    d.po_line,
    d.supplier_id,
    d.product_id,
    d.location_id                                            as store_key,
    d.due_date,
    d.delivered_date                                         as date_key,
    d.ordered_qty,
    d.delivered_qty,
    d.quality_return_qty,
    {{ bool_expr('d.delivered_date <= d.due_date') }}        as is_on_time,
    {{ dbt.datediff('po.order_date', 'd.delivered_date', 'day') }} as lead_time_days
from d
left join po
    on po.po_number = d.po_number
   and po.po_line = d.po_line
