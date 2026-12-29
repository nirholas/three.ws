# The bot: X Chat delivery, conversation, jobs, turntable rendering (OSMesa, CPU), STL export.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYOPENGL_PLATFORM=osmesa \
    DATA_DIR=/data

RUN apt-get update \
 && apt-get install -y --no-install-recommends libosmesa6 libgl1 ffmpeg ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

RUN useradd --system --uid 10001 --home /app forge
WORKDIR /app

COPY pyproject.toml README.md LICENSE ./
COPY forge_bot ./forge_bot
COPY sim ./sim
RUN pip install --no-cache-dir --upgrade "pip>=26.2" \
 && pip install --no-cache-dir . \
 && pip install --no-cache-dir --no-deps PyOpenGL==3.1.9 \
 && python -c "import chat_xdk; assert chat_xdk.__version__ == '0.8.4'" \
 && echo "18b2e711035aa4705ee281530a55dc2338ff05eed3d70ae16d54105282a75ed5  forge_bot/web/model-viewer.min.js" | sha256sum -c -

RUN mkdir -p /data && chown forge:forge /data && chmod 700 /data
USER forge
VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1

CMD ["python", "-m", "forge_bot.main"]
