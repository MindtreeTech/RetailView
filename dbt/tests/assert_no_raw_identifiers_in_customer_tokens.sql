-- Privacy: customer tokens are opaque hex strings; anything that looks like an e-mail or phone fails the build.
select customer_token
from {{ ref('dim_customer_token') }}
where customer_token like '%@%'
   or {{ dbt.length('customer_token') }} <> 32
