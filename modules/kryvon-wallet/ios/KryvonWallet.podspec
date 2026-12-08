Pod::Spec.new do |s|
  s.name = 'KryvonWallet'
  s.version = '0.1.0'
  s.summary = 'Local SQIsign signer for the Kryvon mobile wallet'
  s.homepage = 'https://kryvon.org'
  s.author = 'Kryvon'
  s.platform = :ios, '16.4'
  s.source = { :path => '.' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = 'KryvonWalletModule.swift'
  s.vendored_frameworks = 'KryvonWalletCore.xcframework'
  s.frameworks = 'Security'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
