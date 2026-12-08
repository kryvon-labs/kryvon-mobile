const fs = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod, withGradleProperties, withInfoPlist } = require('expo/config-plugins');
const nodes = require('../src/nodes.json');

const hosts = nodes.map(node => new URL(node.url)).filter(url => url.protocol === 'http:').map(url => url.hostname);
const resource = 'kryvon_wallet_network_security';

module.exports = function withWalletNetwork(config) {
  config = withAndroidManifest(config, mod => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    application.$['android:networkSecurityConfig'] = '@xml/' + resource;
    return mod;
  });

  config = withDangerousMod(config, ['android', async mod => {
    const domains = hosts.map(host => '    <domain includeSubdomains="false">' + host + '</domain>').join('\n');
    const whitelist = '<network-security-config>\n  <domain-config cleartextTrafficPermitted="true">\n'
      + domains + '\n  </domain-config>\n</network-security-config>\n';
    const debug = '<network-security-config>\n  <base-config cleartextTrafficPermitted="true"/>\n</network-security-config>\n';
    for (const [variant, xml] of [['main', whitelist], ['debug', debug]]) {
      const directory = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', variant, 'res', 'xml');
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, resource + '.xml'), xml);
    }
    return mod;
  }]);

  config = withGradleProperties(config, mod => {
    mod.modResults = mod.modResults.filter(entry => entry.key !== 'reactNativeArchitectures');
    mod.modResults.push({ type: 'property', key: 'reactNativeArchitectures', value: 'arm64-v8a,x86_64' });
    return mod;
  });

  return withInfoPlist(config, mod => {
    const ats = mod.modResults.NSAppTransportSecurity ?? {};
    mod.modResults.NSAppTransportSecurity = {
      ...ats,
      NSExceptionDomains: {
        ...ats.NSExceptionDomains,
        ...Object.fromEntries(hosts.map(host => [host, { NSExceptionAllowsInsecureHTTPLoads: true }])),
      },
    };
    return mod;
  });
};
