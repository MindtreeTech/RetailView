-- Grain: one row per marketing-consented customer per month.
with txn as (
    select * from {{ ref('stg_customer_txn') }}
),
customers as (
    select customer_token, segment_code
    from {{ ref('int_customer_12m') }}
    where {{ is_true('consent_marketing') }}
)
select
    t.customer_token,
    cast({{ dbt.date_trunc('month', 't.txn_date') }} as date) as month_start,
    sum(t.net_amount)                                        as net_sales,
    count(distinct t.transaction_id)                         as transactions,
    count(distinct t.txn_date)                               as visit_days,
    max(c.segment_code)                                      as segment_code
from txn t
inner join customers c
    on c.customer_token = t.customer_token
group by t.customer_token, cast({{ dbt.date_trunc('month', 't.txn_date') }} as date)
