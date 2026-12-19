# Capture worker: ffmpeg (LGPL build, pinned) + BlazePose models on LiteRT + the solver.
# Runs with NO network in production (compose: network_mode none).
#
#   docker build -f deploy/worker.Dockerfile -t three-ws-motion-worker .

# ---------------------------------------------------------------------------- ffmpeg
# Built from a pinned release tarball (SHA-256 checked) WITHOUT --enable-gpl or nonfree
# parts, so the binary is LGPL-2.1+. Only the demuxers/decoders/filters the service uses
# are compiled in. Decoders: H.264, HEVC, VP8, VP9, MPEG-4 part 2 (native) and AV1
# (libdav1d, BSD-2). Encoder: VP9 via libvpx (BSD-3) for the silent preview copy.
FROM debian:bookworm-slim AS ffmpeg
ARG FFMPEG_VERSION=7.1.6
ARG FFMPEG_SHA256=d1406dea139dba8b99409d78222272fe25fe30cc5dad7e11c70874f45e4ed17f
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl xz-utils build-essential nasm pkg-config libvpx-dev libdav1d-dev zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
RUN curl -fsSL -o ffmpeg.tar.xz "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" \
    && echo "${FFMPEG_SHA256}  ffmpeg.tar.xz" | sha256sum -c - \
    && tar xf ffmpeg.tar.xz && mv "ffmpeg-${FFMPEG_VERSION}" src
RUN cd src && ./configure \
        --prefix=/opt/ffmpeg --disable-debug --disable-doc --disable-ffplay --disable-network \
        --disable-autodetect --disable-everything \
        --enable-zlib --enable-libvpx --enable-libdav1d \
        --enable-protocol=file,pipe \
        --enable-demuxer=mov,matroska \
        --enable-muxer=webm,rawvideo \
        --enable-parser=h264,hevc,vp8,vp9,av1,mpeg4video \
        --enable-decoder=h264,hevc,vp8,vp9,mpeg4,libdav1d \
        --enable-encoder=libvpx_vp9,rawvideo \
        --enable-bsf=vp9_superframe,vp9_superframe_split,h264_mp4toannexb,hevc_mp4toannexb \
        --enable-filter=fps,scale,format,transpose,hflip,vflip,null,setsar,trim,setpts \
        --enable-swscale --enable-avfilter \
    && make -j"$(nproc)" && make install
# License gate: the binary must report LGPL and its configuration must not enable GPL or nonfree parts.
RUN /opt/ffmpeg/bin/ffmpeg -hide_banner -L > /tmp/license.txt 2>&1; cat /tmp/license.txt; \
    tr -s ' \n' ' ' < /tmp/license.txt | grep -q "GNU Lesser General Public License as published" \
    && ! /opt/ffmpeg/bin/ffmpeg -hide_banner -buildconf 2>&1 | grep -E -- "--enable-(gpl|nonfree)"

# ---------------------------------------------------------------------------- python deps
FROM python:3.12-slim-bookworm AS deps
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
COPY requirements/worker.txt /tmp/req.txt
RUN pip install --no-deps --target /opt/py -r /tmp/req.txt

# ---------------------------------------------------------------------------- models + assets
FROM python:3.12-slim-bookworm AS models
COPY scripts/fetch_models.py /tmp/fetch_models.py
RUN python /tmp/fetch_models.py /models full lite heavy

# ---------------------------------------------------------------------------- runtime
FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libvpx7 libdav1d6 zlib1g \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --create-home --home-dir /home/v2m --shell /usr/sbin/nologin v2m \
    && install -d -o 10001 -g 10001 -m 0700 /data
COPY --from=ffmpeg /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe /usr/local/bin/
COPY --from=deps /opt/py /opt/py
COPY --from=models /models /models
COPY src/v2m /opt/app/v2m
COPY LICENSE NOTICE /opt/app/
ENV PYTHONPATH=/opt/py:/opt/app PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    V2M_MODELS=/models V2M_DATA=/data V2M_FFMPEG=/usr/local/bin/ffmpeg V2M_FFPROBE=/usr/local/bin/ffprobe
# Fail the build if anything the worker needs is missing.
RUN python -c "import v2m.service.worker, v2m.pipeline, ai_edge_litert.interpreter, PIL" \
    && ffmpeg -hide_banner -decoders | grep -q libdav1d && ffmpeg -hide_banner -encoders | grep -q libvpx-vp9
USER 10001
WORKDIR /data
CMD ["python", "-m", "v2m.service.worker"]
