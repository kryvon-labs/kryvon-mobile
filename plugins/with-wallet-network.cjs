const fs = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod, withGradleProperties, withInfoPlist } = require('expo/config-plugins');
const resource = 'kryvon_wallet_network_security';

module.exports = function withWalletNetwork(config) {
  config = withAndroidManifest(config, mod => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    application.$['android:networkSecurityConfig'] = '@xml/' + resource;
    return mod;
  });

  config = withDangerousMod(config, ['android', async mod => {
    const xml = '<network-security-config>\n  <base-config cleartextTrafficPermitted="true"/>\n</network-security-config>\n';
    const directory = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, resource + '.xml'), xml);
    return mod;
  }]);

  config = withGradleProperties(config, mod => {
    mod.modResults = mod.modResults.filter(entry => entry.key !== 'reactNativeArchitectures');
    mod.modResults.push({ type: 'property', key: 'reactNativeArchitectures', value: 'arm64-v8a,x86_64' });
    return mod;
  });

  return withInfoPlist(config, mod => {
    const ats = mod.modResults.NSAppTransportSecurity ?? {};
    // The node can be entered by address after installation.
    delete ats.NSAllowsLocalNetworking;
    mod.modResults.NSAppTransportSecurity = { ...ats, NSAllowsArbitraryLoads: true };
    mod.modResults.NSLocalNetworkUsageDescription ??= 'Kryvon Wallet connects to the node you add on your local network.';
    return mod;
  });
};
