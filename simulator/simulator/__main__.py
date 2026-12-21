"""Entry point: `python -m simulator`."""
from __future__ import annotations

import json
import logging
import os
import pickle
import sys
from datetime import date, datetime, timezone

from .catalog import build_catalog
from .config import Config
from .engine import Engine, SimState
from .history import PoNumbers, write_eod_history, write_loyalty_history, write_master_data, write_po_history
from .sinks import EventSink, LandingWriter

log = logging.getLogger("simulator")


def main() -> int:
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s", stream=sys.stdout)
    cfg = Config.from_env()
    cfg.state_dir.mkdir(parents=True, exist_ok=True)
    marker = cfg.state_dir / "initialised.json"
    state_path = cfg.state_dir / "state.pkl"

    if marker.exists():
        info = json.loads(marker.read_text())
        base_day = date.fromisoformat(info["base_day"])
        if info.get("seed") != cfg.seed:
            log.warning("SIM_SEED changed since initialisation (%s -> %s); keeping the original seed", info.get("seed"), cfg.seed)
        seed = info.get("seed", cfg.seed)
    else:
        base_day, seed = datetime.now(timezone.utc).date(), cfg.seed

    cat = build_catalog(stores=cfg.stores, products=cfg.products, suppliers=cfg.suppliers, customers=cfg.customers,
                        events_per_second=cfg.events_per_second, seed=seed, today=base_day)
    out = LandingWriter(cfg.landing_dir)
    sink = EventSink(cfg.kafka_bootstrap, cfg.dry_run, cfg.state_dir / "dry_run")
    sink.wait_ready()

    if marker.exists() and state_path.exists():
        with state_path.open("rb") as fh:
            state: SimState = pickle.load(fh)
        engine = Engine(cfg, cat, state, sink, out)
        log.info("resumed simulator state from %s", state_path)
    else:
        state = SimState()
        engine = Engine(cfg, cat, state, sink, out)
        if not marker.exists():
            now = datetime.now(timezone.utc)
            log.info("first start: writing master data and %d days of history", cfg.history_days)
            write_master_data(cat, out, now)
            numbers = PoNumbers()
            state.open_lines = write_po_history(cat, out, base_day, numbers, seed)
            state.numbers = numbers
            state.inflight = {(l.product_id, l.location_id) for l in state.open_lines}
            write_loyalty_history(cat, out, base_day, cfg.history_days, seed)
            write_eod_history(cat, out, base_day, cfg.history_days, seed)
        engine.opening_stock()
        engine.save(state_path)
        marker.write_text(json.dumps({"base_day": base_day.isoformat(), "seed": seed}))

    engine.run(state_path, run_seconds=int(os.environ.get("SIM_RUN_SECONDS", "0")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
