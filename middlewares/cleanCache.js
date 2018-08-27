const { clearHash } = require('../services/cache');

module.exports = (req, res, next) => {
  let cleaned = false;
  const originalEnd = res.end;

  // Express 4 next() does not await async handlers; evict on res.end after DB writes commit.
  res.end = function(...args) {
    if (!cleaned && req.user && req.user.id && res.statusCode < 400) {
      cleaned = true;
      Promise.resolve(clearHash(req.user.id))
        .catch(() => {})
        .then(() => {
          res.end = originalEnd;
          originalEnd.apply(this, args);
        });
      return this;
    }

    res.end = originalEnd;
    return originalEnd.apply(this, args);
  };

  next();
};
