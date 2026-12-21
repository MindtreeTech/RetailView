-- Minimum group rule: any segment under 100 customers must be flagged so the API suppresses it.
{{ config(severity='warn') }}
select segment_code, customers
from {{ ref('customer_segment_summary') }}
where customers < 100 and {{ is_true('meets_min_group') }}
