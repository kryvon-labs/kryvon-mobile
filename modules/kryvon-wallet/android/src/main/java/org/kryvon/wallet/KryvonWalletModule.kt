package org.kryvon.wallet

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KryvonWalletModule : Module() {
  companion object {
    init {
      System.loadLibrary("kryvon_wallet_jni")
    }
  }

  private external fun runNative(request: ByteArray): ByteArray

  override fun definition() = ModuleDefinition {
    Name("KryvonWallet")

    AsyncFunction("request") { request: String ->
      val bytes = request.toByteArray(Charsets.UTF_8)
      try {
        runNative(bytes).toString(Charsets.UTF_8)
      } finally {
        bytes.fill(0)
      }
    }
  }
}
