# Web build (Emscripten): compiles upstream main.c (unity build) as is, without touching its CMakeLists.
# Usage: emcmake cmake -S src -B build-web -DCTR_UPSTREAM=/path/to/patched-upstream
cmake_minimum_required(VERSION 3.20)
project(CTR-Web C)

set(CTR_UPSTREAM "" CACHE PATH "Upstream sources (patches applied)")
if(NOT EXISTS "${CTR_UPSTREAM}/main.c")
    message(FATAL_ERROR "CTR_UPSTREAM must point to the patched upstream sources")
endif()

# --- SDL3, vendored by upstream: Emscripten backend, WebGL (GLES) ---
# static library only
set(SDL_SHARED OFF CACHE BOOL "" FORCE)
set(SDL_STATIC ON CACHE BOOL "" FORCE)
# nothing to install or test
set(SDL_EXAMPLES OFF CACHE BOOL "" FORCE)
set(SDL_INSTALL OFF CACHE BOOL "" FORCE)
set(SDL_TESTS OFF CACHE BOOL "" FORCE)
set(SDL_TEST_LIBRARY OFF CACHE BOOL "" FORCE)
# parts the engine does not use (it draws with WebGL itself)
set(SDL_CAMERA OFF CACHE BOOL "" FORCE)
set(SDL_GPU OFF CACHE BOOL "" FORCE)
set(SDL_RENDER OFF CACHE BOOL "" FORCE)
set(SDL_VULKAN OFF CACHE BOOL "" FORCE)
add_subdirectory(${CTR_UPSTREAM}/externals/SDL ${CMAKE_BINARY_DIR}/SDL)

# --- Engine ---
add_executable(ctr_web ${CTR_UPSTREAM}/main.c)
set_target_properties(ctr_web PROPERTIES C_STANDARD 17 C_STANDARD_REQUIRED ON C_EXTENSIONS OFF SUFFIX ".js")
target_include_directories(ctr_web PRIVATE
    ${CTR_UPSTREAM}/include
    ${CTR_UPSTREAM}
    ${CMAKE_SOURCE_DIR})             # src/: web_*.c, web_*.h (#included by the patches)

# --- Defines ---
# no CTR_INTERNAL (upstream's developer build): its keys (F8 load state, F9 replay...) would act on one client only
# and desync an online race
target_compile_definitions(ctr_web PRIVATE
    CTR_NATIVE CTR_WEB
    CTR_NATIVE_VERSION=\"web\" CTR_NATIVE_BUILD_ID=\"web\")

# --- Compiler and link flags ---
# Measured on 2026-12-18 (gzipped wasm 764 KB): -O3 gives 782 KB and nothing measurable (the race is capped at 30 fps
# and rendering-bound); -sASYNCIFY_IGNORE_INDIRECT gives 663 KB but the engine never reaches the lobby (it yields
# under indirect calls: listing them all with ASYNCIFY_ADD would crash on any path missed). The function names
# (--profiling-funcs) cost 24 KB, kept for readable crash stacks. -flto: 757 KB (1%), not worth it.
#
# The decompiled code reads the same memory through several types, overflows signed integers and reads address 0 like
# the PS1 did: keep the compiler from assuming it never does.
target_compile_options(ctr_web PRIVATE
    -O2
    -fno-delete-null-pointer-checks -fno-strict-aliasing -fwrapv
    -Wno-everything)                # upstream's code, not ours to clean up
target_link_libraries(ctr_web SDL3::SDL3)
target_link_options(ctr_web PRIVATE
    # the game loop blocks: asyncify lets it yield to the browser
    -sASYNCIFY
    -sASYNCIFY_STACK_SIZE=65536
    # memory
    -sALLOW_MEMORY_GROWTH
    -sINITIAL_MEMORY=128MB
    # WebGL2 only, functions looked up by name (glad)
    -sFULL_ES3
    -sGL_ENABLE_GET_PROC_ADDRESS
    -sMAX_WEBGL_VERSION=2
    -sMIN_WEBGL_VERSION=2
    # page: it calls main() itself, once the .bin is provided
    -sENVIRONMENT=web
    -sEXPORTED_RUNTIME_METHODS=FS,ENV,callMain
    -sFORCE_FILESYSTEM
    -sINVOKE_RUN=0
    # keep function names in error stacks
    --profiling-funcs
)
