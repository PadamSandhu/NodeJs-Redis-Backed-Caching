const mongoose = require('mongoose');
const keys = require('./config/keys');
const createApp = require('./app');

if (process.env.NODE_ENV === 'production' && !keys.mongoURI) {
  throw new Error('MONGO_URI environment variable is required in production');
}

mongoose.Promise = global.Promise;
mongoose.connect(keys.mongoURI, { useNewUrlParser: true });

const app = createApp();
const PORT = process.env.PORT || 5000;

app.listen(PORT);
