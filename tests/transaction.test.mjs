import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { addressFromHash, hex } from '../src/protocol/encoding.mjs';
import { compactBody, lockFor, signingContext } from '../src/protocol/transaction.mjs';

test('matches the Kryvon compact payment and signing context vector', async () => {
  const source = await readFile(new URL('./fixtures/signing-context.txt', import.meta.url), 'utf8');
  const fixture = Object.fromEntries(source.trim().split('\n').map(line => line.split(' = ')));
  const kats = await readFile(new URL('./fixtures/sqisign-kat.rsp', import.meta.url), 'utf8');
  const keys = kats.split('\n').filter(line => line.startsWith('pk = ')).slice(0, 2).map(line => Buffer.from(line.slice(5), 'hex'));
  const locks = keys.map(key => lockFor(addressFromHash(createHash('sha3-256').update(key).digest())));
  const cells = [0, 1, 0].map((owner, index) => ({
    output: { capacity: '0x' + (10000 + index).toString(16), lock: locks[owner], type: null },
    output_data: '0x',
    out_point: { tx_hash: '0x' + ('0' + (index + 1)).repeat(32), index: '0x' + index },
  }));
  const outputs = [{ capacity: '0x2710', lock: locks[0], type: null }];
  const context = signingContext(cells, outputs, keys, [0, 2], '0x' + '11'.repeat(32));
  assert.equal(hex(context).slice(2), fixture.signing_context);
  const body = compactBody(cells, outputs);
  assert.equal(hex(body).slice(2), fixture.transaction.slice(0, body.length * 2));
  outputs[0].capacity = '0x0102030405060708';
  const wideCapacity = compactBody(cells, outputs).slice(-40, -32);
  assert.equal(hex(wideCapacity), '0x0807060504030201');
});
