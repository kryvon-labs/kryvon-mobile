# Kryvon Mobile Wallet

Android-first React Native wallet for Kryvon mainnet with light and near-black themes. The same React Native screens and Rust 1.95.0 wallet core are shared with the iOS target.

The app creates and imports wallets, shows balances and activity, shares receive addresses as QR codes, and reviews and signs payments on the device. Sign and Verify below the balance use the web wallet's SQIsign message format. It uses Kryvon's existing Rust node JSON-RPC for chain data and signed transactions.

Tap **Scan** in the bottom navigation to fill the Send recipient from a Kryvon address QR code. Tap a transaction to view it in Kryvon Explorer.

## Android

Install Node.js 22.13 or later, JDK 17, Android SDK 36, NDK 27.1.12297006, SDK CMake 3.22.1, and Rustup. Set `JAVA_HOME` to JDK 17 and `ANDROID_HOME` to your Android SDK directory. Use an Android 7.0+ arm64 device or a 64-bit emulator.

```sh
rustup toolchain install 1.95.0 --profile minimal
rustup target add --toolchain 1.95.0 aarch64-linux-android x86_64-linux-android
npm ci
npm run android
```

Select an attached phone or emulator. The Expo native build includes the Rust signer. For an installable local test APK, generate the native project and assemble it with Gradle.

```sh
npx expo prebuild --platform android --no-install
cd android
./gradlew :app:assembleRelease
```

Gradle writes `android/app/build/outputs/apk/release/app-release.apk` and uses the Android debug signing key for local installation.

## Wallet backups

Use the same password with the same encrypted JSON backup on mobile and the web wallet. Tap the wallet name at the top right to switch wallets or add a wallet by creating or importing one. Each stored wallet has a name and unlocks with its own password.

Use **Settings → Change password** to re-encrypt the selected wallet. The app locks that wallet after the change and asks for its new password. Use **Settings → Export encrypted backup** to share the newly encrypted backup with the web wallet.

Both apps use the version 1 `kryvon-wallet` format, SQIsign-p324_3 keys, AES-256-GCM with a 128-bit tag, and PBKDF2-SHA256 with the existing authenticated metadata and iteration limits. New backups use 600,000 iterations. The SQIsign private key stays in native memory during mobile wallet operations. Android Keystore and iOS Keychain protect the encrypted JSON stored by the app.

## Mainnet nodes

| Peer | Wallet JSON-RPC |
| --- | --- |
| `/ip4/163.192.155.221/tcp/8115` | `http://163.192.155.221:8114` |
| `/ip4/193.123.69.197/tcp/8115` | `http://193.123.69.197:8114` |
| Kryvon HTTPS gateway | `https://wallet.kryvon.org/rpc` |

The app checks each route against the published mainnet genesis and prefers the highest verified wallet index. On December 8, 2026, Node 1 and the HTTPS gateway served mainnet RPC. The second IP had no reachable HTTP RPC on port 8114. The supplied port 8115 addresses returned no JSON-RPC response. Set `EXPO_PUBLIC_KRYVON_NODE_2_RPC` in `.env` if Node 2 uses another port on the same IP or an HTTPS endpoint.

Wallet requests use the configured node routes directly. The cleartext routes carry public chain queries and signed transactions. The password and private key stay on the device.

Use **Settings → Mainnet nodes → Add node** to save a custom RPC URL such as `192.168.1.10:8114` or `https://node.example/rpc`. The optional WebSocket field accepts `192.168.1.10:28114` or `wss://node.example/ws`. Enable the node indexer and the Subscription RPC module for live updates and set a reachable `ws_listen_address` in `[rpc]`. The app checks mainnet genesis, subscribes to tip and mempool events, and polls RPC while a WebSocket is unavailable. Node 1 served all four subscriptions on port 28114.

## iOS

The Expo module, Xcode linkage script, and shared source are included. On a Mac with Xcode and CocoaPods, install the Rust target for iPhone and your Mac's simulator architecture, then run the native build.

```sh
rustup target add --toolchain 1.95.0 aarch64-apple-ios
rustup target add --toolchain 1.95.0 aarch64-apple-ios-sim # Apple silicon
rustup target add --toolchain 1.95.0 x86_64-apple-ios # Intel
npm run ios
```

## Verification

```sh
npm run typecheck
npm test
npm run test:rust
```

The shared RPC and transaction modules derive from the Kryvon web wallet at `9895623`. The native signer wraps the pinned SQIsign source archive used by the web wallet. Its provenance and license are in `native/vendor/`.
