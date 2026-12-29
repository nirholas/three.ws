// a2f_serve: a long-lived Audio2Face-3D process, driven by native_proc.py.
//
// Built on NVIDIA's Audio2Face-3D SDK and based in part on its samples:
//   Copyright (c) 2025 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
//   MIT License, see LICENSE-Audio2Face-3D-SDK.txt.
//
// main.py starts this once and keeps it. The regression
// blendshape bundle (network, TensorRT engine, solvers) is loaded at start, so
// a request only pays for inference.
//
// Protocol (stdin/stdout, one request at a time):
//   start   argv: a2f_serve <model.json>
//           out:  one line  READY <weightCount> <emotionSize> <fpsNum> <fpsDen> <samplingRate>
//                 then <weightCount> lines, one pose name each
//           or    one line  FAIL <reason>   and exit code 1
//   request in:   one line  ANIMATE <nSamples> <nEmotion> <e0> ... <eN-1>
//                 then nSamples little-endian float32 PCM samples in -1..1 at 16 kHz
//           out:  one line  FRAMES <nFrames> <weightCount> <inferenceMs>
//                 then nFrames lines  <timestampSamples> <w0> ... <wK-1>
//           or    one line  ERROR <reason>
//   QUIT on stdin, or EOF, ends the process.
//
// Diagnostics go to stderr only; stdout carries the protocol.

#include "audio2face/audio2face.h"
#include "audio2x/cuda_utils.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <vector>

