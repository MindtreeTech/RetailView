-- One row: headline customer measures for the Customer segments screen.
-- Active = purchased in the last 12 months. Repeat rate = 2+ purchases / active.
with c as (
    select * from {{ ref('int_customer_12m') }}
)
select
    sum(case when visits_12m >= 1 then 1 else 0 end)                                         as active_customers,
    {{ ratio('sum(case when visits_12m >= 2 then 1 else 0 end)',
             'sum(case when visits_12m >= 1 then 1 else 0 end)') }}                           as repeat_rate,
    {{ ratio('sum(case when visits_prev_12m >= 2 then 1 else 0 end)',
             'sum(case when visits_prev_12m >= 1 then 1 else 0 end)') }}                      as repeat_rate_prev,
    {{ ratio('sum(case when visits_12m >= 1 and ' ~ is_true('consent_marketing') ~ ' then 1 else 0 end)',
             'sum(case when visits_12m >= 1 then 1 else 0 end)') }}                           as marketing_consent_rate,
    {{ as_of_date() }}                                                                        as as_of_date
from c
