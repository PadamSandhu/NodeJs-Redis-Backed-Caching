# NodeJs-Redis-Backed-Caching

This is an Express/Mongoose/React blog application which adds a `.cache()` function to `Mongoose.Query.prototype`. If this function is called as part of a query chain, the result will be stored in Redis, keyed by collection name, type of operation and ordered list of keys in the filter object. The time to live for these entries can be set via `CACHE_TTL_SECONDS` (defaults to `3600`).

![Mongoose query cache-aside and Redis invalidation flow](docs/architecture.svg)

## Document rehydration & invalidation

When returning data from a cache hit, the JSON objects are converted back to Mongoose `Document` instances, so all virtuals etc. should work correctly. Various routes which modify blogs will delete the relevant key(s) from the current user's hash in Redis following a successful operation.

## Running locally

Copy `.env.example` to `.env` and fill in appropriate values for at least `MONGO_URI`, `REDIS_URL` and the various OAuth and cookie secret keys. You can then run the tests, or start the Express server and React front-end with `npm run dev`:

```bash
cp .env.example .env
npm install
npm test
npm run dev
```
