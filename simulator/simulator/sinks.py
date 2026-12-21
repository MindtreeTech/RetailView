"""Output sinks: Kafka (Event Hubs Kafka endpoint in production) and landing files (Data Factory / SFTP)."""
from __future__ import annotations

import csv
import json
import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Sequence

log = logging.getLogger(__name__)


def file_ts(now: datetime | None = None) -> str:
    """File timestamp `YYYYMMDDTHHMMSSmmm` (UTC, milliseconds) used in landing file names."""
    ts = now or datetime.now(timezone.utc)
    return ts.strftime("%Y%m%dT%H%M%S") + f"{ts.microsecond // 1000:03d}"


def iso(ts: datetime) -> str:
    return ts.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{ts.microsecond // 1000:03d}Z"


class LandingWriter:
    """Writes complete files atomically: `<name>.tmp` then rename, so readers never see partial files."""

    def __init__(self, root: Path) -> None:
        self.root = root

    def _final(self, source: str, name: str) -> tuple[Path, Path]:
        folder = self.root / source
        folder.mkdir(parents=True, exist_ok=True)
        final = folder / name
        n = 1
        while final.exists():                      # never overwrite a delivered file
            stem, dot, ext = name.rpartition(".")
            final = folder / f"{stem}{n:02d}.{ext}"
            n += 1
        return final.with_name(final.name + ".tmp"), final

    def write_csv(self, source: str, name: str, header: Sequence[str], rows: Iterable[Sequence[Any]]) -> int:
        tmp, final = self._final(source, name)
        n = 0
        with tmp.open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(header)
            for r in rows:
                w.writerow(["" if v is None else (int(v) if isinstance(v, bool) else v) for v in r])
                n += 1
        os.replace(tmp, final)
        log.info("landing file %s/%s (%d rows)", source, name, n)
        return n

    def write_jsonl(self, source: str, name: str, records: Iterable[dict]) -> int:
        tmp, final = self._final(source, name)
        n = 0
        with tmp.open("w", encoding="utf-8") as fh:
            for r in records:
                fh.write(json.dumps(r, separators=(",", ":")) + "\n")
                n += 1
        os.replace(tmp, final)
        return n


class EventSink:
    """Kafka producer with back-pressure handling. In dry-run mode messages go to JSONL files."""

    def __init__(self, bootstrap: str, dry_run: bool, dry_dir: Path) -> None:
        self.dry_run = dry_run
        self.sent = 0
        if dry_run:
            dry_dir.mkdir(parents=True, exist_ok=True)
            self._files: dict[str, Any] = {}
            self._dry_dir = dry_dir
            self._producer = None
        else:
            from confluent_kafka import Producer  # imported lazily so tests run without librdkafka
            conf: dict[str, Any] = {
                "bootstrap.servers": bootstrap,
                "linger.ms": 50,
                "batch.num.messages": 5000,
                "queue.buffering.max.messages": 500_000,
                "compression.type": "lz4",
                "enable.idempotence": False,   # duplicates are injected on purpose
                "client.id": "retailview-simulator",
            }
            # Azure Event Hubs Kafka endpoint: SASL_SSL with username "$ConnectionString" and the
            # namespace connection string as password. Event Hubs does not accept lz4.
            sasl_password = os.environ.get("KAFKA_SASL_PASSWORD")
            if sasl_password:
                conf.update({
                    "security.protocol": "SASL_SSL",
                    "sasl.mechanisms": "PLAIN",
                    "sasl.username": os.environ.get("KAFKA_SASL_USERNAME", "$ConnectionString"),
                    "sasl.password": sasl_password,
                    "compression.type": "gzip",
                })
            self._producer = Producer(conf)

    def wait_ready(self, timeout_s: int = 300) -> None:
        if self.dry_run:
            return
        deadline = time.time() + timeout_s
        while True:
            try:
                md = self._producer.list_topics(timeout=5)
                missing = {"pos-sales", "stock-movements", "store-traffic"} - set(md.topics)
                if not missing:
                    return
                log.info("waiting for topics %s", missing)
            except Exception as exc:  # noqa: BLE001 - broker not up yet
                log.info("waiting for Kafka: %s", exc)
            if time.time() > deadline:
                raise RuntimeError("Kafka not ready")
            time.sleep(3)

    def send(self, topic: str, key: str, value: dict) -> None:
        payload = json.dumps(value, separators=(",", ":"))
        self.sent += 1
        if self.dry_run:
            fh = self._files.get(topic)
            if fh is None:
                fh = self._files[topic] = (self._dry_dir / f"{topic}.jsonl").open("a", encoding="utf-8")
            fh.write(payload + "\n")
            return
        while True:
            try:
                self._producer.produce(topic, key=key.encode(), value=payload.encode())
                break
            except BufferError:
                self._producer.poll(0.5)
        if self.sent % 1000 == 0:
            self._producer.poll(0)

    def flush(self) -> None:
        if self.dry_run:
            for fh in self._files.values():
                fh.flush()
        else:
            self._producer.flush(30)
