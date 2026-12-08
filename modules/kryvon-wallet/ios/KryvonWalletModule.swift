import ExpoModulesCore
import Foundation
import KryvonWalletCore

public final class KryvonWalletModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KryvonWallet")

    AsyncFunction("request") { (request: String) -> String in
      var input = Data(request.utf8)
      defer { input.resetBytes(in: 0..<input.count) }
      return input.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) -> String in
        let data = bytes.bindMemory(to: UInt8.self)
        let response = kryvon_wallet_request(data.baseAddress, data.count)!
        defer { kryvon_wallet_free(response) }
        return String(cString: response)
      }
    }
  }
}
