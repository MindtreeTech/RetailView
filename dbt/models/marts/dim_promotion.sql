select promotion_id, promotion_name, start_date, end_date, discount_pct
from {{ ref('stg_promotion') }}
