# API + MCP server: downloads inputs (SSRF-guarded), serves files and the preview page.
# No ffmpeg and no models here; the worker does all media work.
#
#   docker build -f deploy/api.Dockerfile -t three-ws-motion-api .

FROM python:3.12-slim-bookworm AS deps
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
COPY requirements/api.txt /tmp/req.txt
RUN pip install --no-deps --target /opt/py -r /tmp/req.txt

FROM python:3.12-slim-bookworm
RUN useradd --uid 10001 --create-home --home-dir /home/v2m --shell /usr/sbin/nologin v2m \
    && install -d -o 10001 -g 10001 -m 0700 /data
COPY --from=deps /opt/py /opt/py
COPY src/v2m /opt/app/v2m
COPY LICENSE NOTICE /opt/app/
ENV PYTHONPATH=/opt/py:/opt/app PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    V2M_DATA=/data V2M_HOST=0.0.0.0 V2M_PORT=8080
RUN python -c "import v2m.service.server"
USER 10001
WORKDIR /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=4).status == 200 else 1)"
CMD ["python", "-m", "v2m.service.server"]
