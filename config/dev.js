module.exports = {
  googleClientID: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  mongoURI: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/blog_dev',
  cookieKey: process.env.COOKIE_KEY || '',
  redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  cacheTTL: parseInt(process.env.CACHE_TTL_SECONDS, 10) || 3600
};
