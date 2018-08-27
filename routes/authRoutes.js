const passport = require('passport');
const keys = require('../config/keys');

function isOAuthConfigured() {
  return Boolean(keys.googleClientID && keys.googleClientSecret);
}

module.exports = app => {
  app.get('/auth/google', (req, res, next) => {
    if (!isOAuthConfigured()) {
      return res.status(503).send({ error: 'Google OAuth is not configured' });
    }
    return passport.authenticate('google', {
      scope: ['profile', 'email']
    })(req, res, next);
  });

  app.get('/auth/google/callback', (req, res, next) => {
    if (!isOAuthConfigured()) {
      return res.status(503).send({ error: 'Google OAuth is not configured' });
    }
    return passport.authenticate('google')(req, res, err => {
      if (err) {
        return next(err);
      }
      return res.redirect('/blogs');
    });
  });

  app.get('/auth/logout', (req, res) => {
    if (typeof req.logout === 'function') {
      req.logout();
    }
    res.redirect('/');
  });

  app.get('/api/current_user', (req, res) => {
    res.send(req.user || '');
  });
};
