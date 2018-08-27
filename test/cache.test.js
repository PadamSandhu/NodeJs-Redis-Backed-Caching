const assert = require('assert');
const mongoose = require('mongoose');
require('../models/User');
require('../models/Blog');
const {
  serializeQueryKey,
  clearHash,
  setCacheClient,
  setDefaultTTL
} = require('../services/cache');
const { createMemoryRedisClient } = require('../services/redisClient');
const { createMemoryMongoHarness } = require('./helpers/memoryMongo');

const Blog = mongoose.model('Blog');

describe('Mongoose Redis Query Cache Layer', () => {
  const mongo = createMemoryMongoHarness();
  let currentTime;
  let redisClient;

  before(() => {
    mongo.install();
  });

  after(() => {
    mongo.restore();
  });

  beforeEach(() => {
    mongo.reset();
    currentTime = 1535409600000;
    redisClient = createMemoryRedisClient({ now: () => currentTime });
    setCacheClient(redisClient);
    setDefaultTTL(3600);
  });

  describe('canonical cache-key serialization', () => {
    it('maps queries with reordered filter and projection keys to the exact same hash field', () => {
      const userId = new mongoose.Types.ObjectId();
      const blogId = new mongoose.Types.ObjectId();

      const q1 = Blog.findOne({ _user: userId.toHexString(), _id: blogId })
        .select('title content')
        .limit(5)
        .skip(10);

      const q2 = Blog.findOne({ _id: blogId.toHexString(), _user: userId, ignored: undefined })
        .select({ content: 1, title: 1 })
        .skip(10)
        .limit(5);

      assert.strictEqual(serializeQueryKey(q1), serializeQueryKey(q2));
    });

    it('canonicalizes nested $or clauses while distinguishing query ops and multi-key sort order', () => {
      const userId = new mongoose.Types.ObjectId().toHexString();

      const nestedA = Blog.find({ $or: [{ title: 'A', _user: userId }] });
      const nestedB = Blog.find({ $or: [{ _user: userId, title: 'A' }] });
      assert.strictEqual(serializeQueryKey(nestedA), serializeQueryKey(nestedB));

      const findQuery = Blog.find({ _user: userId });
      const findOneQuery = Blog.findOne({ _user: userId });
      assert.notStrictEqual(serializeQueryKey(findQuery), serializeQueryKey(findOneQuery));

      const sortPrimaryDate = Blog.find({ _user: userId }).sort({ createdAt: -1, title: 1 });
      const sortStringDate = Blog.find({ _user: userId }).sort('-createdAt title');
      const sortPrimaryTitle = Blog.find({ _user: userId }).sort({ title: 1, createdAt: -1 });

      assert.strictEqual(serializeQueryKey(sortPrimaryDate), serializeQueryKey(sortStringDate));
      assert.notStrictEqual(serializeQueryKey(sortPrimaryDate), serializeQueryKey(sortPrimaryTitle));
    });
  });

  describe('cache hit/miss & Mongoose document hydration', () => {
    it('bypasses Redis when .cache() is not chained', async () => {
      const userId = new mongoose.Types.ObjectId();
      await new Blog({ title: 'Uncached', content: 'Body', _user: userId }).save();

      await Blog.find({ _user: userId });
      await Blog.find({ _user: userId });

      assert.strictEqual(mongo.stats.execCount, 2);
      assert.strictEqual(redisClient.hashes.size, 0);
    });

    it('serves equivalent queries from Redis and hydrates full Mongoose model instances', async () => {
      const userId = new mongoose.Types.ObjectId();
      const created = await new Blog({
        title: 'Write-through Semantics',
        content: 'Hydrated document check',
        _user: userId
      }).save();

      const first = await Blog.findOne({
        _user: userId.toHexString(),
        _id: created._id.toHexString()
      }).cache({ key: userId.toHexString() });

      assert.strictEqual(mongo.stats.execCount, 1);
      assert.strictEqual(first instanceof Blog, true);
      assert.strictEqual(first.isNew, false);
      assert.strictEqual(first.title, 'Write-through Semantics');

      const second = await Blog.findOne({
        _id: created._id,
        _user: userId
      }).cache({ key: userId.toHexString() });

      assert.strictEqual(mongo.stats.execCount, 1);
      assert.strictEqual(second instanceof Blog, true);
      assert.strictEqual(second.isNew, false);
      assert.strictEqual(String(second._id), String(created._id));
      assert.strictEqual(second.createdAt instanceof Date, true);
    });

    it('hydrates array results, preserves .lean() plain objects, and handles null misses safely', async () => {
      const userId = new mongoose.Types.ObjectId();
      await new Blog({ title: 'First', content: 'One', _user: userId }).save();
      await new Blog({ title: 'Second', content: 'Two', _user: userId }).save();

      const listMiss = await Blog.find({ _user: userId }).cache({ key: userId });
      assert.strictEqual(listMiss.length, 2);
      assert.strictEqual(mongo.stats.execCount, 1);

      const listHit = await Blog.find({ _user: userId }).cache({ key: userId });
      assert.strictEqual(mongo.stats.execCount, 1);
      assert.strictEqual(listHit.length, 2);
      assert.strictEqual(listHit.every(item => item instanceof Blog && item.isNew === false), true);

      const leanHit = await Blog.find({ _user: userId }).lean().cache({ key: userId });
      assert.strictEqual(mongo.stats.execCount, 1);
      assert.strictEqual(leanHit.length, 2);
      assert.strictEqual(leanHit[0] instanceof Blog, false);

      const missingId = new mongoose.Types.ObjectId();
      const notFoundFirst = await Blog.findOne({ _user: userId, _id: missingId }).cache({ key: userId });
      const notFoundSecond = await Blog.findOne({ _user: userId, _id: missingId }).cache({ key: userId });
      assert.strictEqual(notFoundFirst, null);
      assert.strictEqual(notFoundSecond, null);
    });

    it('supports callback-style query.cache().exec(cb)', done => {
      const userId = new mongoose.Types.ObjectId();
      new Blog({ title: 'Callback', content: 'Supported', _user: userId })
        .save()
        .then(() => {
          Blog.find({ _user: userId })
            .cache({ key: userId })
            .exec((err, docs) => {
              if (err) {
                done(err);
                return;
              }
              assert.strictEqual(docs.length, 1);
              assert.strictEqual(docs[0] instanceof Blog, true);
              done();
            });
        })
        .catch(done);
    });
  });

  describe('TTL expiration & tenant-scoped hash invalidation', () => {
    it('evicts cached hashes after configured TTL expires', async () => {
      const userId = new mongoose.Types.ObjectId();
      await new Blog({ title: 'Ephemeral', content: 'TTL 45s', _user: userId }).save();

      await Blog.find({ _user: userId }).cache({ key: userId, ttl: 45 });
      assert.strictEqual(mongo.stats.execCount, 1);

      currentTime += 44000;
      await Blog.find({ _user: userId }).cache({ key: userId, ttl: 45 });
      assert.strictEqual(mongo.stats.execCount, 1);

      currentTime += 2000;
      await Blog.find({ _user: userId }).cache({ key: userId, ttl: 45 });
      assert.strictEqual(mongo.stats.execCount, 2);
    });

    it('clears only the targeted user hash when clearHash is called', async () => {
      const userA = new mongoose.Types.ObjectId();
      const userB = new mongoose.Types.ObjectId();
      await new Blog({ title: 'A1', content: 'Alpha', _user: userA }).save();
      await new Blog({ title: 'B1', content: 'Beta', _user: userB }).save();

      await Blog.find({ _user: userA }).cache({ key: userA });
      await Blog.find({ _user: userB }).cache({ key: userB });
      assert.strictEqual(mongo.stats.execCount, 2);

      const cleared = await clearHash(userA);
      assert.strictEqual(cleared, true);

      await Blog.find({ _user: userB }).cache({ key: userB });
      assert.strictEqual(mongo.stats.execCount, 2);

      await Blog.find({ _user: userA }).cache({ key: userA });
      assert.strictEqual(mongo.stats.execCount, 3);
    });
  });

  describe('graceful Redis failure & corruption fallback', () => {
    it('falls back to MongoDB when Redis disconnects or throws command errors', async () => {
      const userId = new mongoose.Types.ObjectId();
      await new Blog({ title: 'Resilient', content: 'Fallback works', _user: userId }).save();

      setCacheClient({
        hget(key, field, cb) {
          cb(new Error('ECONNREFUSED 127.0.0.1:6379'));
        },
        hset(key, field, val, cb) {
          cb(new Error('ECONNREFUSED 127.0.0.1:6379'));
        },
        expire(key, ttl, cb) {
          cb(new Error('ECONNREFUSED 127.0.0.1:6379'));
        },
        del(key, cb) {
          cb(new Error('ECONNREFUSED 127.0.0.1:6379'));
        }
      });

      const docs = await Blog.find({ _user: userId }).cache({ key: userId });
      assert.strictEqual(docs.length, 1);
      assert.strictEqual(docs[0].title, 'Resilient');
      assert.strictEqual(mongo.stats.execCount, 1);

      const cleared = await clearHash(userId);
      assert.strictEqual(cleared, false);
    });

    it('recovers cleanly when Redis contains malformed JSON', async () => {
      const userId = new mongoose.Types.ObjectId();
      await new Blog({ title: 'Clean DB Copy', content: 'Valid', _user: userId }).save();

      const query = Blog.find({ _user: userId }).cache({ key: userId });
      const field = serializeQueryKey(query);
      redisClient.hset(JSON.stringify(userId.toHexString()), field, '{corrupted-json');

      const docs = await query;
      assert.strictEqual(docs.length, 1);
      assert.strictEqual(docs[0].title, 'Clean DB Copy');
      assert.strictEqual(mongo.stats.execCount, 1);
    });
  });
});
