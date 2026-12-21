select customer_token, transaction_id, txn_date, location_id, channel, category, net_amount
from {{ source('stage', 'customer_txn') }}
