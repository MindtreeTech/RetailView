"""Build-time helper: resolve Delta, Kafka and SQL Server JDBC jars (with dependencies) into a folder,
so the runtime container needs no network. Usage: python fetch_jars.py /opt/spark-jars"""
import glob
import os
import shutil
import sys

from pyspark.sql import SparkSession

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from retailview_pipelines.spark import PACKAGES  # noqa: E402

target = sys.argv[1]
ivy = "/tmp/ivy"
spark = (SparkSession.builder.master("local[1]").appName("fetch-jars")
         .config("spark.jars.packages", ",".join(PACKAGES))
         .config("spark.jars.ivy", ivy).getOrCreate())
spark.range(1).count()
spark.stop()
os.makedirs(target, exist_ok=True)
jars = glob.glob(os.path.join(ivy, "jars", "*.jar"))
for j in jars:
    shutil.copy(j, target)
print(f"copied {len(jars)} jars to {target}")
