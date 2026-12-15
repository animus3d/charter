import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type AddressInfo } from 'node:net';
import { connectRequest, parseSocks, replyLength, socksPipe } from './socks.js';

test('parseSocks reads ALL_PROXY as a home sets it, and nothing else', () => {
  assert.deepEqual(parseSocks('socks5h://172.19.0.1:9050'), { host: '172.19.0.1', port: 9050 });
  assert.deepEqual(parseSocks('socks5://proxy:1080/'), { host: 'proxy', port: 1080 });
  for (const bad of [undefined, '', 'http://x:1', 'socks5h://x', 'socks5h://x:0', 'socks5h://x:70000', 'socks5h://u:p@x:1']) assert.equal(parseSocks(bad), undefined);
});

test('the connect request names the host and port for the proxy to resolve', () => {
  assert.deepEqual([...connectRequest('h.io', 22005)], [5, 1, 0, 3, 4, 104, 46, 105, 111, 0x55, 0xf5]);
  assert.throws(() => connectRequest('', 1));
  for (const badPort of [0, -1, 65536, 70000, 22.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => connectRequest('h.io', badPort), /port out of range/);
  }
});

test('replyLength waits for enough bytes and knows the three address types', () => {
  assert.equal(replyLength(Buffer.from([5, 0, 0, 1])), undefined);
  assert.equal(replyLength(Buffer.from([5, 0, 0, 1, 0])), 10);
  assert.equal(replyLength(Buffer.from([5, 0, 0, 4, 0])), 22);
  assert.equal(replyLength(Buffer.from([5, 0, 0, 3, 7])), 14);
  assert.throws(() => replyLength(Buffer.from([5, 0, 0, 9, 0])));
});

test('socksPipe rejects non-SOCKS5 reply version and invalid connect targets without throwing', async () => {
  const srv = createServer((sock) => {
    let step = 0;
    sock.on('data', () => {
      if (step++ === 0) sock.write(Buffer.from([5, 0]));
      else sock.end(Buffer.from([4, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address() as AddressInfo;
  try {
    assert.equal(await socksPipe({ host: '127.0.0.1', port }, 'h.io', 22), 1);
    assert.equal(await socksPipe({ host: '127.0.0.1', port }, 'h.io', 70000), 1);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

test('socksPipe removes stdin listeners when an open tunnel closes', async () => {
  const beforeData = process.stdin.listenerCount('data');
  const beforeEnd = process.stdin.listenerCount('end');
  const srv = createServer((sock) => {
    let step = 0;
    sock.on('data', () => {
      if (step++ === 0) sock.write(Buffer.from([5, 0]));
      else sock.end(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 22]));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address() as AddressInfo;
  try {
    assert.equal(await socksPipe({ host: '127.0.0.1', port }, 'h.io', 22), 0);
    assert.equal(process.stdin.listenerCount('data'), beforeData);
    assert.equal(process.stdin.listenerCount('end'), beforeEnd);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
