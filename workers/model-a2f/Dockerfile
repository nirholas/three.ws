# Audio2Face-3D SDK (MIT) built against CUDA 12.9 and TensorRT 10.13, plus the
# FastAPI service. The model is not in the image: mount it at /weights.

ARG CUDA_VERSION=12.9.1
# The SDK supports TensorRT 10.13 to below 11, and CUDA 12.8 to below 13.
ARG TRT_PIN=10.13.*+cuda12.9
ARG SDK_COMMIT=1ca0f02535ed774f5dbcd724a31cd486368dc783

FROM nvidia/cuda:${CUDA_VERSION}-devel-ubuntu22.04 AS build
ARG TRT_PIN
ARG SDK_COMMIT
ENV DEBIAN_FRONTEND=noninteractive

RUN printf 'Package: libnvinfer* libnvonnxparsers* tensorrt*\nPin: version %s\nPin-Priority: 1001\n' "${TRT_PIN}" \
      > /etc/apt/preferences.d/tensorrt \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git unzip python3 build-essential \
      libnvinfer-dev libnvinfer-headers-dev libnvinfer-plugin-dev libnvinfer-headers-plugin-dev libnvonnxparsers-dev \
 && rm -rf /var/lib/apt/lists/*

# FindTensorRT looks under <root>/include and <root>/lib; Ubuntu's packages
# use the multiarch folders, so give it one root that holds both.
RUN mkdir -p /opt/tensorrt \
 && ln -s /usr/include/x86_64-linux-gnu /opt/tensorrt/include \
 && ln -s /usr/lib/x86_64-linux-gnu /opt/tensorrt/lib
ENV TENSORRT_ROOT_DIR=/opt/tensorrt

WORKDIR /src
RUN git init -q sdk \
 && cd sdk \
 && git remote add origin https://github.com/NVIDIA/Audio2Face-3D-SDK.git \
 && git fetch -q --depth 1 origin ${SDK_COMMIT} \
 && git checkout -q FETCH_HEAD \
 && ./fetch_deps.sh release

COPY native /src/sdk/audio2face-sdk/source/samples/a2f-serve
RUN echo 'add_subdirectory(a2f-serve)' >> /src/sdk/audio2face-sdk/source/samples/CMakeLists.txt

# The SDK's default list of GPU architectures covers Turing to Blackwell.
RUN cd /src/sdk \
 && _deps/build-deps/cmake/bin/cmake -S . -B _build/release -G Ninja \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_MAKE_PROGRAM=/src/sdk/_deps/build-deps/ninja/ninja \
 && _deps/build-deps/cmake/bin/cmake --build _build/release --target a2f-serve -j"$(nproc)" \
 && mkdir -p /opt/a2f/bin /opt/a2f/licenses \
 && cp _build/release/a2f-serve-bin/a2f-serve /opt/a2f/bin/ \
 && find _build/release -name 'libaudio2x.so*' -exec cp -P {} /opt/a2f/bin/ \; \
 && cp -r LICENSE.txt licenses/. /opt/a2f/licenses/ \
 && dpkg-query -W -f='${Version}' libnvinfer10 > /opt/a2f/tensorrt-version

FROM nvidia/cuda:${CUDA_VERSION}-runtime-ubuntu22.04
ARG TRT_PIN
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# The TensorRT runtime loads an engine; trtexec builds one.
RUN printf 'Package: libnvinfer* libnvonnxparsers* tensorrt*\nPin: version %s\nPin-Priority: 1001\n' "${TRT_PIN}" \
      > /etc/apt/preferences.d/tensorrt \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      libnvinfer10 libnvinfer-plugin10 libnvonnxparsers10 libnvinfer-bin \
      python3 python3-pip \
 && rm -rf /var/lib/apt/lists/*
ENV PATH=/usr/src/tensorrt/bin:${PATH}

COPY --from=build /opt/a2f /opt/a2f
# Fail here, not at run time, if the TensorRT version differs from the one the
# program was built with or a library is missing.
RUN test "$(dpkg-query -W -f='${Version}' libnvinfer10)" = "$(cat /opt/a2f/tensorrt-version)" \
 && command -v trtexec \
 && ldd /opt/a2f/bin/a2f-serve | grep -v 'libcuda.so' | (! grep 'not found')

WORKDIR /app
COPY requirements.txt .
RUN pip3 install --no-cache-dir -r requirements.txt
COPY main.py engine_cache.py native_proc.py worker_security.py ./

# The service handles input from strangers, so it does not run as root. A named
# volume mounted at /engines inherits the owner.
RUN useradd --uid 10001 --create-home app \
 && mkdir /engines && chown app:app /engines
USER app

EXPOSE 8080
CMD ["python3", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]
