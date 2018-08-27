const EventEmitter = require('events');
const redis = require('redis');
const keys = require('../config/keys');

class MemoryRedisClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.strings = new Map();
    this.hashes = new Map();
    this.expiresAt = new Map();
    this.closed = false;
  }

  _purgeIfExpired(key) {
    if (!this.expiresAt.has(key)) {
      return false;
    }
    if (this.now() >= this.expiresAt.get(key)) {
      this.strings.delete(key);
      this.hashes.delete(key);
      this.expiresAt.delete(key);
      return true;
    }
    return false;
  }

  _reply(cb, err, result) {
    if (typeof cb === 'function') {
      cb(err || null, err ? undefined : result);
    }
    return !err;
  }

  _ensureOpen(cb) {
    if (this.closed) {
      this._reply(cb, new Error('Redis connection closed'));
      return false;
    }
    return true;
  }

  hget(key, field, cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    const k = String(key);
    const f = String(field);
    this._purgeIfExpired(k);

    if (this.strings.has(k)) {
      return this._reply(cb, new Error('WRONGTYPE Operation against a key holding the wrong kind of value'));
    }

    const hash = this.hashes.get(k);
    const value = hash && hash.has(f) ? hash.get(f) : null;
    return this._reply(cb, null, value);
  }

  hset(key, field, value, cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    const k = String(key);
    const f = String(field);
    const v = String(value);
    this._purgeIfExpired(k);

    if (this.strings.has(k)) {
      return this._reply(cb, new Error('WRONGTYPE Operation against a key holding the wrong kind of value'));
    }

    let hash = this.hashes.get(k);
    if (!hash) {
      hash = new Map();
      this.hashes.set(k, hash);
    }

    const isNew = !hash.has(f);
    hash.set(f, v);
    return this._reply(cb, null, isNew ? 1 : 0);
  }

  hdel(key, field, cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    const k = String(key);
    const f = String(field);
    this._purgeIfExpired(k);

    if (this.strings.has(k)) {
      return this._reply(cb, new Error('WRONGTYPE Operation against a key holding the wrong kind of value'));
    }

    const hash = this.hashes.get(k);
    if (!hash || !hash.has(f)) {
      return this._reply(cb, null, 0);
    }

    hash.delete(f);
    if (hash.size === 0) {
      this.hashes.delete(k);
      this.expiresAt.delete(k);
    }
    return this._reply(cb, null, 1);
  }

  hgetall(key, cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    const k = String(key);
    this._purgeIfExpired(k);

    if (this.strings.has(k)) {
      return this._reply(cb, new Error('WRONGTYPE Operation against a key holding the wrong kind of value'));
    }

    const hash = this.hashes.get(k);
    if (!hash || hash.size === 0) {
      return this._reply(cb, null, null);
    }

    const out = {};
    hash.forEach((val, field) => {
      out[field] = val;
    });
    return this._reply(cb, null, out);
  }

  get(key, cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    const k = String(key);
    this._purgeIfExpired(k);

    if (this.hashes.has(k)) {
      return this._reply(cb, new Error('WRONGTYPE Operation against a key holding the wrong kind of value'));
    }

    const value = this.strings.has(k) ? this.strings.get(k) : null;
    return this._reply(cb, null, value);
  }

  set(key, value, ...args) {
    const cb = typeof args[args.length - 1] === 'function' ? args.pop() : undefined;
    if (!this._ensureOpen(cb)) {
      return false;
    }

    const k = String(key);
    const v = String(value);
    let ttlMs = null;

    for (let i = 0; i < args.length; i += 1) {
      const flag = String(args[i]).toUpperCase();
      if (flag === 'EX' || flag === 'PX') {
        const amount = Number(args[i + 1]);
        if (!Number.isFinite(amount) || amount <= 0) {
          return this._reply(cb, new Error('ERR invalid expire time in set'));
        }
        ttlMs = flag === 'EX' ? Math.floor(amount) * 1000 : Math.floor(amount);
        i += 1;
      }
    }

    this.hashes.delete(k);
    this.strings.set(k, v);
    if (ttlMs !== null) {
      this.expiresAt.set(k, this.now() + ttlMs);
    } else {
      this.expiresAt.delete(k);
    }

    return this._reply(cb, null, 'OK');
  }

  expire(key, seconds, cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    const k = String(key);
    this._purgeIfExpired(k);

    if (!this.strings.has(k) && !this.hashes.has(k)) {
      return this._reply(cb, null, 0);
    }

    const ttlSeconds = Number(seconds);
    if (!Number.isFinite(ttlSeconds)) {
      return this._reply(cb, new Error('ERR value is not an integer or out of range'));
    }

    if (ttlSeconds <= 0) {
      this.strings.delete(k);
      this.hashes.delete(k);
      this.expiresAt.delete(k);
      return this._reply(cb, null, 1);
    }

    this.expiresAt.set(k, this.now() + Math.floor(ttlSeconds) * 1000);
    return this._reply(cb, null, 1);
  }

  ttl(key, cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    const k = String(key);
    this._purgeIfExpired(k);

    if (!this.strings.has(k) && !this.hashes.has(k)) {
      return this._reply(cb, null, -2);
    }
    if (!this.expiresAt.has(k)) {
      return this._reply(cb, null, -1);
    }

    const remaining = Math.max(0, Math.ceil((this.expiresAt.get(k) - this.now()) / 1000));
    return this._reply(cb, null, remaining);
  }

  del(...args) {
    const cb = typeof args[args.length - 1] === 'function' ? args.pop() : undefined;
    if (!this._ensureOpen(cb)) {
      return false;
    }

    const keysToDelete = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
    let deleted = 0;

    for (let i = 0; i < keysToDelete.length; i += 1) {
      const k = String(keysToDelete[i]);
      this._purgeIfExpired(k);
      const existed = this.strings.delete(k) || this.hashes.delete(k);
      this.expiresAt.delete(k);
      if (existed) {
        deleted += 1;
      }
    }

    return this._reply(cb, null, deleted);
  }

  flushall(cb) {
    if (!this._ensureOpen(cb)) {
      return false;
    }
    this.strings.clear();
    this.hashes.clear();
    this.expiresAt.clear();
    return this._reply(cb, null, 'OK');
  }

  quit(cb) {
    this.closed = true;
    return this._reply(cb, null, 'OK');
  }
}

function createMemoryRedisClient(options) {
  return new MemoryRedisClient(options);
}

function createRedisClient(options = {}) {
  const useMock =
    options.mock === true ||
    process.env.REDIS_MOCK === '1' ||
    process.env.NODE_ENV === 'test';

  if (useMock) {
    return createMemoryRedisClient(options);
  }

  const url = options.url || keys.redisUrl || 'redis://127.0.0.1:6379';
  const clientOptions = Object.assign(
    { enable_offline_queue: false },
    options.redisOptions
  );
  const client = redis.createClient(url, clientOptions);

  client.on('error', err => {
    if (typeof options.onError === 'function') {
      options.onError(err);
    }
  });

  return client;
}

module.exports = {
  MemoryRedisClient,
  createMemoryRedisClient,
  createRedisClient
};
