# Built inside the Audio2Face-3D SDK tree: the Dockerfile copies this folder to
# audio2face-sdk/source/samples/a2f-serve and adds it to the samples list, so
# it gets the SDK's compile definitions, CUDA and TensorRT discovery for free.
add_executable(a2f-serve)

set_target_properties(a2f-serve PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/a2f-serve-bin
    BUILD_RPATH "$ORIGIN"
    INSTALL_RPATH "$ORIGIN"
)

target_sources(a2f-serve PRIVATE
    a2f_serve.cpp
)

target_link_libraries(a2f-serve PRIVATE
    audio2x
)
