# Kryvon Mobile Wallet

[![Android release workflow](https://github.com/kryvon-labs/kryvon-mobile/actions/workflows/release.yml/badge.svg)](https://github.com/kryvon-labs/kryvon-mobile/actions/workflows/release.yml)

A React Native wallet for Kryvon mainnet with on-device SQIsign signing and a Rust 1.95.0 wallet core. The Android app supports multiple named wallets, encrypted backups shared with the web wallet, and live balance and transaction updates.

[Android releases](https://github.com/kryvon-labs/kryvon-mobile/releases) · [Website](https://kryvon.org/) · [Web wallet](https://kryvon.org/wallet/) · [Explorer](https://explorer.kryvon.org/)

## Install on Android

Download `kryvon-wallet-android.apk` from the release you want and open it on an Android 7.0 or newer arm64 device or x86_64 emulator. Each release includes a SHA-256 checksum. Save the APK and checksum in the same directory, then run the command below to verify the download.

```sh
shasum -a 256 -c kryvon-wallet-android.apk.sha256
```

GitHub APKs use the project release signing key. If you already installed a locally built APK, export encrypted backups for your wallets before replacing that installation.

## Use the wallet

- Create or import a wallet and give it a name. Tap the name at the top right to switch wallets. Each wallet unlocks with its own password.
- Send KRVN, share a receive address by QR code, or tap **Scan** in the bottom navigation to fill the recipient from a wallet QR code.
- Open a transaction in Kryvon Explorer by tapping its activity row. Long-press the row to copy the transaction ID.
- Use **Sign** and **Verify** for messages in the same SQIsign format as the web wallet.
- Change a wallet password or export its encrypted backup in **Settings**. Mobile and web both read version 1 Kryvon wallet JSON files.

The Rust core keeps private keys on the device and encrypts backups with AES-256-GCM and PBKDF2-SHA256. Android Keystore and iOS Keychain protect the app's local wallet storage.

## Mainnet nodes

The wallet checks the mainnet genesis and chooses the highest verified wallet index. WebSocket subscriptions update activity in real time. A connected WebSocket uses a three-minute RPC polling interval.

| Node | JSON-RPC | WebSocket |
| --- | --- | --- |
| Node 1 | `http://163.192.155.221:8114` | `ws://163.192.155.221:28114/` |
| Node 2 | `http://193.123.69.197:8114` | `ws://193.123.69.197:28114/` |
| Kryvon HTTPS gateway | `https://wallet.kryvon.org/rpc` | — |

Use **Settings → Mainnet nodes → Add node** to connect your own node. The form accepts an IP and port, such as `192.168.1.10:8114`, or a complete HTTPS URL. Enable the indexer for wallet queries and the Subscription RPC module for WebSocket updates. The help button shows connection examples. [Kryvon RPC documentation](https://kryvon.org/docs/rpc/subscription/)

## Build from source

Install Node.js 22.13 or later, JDK 17, Android SDK 36, SDK Build Tools 36.0.0, NDK 27.1.12297006, SDK CMake 3.22.1, and Rustup. Set `JAVA_HOME` to JDK 17 and `ANDROID_HOME` to the Android SDK. Install CMake on the host to run the Rust tests.

```sh
git clone https://github.com/kryvon-labs/kryvon-mobile.git
cd kryvon-mobile
rustup toolchain install 1.95.0 --profile minimal
rustup target add --toolchain 1.95.0 aarch64-linux-android x86_64-linux-android
npm ci
npm run android
```

For a standalone development APK, generate the Android project and build it with Gradle. The APK uses the Android debug key for local installation.

```sh
npm exec -- expo prebuild --platform android --no-install
cd android
./gradlew :app:assembleRelease
```

Gradle writes `android/app/build/outputs/apk/release/app-release.apk`.

### iOS development

The app shares its React Native screens and Rust core with iOS. On macOS with Xcode, CocoaPods, and CMake, add the iPhone target and the simulator target for your Mac, then run the native build.

```sh
rustup target add --toolchain 1.95.0 aarch64-apple-ios
rustup target add --toolchain 1.95.0 aarch64-apple-ios-sim # Apple silicon
rustup target add --toolchain 1.95.0 x86_64-apple-ios      # Intel
npm run ios
```

## Checks and releases

```sh
npm run typecheck
npm test
npm run test:rust
```

Pushes to `main` run the checks, build the Android APK, and publish a prerelease tagged `main-<commit SHA>`. Push a version tag such as `v0.1.0` from a commit on `main` to publish a stable release. Both release types include the signed APK and its checksum. [Release workflow](.github/workflows/release.yml)

The wallet protocol code derives from the Kryvon web wallet. The native signer uses the same pinned SQIsign sources and includes their license and provenance. [Web wallet source](https://github.com/kryvon-labs/kryvon-web/tree/main/wallet) · [SQIsign provenance](native/vendor/provenance.json)
