import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientKey, createRateLimit } from '../src/limits.ts';

test('limite por IP: IPv4, IPv4 dentro de IPv6 e rede /64', () => {
  const cases = {
    '203.0.113.9': '203.0.113.9',
    '::ffff:203.0.113.9': '203.0.113.9',
    '::FFFF:cb00:7109': '203.0.113.9',
    '2001:db8:1:1::1': '2001:db8:1:1::/64',
    '2001:0DB8:0001:0001:ffff:ffff:ffff:ffff': '2001:db8:1:1::/64',
    '2001:db8::1:2:3:4:5': '2001:db8:0:1::/64',
    '2001:db8::': '2001:db8:0:0::/64',
    '::1': '0:0:0:0::/64',
    'fe80::1%eth0': 'fe80:0:0:0::/64',
    'texto': 'texto',
  };
  for (const [ip, key] of Object.entries(cases)) assert.equal(clientKey(ip), key, ip);
  assert.equal(clientKey(undefined), '');
});

test('limite por IP: esquece quem já passou do minuto', () => {
  let time = 0;
  const limit = createRateLimit(1, () => time);
  assert.deepEqual([limit.allow('a'), limit.allow('a')], [true, false]);
  time = 30000;
  limit.allow('b');
  assert.equal(limit.prune(), 2);
  time = 60000;
  assert.equal(limit.prune(), 1);
  assert.deepEqual([limit.allow('a'), limit.allow('b')], [true, false]);
});
