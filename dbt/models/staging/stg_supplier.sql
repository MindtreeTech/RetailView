select supplier_id, supplier_name, category
from {{ source('stage', 'supplier') }}
