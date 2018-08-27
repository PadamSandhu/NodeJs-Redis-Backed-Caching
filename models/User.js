const mongoose = require('mongoose');
const { Schema } = mongoose;

const userSchema = new Schema({
  googleId: { type: String, index: true },
  displayName: { type: String, trim: true }
});

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
