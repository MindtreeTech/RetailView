select
    location_id,
    location_name,
    location_type,
    region,
    format,
    is_pilot,
    is_legacy_pos
from {{ source('stage', 'location') }}
