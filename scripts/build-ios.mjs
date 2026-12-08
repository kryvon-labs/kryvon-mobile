import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { cargo } from './cargo.mjs';

const build = resolve('.build/ios');
const output = resolve('modules/kryvon-wallet/ios/KryvonWalletCore.xcframework');
const headers = resolve('modules/kryvon-wallet/ios/include');
const simulator = process.arch === 'arm64' ? 'aarch64-apple-ios-sim' : 'x86_64-apple-ios';
const targets = ['aarch64-apple-ios', simulator];
const archive = target => resolve(build, target, 'release/libkryvon_wallet.a');

mkdirSync(build, { recursive: true });
for (const target of targets) {
  cargo(['build', '--locked', '--release', '--manifest-path', 'native/Cargo.toml', '--target', target], {
    CARGO_TARGET_DIR: build, IPHONEOS_DEPLOYMENT_TARGET: '16.4',
  });
}
const temporary = resolve(build, 'KryvonWalletCore.xcframework');
rmSync(temporary, { recursive: true, force: true });
execFileSync('xcodebuild', ['-create-xcframework', ...targets.flatMap(target => [
  '-library', archive(target), '-headers', headers,
]), '-output', temporary], { stdio: 'inherit' });
rmSync(output, { recursive: true, force: true });
renameSync(temporary, output);
