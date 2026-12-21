"""Pipeline settings from environment variables (docs/CONTRACT.md section 3).

Production mapping: LAKE_DIR is an abfss:// path on ADLS Gen2, KAFKA_BOOTSTRAP the Event Hubs Kafka endpoint
(with KAFKA_SASL_JAAS_CONFIG set), and the RV_PIPELINE_DB_* values come from Key Vault-backed secret scopes.
"""
from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    db_host: str
    db_port: int
    db_name: str
    db_user: str
    db_password: str
    kafka_bootstrap: str
    kafka_sasl_jaas: str | None
    landing_dir: str
    lake_dir: str
    tokenisation_key: str
    batch_interval_seconds: int
    dq_interval_seconds: int
    stock_snapshot_interval_seconds: int
    driver_memory: str
    jars_dir: str
    stream_trigger_seconds: int
    db_trust_server_certificate: bool = True   # local SQL Server uses a self-signed certificate; Azure SQL: false

    @staticmethod
    def from_env() -> "Settings":
        e = os.environ.get
        return Settings(
            db_host=e("RV_DB_HOST", "localhost"),
            db_port=int(e("RV_DB_PORT", "1433")),
            db_name=e("RV_DB_NAME", "RetailView"),
            db_user=e("RV_PIPELINE_DB_USER", "rv_pipeline"),
            db_password=e("RV_PIPELINE_DB_PASSWORD", ""),
            kafka_bootstrap=e("KAFKA_BOOTSTRAP", "localhost:19092"),
            kafka_sasl_jaas=e("KAFKA_SASL_JAAS_CONFIG") or None,
            landing_dir=e("LANDING_DIR", "/data/landing"),
            lake_dir=e("LAKE_DIR", "/data/lake"),
            tokenisation_key=e("TOKENISATION_KEY", ""),
            batch_interval_seconds=int(e("BATCH_INTERVAL_SECONDS", "300")),
            dq_interval_seconds=int(e("DQ_INTERVAL_SECONDS", "1800")),
            stock_snapshot_interval_seconds=int(e("STOCK_SNAPSHOT_INTERVAL_SECONDS", "3600")),
            driver_memory=e("SPARK_DRIVER_MEMORY", "3g"),
            jars_dir=e("SPARK_JARS_DIR", "/opt/spark-jars"),
            stream_trigger_seconds=int(e("STREAM_TRIGGER_SECONDS", "30")),
            db_trust_server_certificate=e("RV_DB_TRUST_SERVER_CERTIFICATE", "true").lower() == "true",
        )

    @property
    def jdbc_url(self) -> str:
        return (f"jdbc:sqlserver://{self.db_host}:{self.db_port};databaseName={self.db_name};"
                f"encrypt=true;trustServerCertificate={'true' if self.db_trust_server_certificate else 'false'};"
                "loginTimeout=30")

    def path(self, layer: str, name: str) -> str:
        """Delta table location, e.g. path('silver', 'sales_lines')."""
        return f"{self.lake_dir.rstrip('/')}/{layer}/{name}"

    def checkpoint(self, name: str) -> str:
        return f"{self.lake_dir.rstrip('/')}/_checkpoints/{name}"
