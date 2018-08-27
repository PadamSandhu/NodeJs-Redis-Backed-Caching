# NodeJs-Redis-Backed-Caching

Adds caching, with optional TTL, to queries made against MongoDB via Mongoose, in an Express and React application. Results are stored under a key derived from the collection, operation and filters applied, the latter normalized and sorted. On successful write operations, the relevant keys for the current user are deleted from Redis. Results retrieved from Redis are converted to appropriate Mongoose model instances.

## Quick Start

```bash
cp .env.example .env
npm install
npm test
npm run build
npm start
```

## Scripts

| Script | Command |
| --- | --- |
| `npm start` | `node index.js` |
| `npm run server` | `nodemon index.js --ignore test --ignore client` |
| `npm run client` | `npm run start --prefix client` |
| `npm run dev` | `concurrently "npm run server" "npm run client"` |
| `npm test` | `NODE_ENV=test mocha "test/**/*.test.js" --exit` |
| `npm run build` | `NPM_CONFIG_PRODUCTION=false npm install --prefix client && npm run build --prefix client` |
| `npm run heroku-postbuild` | `npm run build` |

## Environment

```ini
PORT=5000
NODE_ENV=development
MONGO_URI=mongodb://127.0.0.1:27017/blog_dev
REDIS_URL=redis://127.0.0.1:6379
CACHE_TTL_SECONDS=3600
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
COOKIE_KEY=
```

## License

MIT
