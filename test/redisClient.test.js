const assert = require('assert');
const { promisify } = require('util');
const { createMemoryRedisClient } = require('../services/redisClient');

describe('In-Memory Redis Adapter', () => {
  let currentTime;
  let client;

  beforeEach(() => {
    currentTime = 1535409600000;
    client = createMemoryRedisClient({ now: () => currentTime });
  });

  it('stores, reads, enumerates, and deletes hash fields', async () => {
    const hset = promisify(client.hset.bind(client));
    const hget = promisify(client.hget.bind(client));
    const hgetall = promisify(client.hgetall.bind(client));
    const hdel = promisify(client.hdel.bind(client));

    assert.strictEqual(await hset('user:1', 'q1', '{"ok":true}'), 1);
    assert.strictEqual(await hset('user:1', 'q1', '{"ok":false}'), 0);
    assert.strictEqual(await hset('user:1', 'q2', '[1,2]'), 1);

    assert.strictEqual(await hget('user:1', 'q1'), '{"ok":false}');
    assert.strictEqual(await hget('user:1', 'missing'), null);
    assert.deepStrictEqual(await hgetall('user:1'), {
      q1: '{"ok":false}',
      q2: '[1,2]'
    });

    assert.strictEqual(await hdel('user:1', 'q1'), 1);
    assert.strictEqual(await hdel('user:1', 'q1'), 0);
    assert.strictEqual(await hdel('user:1', 'q2'), 1);
    assert.strictEqual(await hgetall('user:1'), null);
  });

  it('enforces EX expiration on string keys and EXPIRE on hash keys', async () => {
    const set = promisify(client.set.bind(client));
    const get = promisify(client.get.bind(client));
    const hset = promisify(client.hset.bind(client));
    const hget = promisify(client.hget.bind(client));
    const expire = promisify(client.expire.bind(client));
    const ttl = promisify(client.ttl.bind(client));

    await set('strKey', 'hello', 'EX', 60);
    assert.strictEqual(await get('strKey'), 'hello');
    assert.strictEqual(await ttl('strKey'), 60);

    await hset('hashKey', 'fieldA', 'payload');
    assert.strictEqual(await ttl('hashKey'), -1);
    assert.strictEqual(await expire('hashKey', 30), 1);
    assert.strictEqual(await ttl('hashKey'), 30);

    currentTime += 29000;
    assert.strictEqual(await hget('hashKey', 'fieldA'), 'payload');
    assert.strictEqual(await get('strKey'), 'hello');

    currentTime += 1000;
    assert.strictEqual(await hget('hashKey', 'fieldA'), null);
    assert.strictEqual(await ttl('hashKey'), -2);
    assert.strictEqual(await get('strKey'), 'hello');

    currentTime += 30000;
    assert.strictEqual(await get('strKey'), null);
  });

  it('deletes keys via del and rejects commands after quit', async () => {
    const hset = promisify(client.hset.bind(client));
    const del = promisify(client.del.bind(client));
    const quit = promisify(client.quit.bind(client));
    const hget = promisify(client.hget.bind(client));

    await hset('hash:a', 'f1', 'v1');
    assert.strictEqual(await del('hash:a'), 1);
    assert.strictEqual(await del('hash:a'), 0);

    await quit();

    let failed = false;
    try {
      await hget('hash:a', 'f1');
    } catch (err) {
      failed = /closed/i.test(err.message);
    }
    assert.strictEqual(failed, true);
  });
});
