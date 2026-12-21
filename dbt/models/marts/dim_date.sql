-- Calendar 2023-01-01 .. 2028-12-31 built from a digits cross join (portable, no recursion).
with digits as (
    select 0 as d union all select 1 union all select 2 union all select 3 union all select 4
    union all select 5 union all select 6 union all select 7 union all select 8 union all select 9
),
numbers as (
    select a.d + 10 * b.d + 100 * c.d + 1000 * e.d as n
    from digits a cross join digits b cross join digits c cross join digits e
),
days as (
    select {{ dbt.dateadd('day', 'n', "cast('2023-01-01' as date)") }} as date_day
    from numbers
    where n < 2192
)
select
    cast(date_day as date)                                   as date_key,
    year(date_day)                                           as year_number,
    month(date_day)                                          as month_number,
    day(date_day)                                            as day_of_month,
    {{ day_of_week_iso('date_day') }}                        as day_of_week,      -- 1 = Monday
    cast({{ dbt.date_trunc('month', 'date_day') }} as date)  as month_start,
    {{ bool_expr(day_of_week_iso('date_day') ~ ' >= 6') }}   as is_weekend
from days
