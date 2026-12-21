-- Pseudonymous customers: tokens only, never raw identifiers.
select
    customer_token,
    match_method,
    match_confidence,
    consent_marketing,
    consent_matching,
    consent_updated_at,
    home_state,
    joined_date
from {{ ref('stg_customer_token') }}
