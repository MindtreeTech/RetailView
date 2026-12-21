-- Consent-aware segment results (FR-6). Built over marketing-consented customers active in the last 12 months.
-- Minimum group rule: reports never show groups under 100 customers. All rows are kept here so the
-- Customer API can report how many groups it suppressed; the API removes groups below 100.
with c as (
    select *
    from {{ ref('int_customer_12m') }}
    where visits_12m >= 1
      and {{ is_true('consent_marketing') }}
),
total as (
    select sum(spend_12m) as total_spend from c
)
select
    case segment_code
        when 'LOYAL_FAMILIES'     then 'Loyal families'
        when 'STYLE_SEEKERS'      then 'Style seekers'
        when 'VALUE_SHOPPERS'     then 'Value shoppers'
        when 'OCCASIONAL_GIFTERS' then 'Occasional gifters'
        when 'AT_RISK'            then 'At risk'
    end                                                          as segment,
    segment_code,
    count(*)                                                     as customers,
    {{ ratio('sum(c.spend_12m)', 'max(t.total_spend)') }}        as sales_share,
    cast(avg(c.spend_12m) as decimal(18, 2))                     as avg_annual_spend,
    cast(avg(cast(c.visits_12m as decimal(18, 2))) as decimal(18, 2)) as visits_per_year,
    case
        when sum(c.spend_last_6m) > 1.05 * sum(c.spend_prev_6m) then 'GROWING'
        when sum(c.spend_last_6m) < 0.95 * sum(c.spend_prev_6m) then 'FALLING'
        else 'STABLE'
    end                                                          as trend,
    {{ bool_expr('count(*) >= 100') }}                           as meets_min_group,
    {{ as_of_date() }}                                           as as_of_date
from c
cross join total t
group by segment_code
