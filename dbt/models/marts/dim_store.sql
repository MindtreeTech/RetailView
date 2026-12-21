-- All locations (stores, online, DCs). Named dim_store as in the design; filter on location_type.
select
    location_id   as store_key,
    location_name as store_name,
    location_type,
    region,
    format,
    is_pilot,
    is_legacy_pos
from {{ ref('stg_location') }}
