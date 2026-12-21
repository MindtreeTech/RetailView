FROM python:3.12-slim-bookworm

# Java 17 for Spark 4.0 (default-jre-headless is OpenJDK 17 on Debian 12).
RUN apt-get update \
 && apt-get install -y --no-install-recommends default-jre-headless procps \
 && rm -rf /var/lib/apt/lists/*
ENV JAVA_HOME=/usr/lib/jvm/default-java \
    PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    PYSPARK_PYTHON=python PYSPARK_DRIVER_PYTHON=python \
    SPARK_JARS_DIR=/opt/spark-jars

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Resolve Delta / Kafka / JDBC jars at build time (no network needed at run time).
COPY retailview_pipelines ./retailview_pipelines
COPY scripts ./scripts
RUN python scripts/fetch_jars.py /opt/spark-jars && rm -rf /tmp/ivy /root/.ivy2*

# The landing volume is shared with the simulator (uid 1000). Whichever container mounts the
# empty named volume first sets its owner, so both images ship the folder owned by uid 1000.
RUN mkdir -p /data/landing && chown 1000:1000 /data/landing

VOLUME ["/data/lake"]
EXPOSE 4040
CMD ["python", "-m", "retailview_pipelines"]
