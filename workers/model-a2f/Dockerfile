# Self-hosted Audio2Face-3D worker: the open Audio2Face-3D SDK (MIT) built
# against CUDA 12.9 and TensorRT 10.13, plus a small FastAPI front.
#
# Weights are never in the image and never downloaded at request time: they
# are read from the gs://three-ws-model-weights gcsfuse mount (see
# cloudbuild.weights.yaml), and the TensorRT engine is cached beside them.

ARG CUDA_VERSION=12.9.1
# The SDK's supported window is TensorRT >= 10.13 and < 11, CUDA >= 12.8 and < 13.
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

# L4 is sm_89; 90/100/120 keep the binary valid on the larger Cloud Run GPUs.
RUN cd /src/sdk \
 && _deps/build-deps/cmake/bin/cmake -S . -B _build/release -G Ninja \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_MAKE_PROGRAM=/src/sdk/_deps/build-deps/ninja/ninja \
      "-DCMAKE_CUDA_ARCHITECTURES=89;90;100;120" \
 && _deps/build-deps/cmake/bin/cmake --build _build/release --target a2f-serve -j"$(nproc)" \
 && mkdir -p /opt/a2f/bin \
 && cp _build/release/a2f-serve-bin/a2f-serve /opt/a2f/bin/ \
 && find _build/release -name 'libaudio2x.so*' -exec cp -P {} /opt/a2f/bin/ \; \
 && dpkg-query -W -f='${Version}' libnvinfer10 > /opt/a2f/tensorrt-version

FROM nvidia/cuda:${CUDA_VERSION}-runtime-ubuntu22.04
ARG TRT_PIN
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1

# Runtime TensorRT (engine load) plus trtexec (engine build on a cache miss),
# pinned to the exact version the binary was linked against.
RUN printf 'Package: libnvinfer* libnvonnxparsers* tensorrt*\nPin: version %s\nPin-Priority: 1001\n' "${TRT_PIN}" \
      > /etc/apt/preferences.d/tensorrt \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      libnvinfer10 libnvinfer-plugin10 libnvonnxparsers10 libnvinfer-bin \
      python3 python3-pip \
 && rm -rf /var/lib/apt/lists/*
ENV PATH=/usr/src/tensorrt/bin:${PATH}

COPY --from=build /opt/a2f /opt/a2f
# The build stage recorded the libnvinfer version; the engine cache key uses it.
RUN test "$(dpkg-query -W -f='${Version}' libnvinfer10)" = "$(cat /opt/a2f/tensorrt-version)" \
 && command -v trtexec \
 && ldd /opt/a2f/bin/a2f-serve | grep -v 'libcuda.so' | (! grep 'not found')

WORKDIR /app
COPY requirements.txt .
RUN pip3 install --no-cache-dir -r requirements.txt
COPY main.py engine_cache.py native_proc.py worker_security.py ./

ENV A2F_SERVE_BIN=/opt/a2f/bin/a2f-serve
EXPOSE 8080
CMD ["python3", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
