-- Grain: one row per sale or return line.
with lines as (
    select * from {{ ref('stg_sales_line') }}
),
products as (
    select product_sk, product_id, valid_from, valid_to from {{ ref('dim_product') }}
)
select
    l.sale_id,
    l.line_no,
    l.transaction_id,
    l.event_time,
    l.sales_date                       as date_key,
    l.location_id                      as store_key,
    l.channel,
    p.product_sk,
    l.product_id,
    l.customer_token,
    l.promotion_id,
    l.quantity,
    l.net_amount,
    l.cost_amount,
    l.net_amount - l.cost_amount       as gross_margin_amount,
    l.is_return
from lines l
left join products p
    on p.product_id = l.product_id
   and l.event_time >= p.valid_from
   and l.event_time < p.valid_to
