const assert = require('assert');
const mongoose = require('mongoose');
const request = require('supertest');
const createApp = require('../app');
const { setCacheClient } = require('../services/cache');
const { createMemoryRedisClient } = require('../services/redisClient');
const { createMemoryMongoHarness } = require('./helpers/memoryMongo');

const User = mongoose.model('User');
const Blog = mongoose.model('Blog');

describe('Express API Routes, Auth Enforcement & cleanCache Middleware', () => {
  const mongo = createMemoryMongoHarness();
  let redisClient;
  let app;

  before(() => {
    mongo.install();
  });

  after(() => {
    mongo.restore();
  });

  beforeEach(() => {
    mongo.reset();
    redisClient = createMemoryRedisClient();
    setCacheClient(redisClient);

    app = createApp({
      beforeRoutes(expressApp) {
        expressApp.post('/__test/session', (req, res, next) => {
          const user = User.hydrate(req.body.user);
          req.login(user, err => {
            if (err) {
              return next(err);
            }
            return res.status(204).end();
          });
        });
      }
    });
  });

  async function createAuthenticatedAgent(displayName) {
    const user = await new User({
      googleId: `gid-${new mongoose.Types.ObjectId().toHexString()}`,
      displayName
    }).save();

    const agent = request.agent(app);
    await agent
      .post('/__test/session')
      .send({ user: user.toObject() })
      .expect(204);

    mongo.stats.execCount = 0;
    return { agent, user };
  }

  describe('authentication & session routes', () => {
    it('rejects unauthenticated requests across all /api/blogs endpoints with 401', async () => {
      const sampleId = new mongoose.Types.ObjectId().toHexString();

      const listRes = await request(app).get('/api/blogs').expect(401);
      assert.strictEqual(listRes.body.error, 'You must log in!');

      await request(app).get(`/api/blogs/${sampleId}`).expect(401);
      await request(app)
        .post('/api/blogs')
        .send({ title: 'Blocked', content: 'No session' })
        .expect(401);
    });

    it('tracks authenticated user session and clears session on /auth/logout', async () => {
      const anonRes = await request(app).get('/api/current_user').expect(200);
      assert.strictEqual(anonRes.text, '');

      const { agent, user } = await createAuthenticatedAgent('Padam');
      const currentRes = await agent.get('/api/current_user').expect(200);
      assert.strictEqual(currentRes.body._id, user.id);
      assert.strictEqual(currentRes.body.displayName, 'Padam');

      await agent.get('/auth/logout').expect(302);
      const afterLogout = await agent.get('/api/current_user').expect(200);
      assert.strictEqual(afterLogout.text, '');
    });
  });

  describe('input validation & tenant isolation', () => {
    it('validates blog creation payloads and does not evict cache on 400 validation errors', async () => {
      const { agent, user } = await createAuthenticatedAgent('Author');
      await new Blog({ title: 'Seed', content: 'Initial', _user: user._id }).save();

      await agent.get('/api/blogs').expect(200);
      assert.strictEqual(mongo.stats.execCount, 2);

      const beforeFailExecs = mongo.stats.execCount;
      await agent.post('/api/blogs').send({ title: '   ', content: 'Valid' }).expect(400);
      await agent.post('/api/blogs').send({ title: 'Valid', content: '' }).expect(400);

      await agent.get('/api/blogs').expect(200);
      const listAfterInvalidPosts = await agent.get('/api/blogs').expect(200);
      assert.strictEqual(listAfterInvalidPosts.body.length, 1);
      assert.strictEqual(redisClient.hashes.size, 1);
      assert.strictEqual(mongo.stats.execCount - beforeFailExecs, 4);
    });

    it('returns 400 for malformed blog IDs and 404 for another user blog', async () => {
      const { agent: agentA } = await createAuthenticatedAgent('Alice');
      const { user: userB } = await createAuthenticatedAgent('Bob');
      const bobBlog = await new Blog({
        title: 'Private to Bob',
        content: 'Confidential',
        _user: userB._id
      }).save();

      await agentA.get('/api/blogs/not-an-objectid').expect(400);
      await agentA.get(`/api/blogs/${bobBlog.id}`).expect(404);
    });
  });

  describe('end-to-end HTTP caching, cleanCache invalidation & Redis outage resilience', () => {
    it('caches GET /api/blogs and GET /api/blogs/:id, then invalidates user hash on POST /api/blogs', async () => {
      const { agent: agentA, user: userA } = await createAuthenticatedAgent('Alice');
      const { agent: agentB, user: userB } = await createAuthenticatedAgent('Bob');

      const seedA = await new Blog({
        title: 'Alice Post 1',
        content: 'Cached first',
        _user: userA._id
      }).save();
      await new Blog({
        title: 'Bob Post 1',
        content: 'Untouched cache',
        _user: userB._id
      }).save();

      const firstListA = await agentA.get('/api/blogs').expect(200);
      assert.strictEqual(firstListA.body.length, 1);

      const firstShowA = await agentA.get(`/api/blogs/${seedA.id}`).expect(200);
      assert.strictEqual(firstShowA.body.title, 'Alice Post 1');

      await agentB.get('/api/blogs').expect(200);

      mongo.collections.blogs[0].title = 'Mutated Behind Cache';
      const cachedShowA = await agentA.get(`/api/blogs/${seedA.id}`).expect(200);
      assert.strictEqual(cachedShowA.body.title, 'Alice Post 1');

      const createRes = await agentA
        .post('/api/blogs')
        .send({ title: 'Alice Post 2', content: 'Triggers cleanCache' })
        .expect(201);
      assert.strictEqual(createRes.body.title, 'Alice Post 2');

      const refreshedListA = await agentA.get('/api/blogs').expect(200);
      assert.strictEqual(refreshedListA.body.length, 2);
      assert.strictEqual(refreshedListA.body[0].title, 'Mutated Behind Cache');
      assert.strictEqual(refreshedListA.body[1].title, 'Alice Post 2');

      mongo.collections.blogs[1].title = 'Bob Mutated Behind Cache';
      const cachedListB = await agentB.get('/api/blogs').expect(200);
      assert.strictEqual(cachedListB.body[0].title, 'Bob Post 1');
    });

    it('serves GET and POST /api/blogs without error when Redis is completely offline', async () => {
      const { agent } = await createAuthenticatedAgent('OfflineRedisUser');
      await redisClient.quit();

      const created = await agent
        .post('/api/blogs')
        .send({ title: 'Written During Outage', content: 'Still succeeds' })
        .expect(201);
      assert.strictEqual(created.body.title, 'Written During Outage');

      const list = await agent.get('/api/blogs').expect(200);
      assert.strictEqual(list.body.length, 1);
      assert.strictEqual(list.body[0].title, 'Written During Outage');
    });
  });
});
