{{ config(materialized='table') }}  -- table, not ephemeral: SQL Server does not allow a WITH nested inside a CTE
-- Customer behaviour per token over rolling windows ending today, plus the segment rules (Data Analyst DA-15).
with params as (
    select
        {{ as_of_date() }}                                        as as_of,
        {{ dbt.dateadd('day', -365, as_of_date()) }}              as start_12m,
        {{ dbt.dateadd('day', -730, as_of_date()) }}              as start_prev_12m,
        {{ dbt.dateadd('day', -182, as_of_date()) }}              as start_last_6m,
        {{ dbt.dateadd('day', -120, as_of_date()) }}              as at_risk_cutoff
),
txn as (
    select t.*, p.*
    from {{ ref('stg_customer_txn') }} t
    cross join params p
),
per_customer as (
    select
        customer_token,
        max(as_of)                                                                                 as as_of_date,
        sum(case when txn_date > start_12m then net_amount else 0 end)                             as spend_12m,
        count(distinct case when txn_date > start_12m then transaction_id end)                     as visits_12m,
        count(distinct case when txn_date > start_prev_12m and txn_date <= start_12m
                            then transaction_id end)                                               as visits_prev_12m,
        sum(case when txn_date > start_12m and category in ('Apparel', 'Beauty')
                 then net_amount else 0 end)                                                       as apparel_beauty_12m,
        sum(case when txn_date > start_last_6m then net_amount else 0 end)                         as spend_last_6m,
        sum(case when txn_date > start_12m and txn_date <= start_last_6m then net_amount else 0 end) as spend_prev_6m,
        max(txn_date)                                                                              as last_purchase_date,
        max(at_risk_cutoff)                                                                        as at_risk_cutoff
    from txn
    group by customer_token
)
select
    c.*,
    case
        when c.visits_12m = 0                                                            then null
        when c.last_purchase_date <= c.at_risk_cutoff                                    then 'AT_RISK'
        when c.visits_12m >= 10 and c.spend_12m >= 600                                   then 'LOYAL_FAMILIES'
        when c.spend_12m >= 400 and {{ ratio('c.apparel_beauty_12m', 'c.spend_12m') }} >= 0.5 then 'STYLE_SEEKERS'
        when c.visits_12m >= 4 and {{ ratio('c.spend_12m', 'c.visits_12m') }} < 60       then 'VALUE_SHOPPERS'
        else 'OCCASIONAL_GIFTERS'
    end as segment_code,
    case
        when c.spend_last_6m > 1.05 * c.spend_prev_6m then 'GROWING'
        when c.spend_last_6m < 0.95 * c.spend_prev_6m then 'FALLING'
        else 'STABLE'
    end as trend,
    tok.consent_marketing
from per_customer c
left join {{ ref('stg_customer_token') }} tok
    on tok.customer_token = c.customer_token
