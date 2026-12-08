import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cargo } from './cargo.mjs';

const [ndk, output] = process.argv.slice(2);
const cmake = join(ndk, '..', '..', 'cmake', '3.22.1', 'bin', 'cmake');
if (!existsSync(cmake)) throw new Error('Install CMake 3.22.1 in the Android SDK Manager.');
const builds = join(ndk, 'toolchains/llvm/prebuilt');
const host = readdirSync(builds).find(name => name.startsWith(`${process.platform === 'darwin' ? 'darwin' : 'linux'}-`));
if (!host) throw new Error('Could not find the Android NDK host toolchain.');

const bin = join(builds, host, 'bin');
for (const target of ['aarch64-linux-android', 'x86_64-linux-android']) {
  const linker = join(bin, `${target}24-clang`);
  const targetEnv = target.replaceAll('-', '_');
  cargo(['build', '--locked', '--release', '--manifest-path', 'native/Cargo.toml', '--target', target], {
    ANDROID_NDK_HOME: ndk,
    CARGO_TARGET_DIR: output,
    KRYVON_CMAKE: cmake,
    [`CARGO_TARGET_${targetEnv.toUpperCase()}_LINKER`]: linker,
    [`CC_${targetEnv}`]: linker,
    [`AR_${targetEnv}`]: join(bin, 'llvm-ar'),
  });
}
