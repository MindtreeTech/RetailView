# simulator

Generates realistic, deterministic RetailView source data for the local stack. It stands in for the store POS
systems, the online store, ERP, CRM, supplier portals and the end-of-day POS feed (docs/CONTRACT.md sections 4–5).

## What it produces

| Output | Where | Production source |
|---|---|---|
| `pos.sales`, `stock.movements`, `store.traffic` events | Redpanda (Kafka API) | Event Hubs |
| Legacy POS sales (JSONL every 5 min, about 10% of stores) | `landing/legacy_pos/` | SFTP drop |
| ERP masters: products, locations, suppliers, promotions, ranging, purchase orders | `landing/erp/` (hourly) | Data Factory |
| CRM customers and consent | `landing/crm/` (hourly) | Data Factory |
| Supplier deliveries | `landing/supplier/` (hourly) | Supplier portal / EDI |
| POS end-of-day totals | `landing/pos_eod/` (00:35 UTC for the day just ended) | POS back office |

On first start it writes master data and `SIM_HISTORY_DAYS` (400) of end-of-day history, loyalty history and
180 days of purchase-order and delivery history. It then runs live. State is pickled in `SIM_STATE_DIR`, so a
restart resumes; delete that volume to start over.

To exercise the pipelines it injects realistic faults:

- 1% duplicate events
- 2% late events
- 3% out-of-order events
- 2% returns
- lost sales when stock is out
- shrink and miscounted cycle counts
- planners who miss 30% of replenishments

## Running it

```bash
docker compose up -d simulator             # part of the full stack
# or, without Kafka:
SIM_DRY_RUN=1 LANDING_DIR=./out SIM_STATE_DIR=./state SIM_STORES=5 SIM_PRODUCTS=100 SIM_HISTORY_DAYS=30 \
  python -m simulator
```

Environment variables are listed in CONTRACT §3. Variables added here, all optional:

| Variable | Default | Purpose |
|---|---|---|
| `SIM_STATE_DIR` | `/data/simstate` | Where state is pickled between restarts |
| `SIM_FILE_INTERVAL_SECONDS` | `3600` | How often ERP, CRM and supplier files are written |
| `SIM_LEGACY_FLUSH_SECONDS` | `300` | How often the legacy POS file is flushed |
| `SIM_DRY_RUN` | `0` | `1` writes events as JSONL files instead of sending them to Kafka |
| `SIM_RUN_SECONDS` | – | Stop after this many seconds (for tests) |

Tests: `python -m pytest tests`.

## Notes and limitations

- All data is fictitious. Customer emails use `example.com`.
- Business dates are UTC. Store-level diurnal patterns follow Sydney time.
- Landing file names include milliseconds (`YYYYMMDDTHHMMSSmmm`), and a file is never overwritten.
- With the default sizes it produces about 720k transactions a day. Lower `SIM_EVENTS_PER_SECOND` or the store
  and product counts on small machines.
