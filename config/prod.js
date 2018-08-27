module.exports = {
  googleClientID: process.env.GOOGLE_CLIENT_ID,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
  mongoURI: process.env.MONGO_URI,
  cookieKey: process.env.COOKIE_KEY,
  redisUrl: process.env.REDIS_URL,
  cacheTTL: parseInt(process.env.CACHE_TTL_SECONDS, 10) || 3600
};