namespace {

struct Destroyer {
  template <typename T> void operator()(T* obj) const { obj->Destroy(); }
};
template <typename T> using UniquePtr = std::unique_ptr<T, Destroyer>;

struct Frame {
  std::int64_t timestamp;
  std::vector<float> weights;
};

struct Collector {
  std::mutex lock;
  std::vector<Frame> frames;
  std::string error;
};

void OnHostResults(void* userdata, const nva2f::IBlendshapeExecutor::HostResults& results, std::error_code errorCode) {
  auto& c = *static_cast<Collector*>(userdata);
  std::lock_guard<std::mutex> guard(c.lock);
  if (errorCode) {
    if (c.error.empty()) c.error = errorCode.message();
    return;
  }
  const float* data = results.weights.Data();
  c.frames.push_back(Frame{
      static_cast<std::int64_t>(results.timeStampCurrentFrame),
      std::vector<float>(data, data + results.weights.Size()),
  });
}

void Fail(const std::string& reason) {
  std::cout << "FAIL " << reason << std::endl;
  std::exit(1);
}

std::string OneLine(std::string s) {
  std::replace(s.begin(), s.end(), '\n', ' ');
  std::replace(s.begin(), s.end(), '\r', ' ');
  return s;
}

bool ReadExact(void* dst, std::size_t bytes) {
  return std::fread(dst, 1, bytes, stdin) == bytes;
}

// A malformed header must not ask for gigabytes. main.py caps A2F_MAX_SECONDS
// at the same 120 s.
constexpr std::size_t kMaxSamples = 16000 * 120;
constexpr std::size_t kMaxEmotion = 1024;

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) Fail("usage: a2f_serve <model.json>");
  std::ios::sync_with_stdio(true);

  if (auto err = nva2x::SetCudaDeviceIfNeeded(0)) Fail("cuda device: " + err.message());

  // Skin only: the answer is the 52 ARKit skin poses, without the tongue solve.
  // CPU solver: results arrive on the host through the callback, and for one
  // track of 52 poses the solve is not the bottleneck; the network runs on the
  // GPU through TensorRT either way.
  UniquePtr<nva2f::IBlendshapeExecutorBundle> bundle(nva2f::ReadRegressionBlendshapeSolveExecutorBundle(
      1, argv[1], nva2f::IGeometryExecutor::ExecutionOption::Skin, false, 30, 1, nullptr, nullptr));
  if (!bundle) Fail("could not load the regression blendshape bundle from " + std::string(argv[1]));

  auto& executor = bundle->GetExecutor();
  if (executor.GetResultType() != nva2f::IBlendshapeExecutor::ResultsType::HOST)
    Fail("executor does not return host results");

  Collector collector;
  if (auto err = executor.SetResultsCallback(OnHostResults, &collector)) Fail("results callback: " + err.message());

  std::vector<std::string> poseNames;
  nva2f::IBlendshapeSolver* skinSolver = nullptr;
  if (auto err = nva2f::GetExecutorSkinSolver(executor, 0, &skinSolver)) Fail("skin solver: " + err.message());
  if (!skinSolver) Fail("bundle has no skin solver");
  for (int i = 0; i < skinSolver->NumBlendshapePoses(); ++i) {
    const char* name = skinSolver->GetPoseName(static_cast<std::size_t>(i));
    poseNames.emplace_back(name ? name : "");
  }
  const std::size_t weightCount = executor.GetWeightCount();
  if (weightCount != poseNames.size()) Fail("weight count does not match the skin pose count");

  const std::size_t emotionSize = bundle->GetEmotionAccumulator(0).GetEmotionSize();
  std::size_t fpsNum = 0, fpsDen = 1;
  executor.GetFrameRate(fpsNum, fpsDen);

  std::cout << "READY " << weightCount << ' ' << emotionSize << ' ' << fpsNum << ' ' << fpsDen << ' '
            << executor.GetSamplingRate() << '\n';
  for (const auto& n : poseNames) std::cout << n << '\n';
  std::cout << std::flush;

  std::vector<float> audio;
  std::vector<float> emotion(emotionSize, 0.0f);
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line == "QUIT") break;
    std::istringstream in(line);
    std::string verb;
    std::size_t nSamples = 0, nEmotion = 0;
    in >> verb >> nSamples >> nEmotion;
    if (verb != "ANIMATE" || in.fail()) {
      std::cout << "ERROR bad request line" << std::endl;
      continue;
    }
    if (nSamples == 0 || nSamples > kMaxSamples || nEmotion > kMaxEmotion) {
      // The PCM that follows cannot be skipped safely without a sane length.
      std::cout << "ERROR count out of range" << std::endl;
      return 2;
    }
    std::fill(emotion.begin(), emotion.end(), 0.0f);
    for (std::size_t i = 0; i < nEmotion; ++i) {
      float v = 0.0f;
      in >> v;
      if (i < emotionSize) emotion[i] = std::max(0.0f, std::min(1.0f, v));
    }
    audio.resize(nSamples);
    if (!ReadExact(audio.data(), nSamples * sizeof(float))) {
      std::cout << "ERROR short audio read" << std::endl;
      return 2;
    }

    const auto started = std::chrono::steady_clock::now();
    {
      std::lock_guard<std::mutex> guard(collector.lock);
      collector.frames.clear();
      collector.error.clear();
    }

    std::error_code err;
    auto stream = bundle->GetCudaStream().Data();
    auto& audioAcc = bundle->GetAudioAccumulator(0);
    auto& emotionAcc = bundle->GetEmotionAccumulator(0);
    // Same reset order the SDK's own offline benchmark uses between runs.
    if (!err) err = executor.Reset(0);
    if (!err) err = emotionAcc.Reset();
    if (!err) err = audioAcc.Reset();
    if (!err) err = executor.Wait(0);
    // The applied emotion is constant over the clip: one key at timestamp 0.
    if (!err) err = emotionAcc.Accumulate(0, nva2x::HostTensorFloatConstView{emotion.data(), emotion.size()}, stream);
    if (!err) err = emotionAcc.Close();
    if (!err) err = audioAcc.Accumulate(nva2x::HostTensorFloatConstView{audio.data(), audio.size()}, stream);
    if (!err) err = audioAcc.Close();
    while (!err && nva2x::GetNbReadyTracks(executor) > 0) err = executor.Execute(nullptr);
    if (!err) err = executor.Wait(0);
    if (err) {
      std::cout << "ERROR " << OneLine(err.message()) << std::endl;
      continue;
    }

    const auto ms =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - started).count() / 1000.0;

    std::lock_guard<std::mutex> guard(collector.lock);
    if (!collector.error.empty()) {
      std::cout << "ERROR " << OneLine(collector.error) << std::endl;
      continue;
    }
    std::sort(collector.frames.begin(), collector.frames.end(),
              [](const Frame& a, const Frame& b) { return a.timestamp < b.timestamp; });
    std::ostringstream out;
    out.precision(5);
    out << "FRAMES " << collector.frames.size() << ' ' << weightCount << ' ' << ms << '\n';
    for (const auto& f : collector.frames) {
      out << f.timestamp;
      for (float w : f.weights) out << ' ' << w;
      out << '\n';
    }
    std::cout << out.str() << std::flush;
  }
  return 0;
}
