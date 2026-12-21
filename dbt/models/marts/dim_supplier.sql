select supplier_id, supplier_name, category as primary_category
from {{ ref('stg_supplier') }}
