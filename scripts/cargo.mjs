import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function cargo(args, env = {}) {
  const toolchain = '1.95.0';
  const which = tool => execFileSync('rustup', ['which', '--toolchain', toolchain, tool], { encoding: 'utf8' }).trim();
  execFileSync(which('cargo'), args, {
    stdio: 'inherit',
    env: { ...process.env, ...env, RUSTC: which('rustc'), RUSTDOC: which('rustdoc') },
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  cargo(process.argv.slice(2));
}
