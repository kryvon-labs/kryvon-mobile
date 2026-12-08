cmake_minimum_required(VERSION 3.18)
project(KryvonWalletAndroid LANGUAGES C)

if(ANDROID_ABI STREQUAL "arm64-v8a")
    set(RUST_TARGET aarch64-linux-android)
elseif(ANDROID_ABI STREQUAL "x86_64")
    set(RUST_TARGET x86_64-linux-android)
else()
    message(FATAL_ERROR "Unsupported wallet ABI ${ANDROID_ABI}")
endif()

add_library(kryvon_wallet STATIC IMPORTED)
set_target_properties(kryvon_wallet PROPERTIES IMPORTED_LOCATION
    "${KRYVON_CARGO_OUTPUT}/${RUST_TARGET}/release/libkryvon_wallet.a")
add_library(kryvon_wallet_jni SHARED wallet_jni.c)
target_include_directories(kryvon_wallet_jni PRIVATE ../../../../ios/include)
target_link_libraries(kryvon_wallet_jni PRIVATE kryvon_wallet android log dl m)
target_link_options(kryvon_wallet_jni PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,--exclude-libs,ALL")
