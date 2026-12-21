FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY simulator ./simulator

RUN useradd --uid 1000 --create-home sim && mkdir -p /data/landing /data/simstate && chown -R sim /data
USER sim
CMD ["python", "-m", "simulator"]
