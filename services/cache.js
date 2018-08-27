const mongoose = require('mongoose');
const keys = require('../config/keys');
const { createRedisClient } = require('./redisClient');

const originalExec = mongoose.Query.prototype.exec;
let baseExec = originalExec;
let defaultTTL = Number.isInteger(keys.cacheTTL) && keys.cacheTTL > 0 ? keys.cacheTTL : 3600;
let activeClient = createRedisClient();

function isObjectId(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value._bsontype === 'ObjectID' ||
        value._bsontype === 'ObjectId' ||
        typeof value.toHexString === 'function')
  );
}

function canonicalize(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (isObjectId(value)) {
    return typeof value.toHexString === 'function'
      ? value.toHexString()
      : value.toString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof RegExp) {
    return value.toString();
  }

  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  const sortedKeys = Object.keys(value).sort();
  const normalized = {};
  for (let i = 0; i < sortedKeys.length; i += 1) {
    const key = sortedKeys[i];
    const propVal = value[key];
    if (propVal !== undefined) {
      normalized[key] = canonicalize(propVal);
    }
  }
  return normalized;
}

function normalizeQueryOptions(rawOptions) {
  if (!rawOptions || typeof rawOptions !== 'object') {
    return {};
  }

  const copy = Object.assign({}, rawOptions);
  // Multi-key sort precedence is order-sensitive in MongoDB, so preserve field sequence as tuples.
  if (copy.sort && typeof copy.sort === 'object' && !Array.isArray(copy.sort)) {
    copy.sort = Object.keys(copy.sort).map(field => [field, copy.sort[field]]);
  }
  return canonicalize(copy);
}

function serializeHashKey(hashKey) {
  const target = hashKey !== undefined && hashKey !== null ? hashKey : 'default';
  return JSON.stringify(canonicalize(target));
}

function serializeQueryKey(query) {
  const rawOptions = typeof query.getOptions === 'function' ? query.getOptions() : query.options;
  const descriptor = {
    collection: query.mongooseCollection.name,
    op: query.op,
    filter: canonicalize(query.getQuery()),
    fields: query._fields ? canonicalize(query._fields) : null,
    options: normalizeQueryOptions(rawOptions)
  };
  return JSON.stringify(descriptor);
}

function runCommand(client, method, ...args) {
  return new Promise((resolve, reject) => {
    if (!client || typeof client[method] !== 'function') {
      reject(new Error(`Redis client missing command: ${method}`));
      return;
    }

    let settled = false;
    const done = (err, res) => {
      if (settled) {
        return;
      }
      settled = true;
      if (err) {
        reject(err);
      } else {
        resolve(res);
      }
    };

    try {
      const ret = client[method](...args, done);
      if (ret && typeof ret.then === 'function') {
        ret.then(res => done(null, res), err => done(err));
      }
    } catch (err) {
      done(err);
    }
  });
}

function hydrateCachedValue(query, parsed) {
  if (parsed === null || typeof parsed !== 'object') {
    return parsed;
  }

  if (query._mongooseOptions && query._mongooseOptions.lean) {
    return parsed;
  }

  return Array.isArray(parsed)
    ? parsed.map(doc => query.model.hydrate(doc))
    : query.model.hydrate(parsed);
}

async function executeCachedQuery() {
  const key = serializeQueryKey(this);
  let cachedHit = false;
  let hydratedResult = null;

  try {
    const cacheValue = await runCommand(activeClient, 'hget', this.hashKey, key);
    if (cacheValue !== null && cacheValue !== undefined) {
      hydratedResult = hydrateCachedValue(this, JSON.parse(cacheValue));
      cachedHit = true;
    }
  } catch (err) {
    cachedHit = false;
  }

  if (cachedHit) {
    return hydratedResult;
  }

  const result = await baseExec.call(this);

  if (result !== null && result !== undefined) {
    try {
      await runCommand(activeClient, 'hset', this.hashKey, key, JSON.stringify(result));
      if (this.cacheTTL > 0 && typeof activeClient.expire === 'function') {
        await runCommand(activeClient, 'expire', this.hashKey, this.cacheTTL);
      }
    } catch (err) {
      return result;
    }
  }

  return result;
}

if (!mongoose.Query.prototype.__cachePatched) {
  mongoose.Query.prototype.cache = function(options = {}) {
    this.useCache = true;
    this.hashKey = serializeHashKey(options.key);
    this.cacheTTL =
      typeof options.ttl === 'number' && Number.isFinite(options.ttl) && options.ttl > 0
        ? Math.floor(options.ttl)
        : defaultTTL;
    return this;
  };

  mongoose.Query.prototype.exec = function(callback) {
    if (!this.useCache) {
      return baseExec.apply(this, arguments);
    }

    const promise = executeCachedQuery.call(this);
    if (typeof callback === 'function') {
      promise.then(res => callback(null, res), err => callback(err));
      return undefined;
    }
    return promise;
  };

  Object.defineProperty(mongoose.Query.prototype, '__cachePatched', {
    value: true,
    enumerable: false
  });
}

async function clearHash(hashKey) {
  try {
    const deleted = await runCommand(activeClient, 'del', serializeHashKey(hashKey));
    return Boolean(deleted);
  } catch (err) {
    return false;
  }
}

function setCacheClient(client) {
  activeClient = client;
}

function getCacheClient() {
  return activeClient;
}

function setDefaultTTL(seconds) {
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
    defaultTTL = Math.floor(seconds);
  }
}

function setBaseExec(fn) {
  baseExec = typeof fn === 'function' ? fn : originalExec;
}

function resetBaseExec() {
  baseExec = originalExec;
}

module.exports = {
  canonicalize,
  serializeHashKey,
  serializeQueryKey,
  clearHash,
  setCacheClient,
  getCacheClient,
  setDefaultTTL,
  setBaseExec,
  resetBaseExec
};
