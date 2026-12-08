# SPDX-License-Identifier: Apache-2.0

cmake_minimum_required(VERSION 3.13)
project(KryvonMobileSQIsign LANGUAGES C)

set(BUILD_SHARED_LIBS OFF CACHE BOOL "Build the SQIsign dependencies statically" FORCE)
set(ENABLE_SIGN ON CACHE BOOL "Enable key generation and signing" FORCE)
set(ENABLE_TESTS OFF CACHE BOOL "Do not build the upstream test suite" FORCE)
set(BUILD_TESTING OFF CACHE BOOL "Do not register upstream tests" FORCE)
set(ENABLE_CT_TESTING OFF CACHE BOOL "Use the normal system RNG build" FORCE)

set(CMAKE_INTERPROCEDURAL_OPTIMIZATION OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(SQISIGN_BUILD_TYPE ref CACHE STRING "Pinned Kryvon implementation" FORCE)
if(ANDROID AND CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64)$")
    # Android apps use the fallback clock instead of probing a CPU performance register.
    set(TEMP_RUN_RESULT "FAILED_TO_RUN" CACHE STRING "SQIsign cycle counter probe" FORCE)
endif()
add_subdirectory("${SQISIGN_SOURCE}" sqisign EXCLUDE_FROM_ALL)

add_library(sqisign_rust_bridge STATIC bridge.c)
target_link_libraries(sqisign_rust_bridge PRIVATE sqisign_p324_3_nistapi)
target_compile_features(sqisign_rust_bridge PRIVATE c_std_11)
string(TOUPPER "${SQISIGN_BUILD_TYPE}" SQISIGN_BUILD_TYPE_UPPER)
target_compile_definitions(sqisign_rust_bridge PRIVATE
    ENABLE_SIGN
    SQISIGN_BUILD_TYPE_${SQISIGN_BUILD_TYPE_UPPER}
    SQISIGN_RUST_IMPLEMENTATION="${SQISIGN_BUILD_TYPE}"
)
set_target_properties(sqisign_rust_bridge PROPERTIES
    ARCHIVE_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/lib"
    POSITION_INDEPENDENT_CODE ON
)

# Record only the selected target's transitive static libraries for Rust linking.
function(record_archives target)
    get_property(recorded GLOBAL PROPERTY SQISIGN_RECORDED_ARCHIVES)
    if(target IN_LIST recorded)
        return()
    endif()
    # Keep native archives linkable by the Android NDK and Rust's Linux linker.
    if(ANDROID OR CMAKE_SYSTEM_NAME STREQUAL "Linux")
        set_property(TARGET ${target} PROPERTY INTERPROCEDURAL_OPTIMIZATION OFF)
    endif()
    set_property(GLOBAL APPEND PROPERTY SQISIGN_RECORDED_ARCHIVES "${target}")
    set_property(GLOBAL APPEND_STRING PROPERTY SQISIGN_ARCHIVE_PATHS "$<TARGET_FILE:${target}>\n")
    get_target_property(dependencies ${target} LINK_LIBRARIES)
    foreach(dependency IN LISTS dependencies)
        string(REGEX MATCHALL "[A-Za-z_][A-Za-z_0-9]*" candidates "${dependency}")
        foreach(candidate IN LISTS candidates)
            if(TARGET "${candidate}")
                record_archives("${candidate}")
            endif()
        endforeach()
    endforeach()
endfunction()
record_archives(sqisign_rust_bridge)
get_property(archive_paths GLOBAL PROPERTY SQISIGN_ARCHIVE_PATHS)
file(GENERATE OUTPUT "${CMAKE_BINARY_DIR}/archives.txt" CONTENT "${archive_paths}")
