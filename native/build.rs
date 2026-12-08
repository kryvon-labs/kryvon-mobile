use std::{env, fs, path::PathBuf, process::Command};

fn run(command: &mut Command) {
    let status = command.status().expect("Could not start tar or CMake");
    assert!(status.success(), "{command:?} failed with {status}");
}

fn main() {
    for path in ["sqisign", "vendor/sqisign.tar.gz"] {
        println!("cargo:rerun-if-changed={path}");
    }
    for name in [
        "ANDROID_NDK_HOME",
        "IPHONEOS_DEPLOYMENT_TARGET",
        "KRYVON_CMAKE",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }

    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let build = out.join("cmake-build");
    run(Command::new("tar")
        .arg("-xzf")
        .arg(root.join("vendor/sqisign.tar.gz"))
        .arg("-C")
        .arg(&out));

    let target = env::var("TARGET").unwrap();
    let tool = env::var_os("KRYVON_CMAKE").unwrap_or_else(|| "cmake".into());
    let mut cmake = Command::new(&tool);
    cmake
        .arg("-S")
        .arg(root.join("sqisign"))
        .arg("-B")
        .arg(&build)
        .arg(format!(
            "-DSQISIGN_SOURCE={}",
            out.join("sqisign").display()
        ))
        .arg("-DCMAKE_BUILD_TYPE=Release");
    if target.ends_with("-linux-android") {
        let ndk = PathBuf::from(env::var_os("ANDROID_NDK_HOME").expect("Set ANDROID_NDK_HOME"));
        let abi = match target.as_str() {
            "aarch64-linux-android" => "arm64-v8a",
            "x86_64-linux-android" => "x86_64",
            _ => panic!("Unsupported Android Rust target {target}"),
        };
        cmake
            .arg(format!(
                "-DCMAKE_TOOLCHAIN_FILE={}",
                ndk.join("build/cmake/android.toolchain.cmake").display()
            ))
            .arg(format!("-DANDROID_ABI={abi}"))
            .arg("-DANDROID_PLATFORM=android-24");
    } else if target.contains("-apple-ios") {
        let sdk = if target == "aarch64-apple-ios" {
            "iphoneos"
        } else {
            "iphonesimulator"
        };
        let arch = if target.starts_with("aarch64") {
            "arm64"
        } else {
            "x86_64"
        };
        let version = env::var("IPHONEOS_DEPLOYMENT_TARGET").unwrap_or_else(|_| "16.4".into());
        cmake
            .args([
                "-DCMAKE_SYSTEM_NAME=iOS",
                "-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY",
            ])
            .arg(format!("-DCMAKE_OSX_SYSROOT={sdk}"))
            .arg(format!("-DCMAKE_OSX_ARCHITECTURES={arch}"))
            .arg(format!("-DCMAKE_OSX_DEPLOYMENT_TARGET={version}"));
    }
    run(&mut cmake);
    run(Command::new(&tool).arg("--build").arg(&build).args([
        "--config",
        "Release",
        "--target",
        "sqisign_rust_bridge",
        "--parallel",
        "4",
    ]));

    for archive in fs::read_to_string(build.join("archives.txt"))
        .unwrap()
        .lines()
    {
        let path = PathBuf::from(archive);
        let filename = path.file_name().unwrap().to_str().unwrap();
        let name = filename
            .strip_prefix("lib")
            .unwrap()
            .strip_suffix(".a")
            .unwrap();
        println!(
            "cargo:rustc-link-search=native={}",
            path.parent().unwrap().display()
        );
        println!("cargo:rustc-link-lib=static={name}");
    }
}
