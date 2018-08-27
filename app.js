const crypto = require('crypto');
const path = require('path');
const express = require('express');
const cookieSession = require('cookie-session');
const passport = require('passport');
const bodyParser = require('body-parser');
const keys = require('./config/keys');

require('./models/User');
require('./models/Blog');
require('./services/passport');
require('./services/cache');

const authRoutes = require('./routes/authRoutes');
const blogRoutes = require('./routes/blogRoutes');

function resolveSessionKey(overrideKey) {
  const configured = overrideKey || keys.cookieKey;
  if (configured) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('COOKIE_KEY environment variable is required in production');
  }
  return crypto.randomBytes(32).toString('hex');
}

function createApp(options = {}) {
  const app = express();
  const sessionKey = resolveSessionKey(options.cookieKey);

  app.disable('x-powered-by');
  app.use(bodyParser.json({ limit: '100kb' }));
  app.use(
    cookieSession({
      maxAge: 30 * 24 * 60 * 60 * 1000,
      keys: [sessionKey],
      httpOnly: true,
      sameSite: 'lax'
    })
  );
  app.use(passport.initialize());
  app.use(passport.session());

  if (typeof options.beforeRoutes === 'function') {
    options.beforeRoutes(app);
  }

  authRoutes(app);
  blogRoutes(app);

  if (process.env.NODE_ENV === 'production') {
    const buildDir = path.resolve(__dirname, 'client', 'build');
    app.use(express.static(buildDir));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(buildDir, 'index.html'));
    });
  }

  return app;
}

module.exports = createApp;
