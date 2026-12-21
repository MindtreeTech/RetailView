"""Build-time helper: download the Delta, Kafka and SQL Server JDBC jars into a folder, so the runtime
container needs no network. Usage: python fetch_jars.py /opt/spark-jars

The list is explicit (no Ivy resolution at build time): it is PACKAGES in retailview_pipelines/spark.py
plus their runtime dependencies that PySpark 4.0.1 does not already ship in pyspark/jars
(antlr4-runtime, lz4, snappy, zstd, slf4j, jsr305, scala-parallel-collections are bundled).
Each download is checked against the SHA-1 pinned here. Update both lists together when upgrading.
"""
import hashlib
import os
import sys
import time
import urllib.request

MAVEN = os.environ.get("MAVEN_REPO", "https://repo1.maven.org/maven2")

# group, artifact, version, sha1
JARS = [
    ("io.delta", "delta-spark_2.13", "4.0.1", "3e469898dc4ed083c735ae360beb063adcd12e9d"),
    ("io.delta", "delta-storage", "4.0.1", "ebc5384d953c1d70d0ce4ceee42892da74051a81"),
    ("org.apache.spark", "spark-sql-kafka-0-10_2.13", "4.0.1", "75ffc494b738b91fc675fe087ac57417ac408a29"),
    ("org.apache.spark", "spark-token-provider-kafka-0-10_2.13", "4.0.1", "398ca8e587f74a0677f6c0a9ff73b4cbdee1f1e4"),
    ("org.apache.kafka", "kafka-clients", "3.9.1", "86ca079953ed5606257ff298c24666b26da6985b"),
    ("org.apache.commons", "commons-pool2", "2.12.0", "458563f69fbdaebf7daadfe10dc3a22e42a7de50"),
    ("com.microsoft.sqlserver", "mssql-jdbc", "12.10.1.jre11", "5610b9aaace828a3d18908293b30163241513157"),
]


def fetch(url: str, attempts: int = 4) -> bytes:
    for i in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(url, timeout=60) as resp:
                return resp.read()
        except OSError as exc:  # URLError, HTTPError, timeouts
            if i == attempts:
                raise RuntimeError(f"download failed after {attempts} attempts: {url}: {exc}") from exc
            print(f"retry {i} for {url}: {exc}", flush=True)
            time.sleep(5 * i)
    raise AssertionError("unreachable")


def main(target: str) -> None:
    os.makedirs(target, exist_ok=True)
    for group, artifact, version, sha1 in JARS:
        name = f"{artifact}-{version}.jar"
        url = f"{MAVEN}/{group.replace('.', '/')}/{artifact}/{version}/{name}"
        data = fetch(url)
        digest = hashlib.sha1(data).hexdigest()
        if digest != sha1:
            raise RuntimeError(f"checksum mismatch for {name}: expected {sha1}, got {digest}")
        with open(os.path.join(target, name), "wb") as fh:
            fh.write(data)
        print(f"{name}  {len(data):>10,} bytes  sha1 ok", flush=True)
    print(f"copied {len(JARS)} jars to {target}")


if __name__ == "__main__":
    main(sys.argv[1])
