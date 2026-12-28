# The unmodified OrcaSlicer release for x86-64, its official printer profiles
# made complete, and a small server in front. See README.md.
#
# To update OrcaSlicer: change ORCA_VERSION and the two checksums. The build
# slices a real part for every printer, so a profile that broke stops it here.
FROM ubuntu:24.04
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \
        ca-certificates curl libwebkit2gtk-4.1-0 libopengl0 libglu1-mesa libegl1 libgl1 \
        libgstreamer-plugins-base1.0-0 libsecret-1-0 libdbus-1-3 libsm6 libice6 \
        python3-fastapi python3-httpx python3-uvicorn uvicorn >/dev/null \
    && rm -rf /var/lib/apt/lists/*

ARG ORCA_VERSION=2.5.4
ARG APPIMAGE_SHA256=aea86c5739040cec064a9e39b60ed3ac2eaa9e8955d2f5a72a2dc021cb91f594
ARG SOURCE_SHA256=ad7cd914c98f879152ed85c90e36209cd922ee88c19f8bee56d98171e817290d
RUN set -eu; cd /tmp; \
    curl -fsSL -o orca.AppImage "https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v${ORCA_VERSION}/OrcaSlicer_Linux_AppImage_Ubuntu2404_V${ORCA_VERSION}.AppImage"; \
    echo "${APPIMAGE_SHA256}  orca.AppImage" | sha256sum -c -; \
    chmod +x orca.AppImage; ./orca.AppImage --appimage-extract >/dev/null; \
    rm orca.AppImage; mv squashfs-root /opt/orca; chmod -R a+rX /opt/orca

WORKDIR /app
COPY profiles.py /app/
RUN set -eu; mkdir /tmp/source; cd /tmp/source; \
    curl -fsSL "https://github.com/OrcaSlicer/OrcaSlicer/archive/refs/tags/v${ORCA_VERSION}.tar.gz" -o ../source.tar.gz; \
    echo "${SOURCE_SHA256}  ../source.tar.gz" | sha256sum -c -; \
    tar xzf ../source.tar.gz --wildcards --strip-components=2 '*/resources/profiles/*.json'; \
    python3 /app/profiles.py profiles /opt/profiles >/dev/null; chmod -R a+rX /opt/profiles; \
    rm -rf /tmp/source /tmp/source.tar.gz

COPY worker_security.py gcode_check.py slicing.py main.py test_gcode_check.py test_slice.py /app/
USER nobody
RUN python3 test_gcode_check.py && python3 test_slice.py
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
