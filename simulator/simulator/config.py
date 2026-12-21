"""Simulator configuration, read from environment variables (see docs/CONTRACT.md section 3)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))


@dataclass(frozen=True)
class Config:
    kafka_bootstrap: str
    landing_dir: Path
    state_dir: Path
    stores: int
    products: int
    suppliers: int
    customers: int
    events_per_second: float      # peak POS + online transactions per second, all locations
    history_days: int
    seed: int
    file_interval_seconds: int    # cadence of ERP / CRM / supplier files and replenishment
    legacy_flush_seconds: int     # legacy-POS file drop cadence
    dry_run: bool                 # write Kafka messages to files instead (local testing)

    @staticmethod
    def from_env() -> "Config":
        return Config(
            kafka_bootstrap=os.environ.get("KAFKA_BOOTSTRAP", "localhost:19092"),
            landing_dir=Path(os.environ.get("LANDING_DIR", "/data/landing")),
            state_dir=Path(os.environ.get("SIM_STATE_DIR", "/data/simstate")),
            stores=_int("SIM_STORES", 50),
            products=_int("SIM_PRODUCTS", 2000),
            suppliers=_int("SIM_SUPPLIERS", 40),
            customers=_int("SIM_CUSTOMERS", 20000),
            events_per_second=float(os.environ.get("SIM_EVENTS_PER_SECOND", 20)),
            history_days=_int("SIM_HISTORY_DAYS", 400),
            seed=_int("SIM_SEED", 42),
            file_interval_seconds=_int("SIM_FILE_INTERVAL_SECONDS", 3600),
            legacy_flush_seconds=_int("SIM_LEGACY_FLUSH_SECONDS", 300),
            dry_run=os.environ.get("SIM_DRY_RUN", "0") == "1",
        )
