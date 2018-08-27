const mongoose = require('mongoose');
require('../../models/User');
require('../../models/Blog');
const { setBaseExec, resetBaseExec } = require('../../services/cache');

const User = mongoose.model('User');
const Blog = mongoose.model('Blog');

function normalizeComparable(value) {
  if (value === null || value === undefined) {
    return value;
  }
  if (
    typeof value === 'object' &&
    (value._bsontype === 'ObjectID' ||
      value._bsontype === 'ObjectId' ||
      typeof value.toHexString === 'function')
  ) {
    return value.toString();
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  return value;
}

function cloneRecord(record) {
  return JSON.parse(JSON.stringify(record));
}

function matchesFilter(record, filter) {
  const keys = Object.keys(filter || {});
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const expected = filter[key];

    if (key === '$or' && Array.isArray(expected)) {
      const anyMatch = expected.some(clause => matchesFilter(record, clause));
      if (!anyMatch) {
        return false;
      }
      continue;
    }

    if (normalizeComparable(record[key]) !== normalizeComparable(expected)) {
      return false;
    }
  }
  return true;
}

function applyOptions(records, options = {}) {
  let output = records.slice();

  if (options.sort && typeof options.sort === 'object') {
    const sortFields = Object.keys(options.sort);
    output.sort((a, b) => {
      for (let i = 0; i < sortFields.length; i += 1) {
        const field = sortFields[i];
        const dir = options.sort[field] >= 0 ? 1 : -1;
        const av = normalizeComparable(a[field]);
        const bv = normalizeComparable(b[field]);
        if (av < bv) {
          return -1 * dir;
        }
        if (av > bv) {
          return 1 * dir;
        }
      }
      return 0;
    });
  }

  if (typeof options.skip === 'number' && options.skip > 0) {
    output = output.slice(options.skip);
  }

  if (typeof options.limit === 'number' && options.limit >= 0) {
    output = output.slice(0, options.limit);
  }

  return output;
}

function createMemoryMongoHarness() {
  const collections = {
    users: [],
    blogs: []
  };
  const stats = {
    execCount: 0
  };

  const origBlogSave = Blog.prototype.save;
  const origUserSave = User.prototype.save;

  function persistDocument(collectionName, doc) {
    return doc.validate().then(() => {
      const serialized = cloneRecord(doc.toObject());
      const bucket = collections[collectionName];
      const existingIdx = bucket.findIndex(item => String(item._id) === String(serialized._id));
      if (existingIdx >= 0) {
        bucket[existingIdx] = serialized;
      } else {
        bucket.push(serialized);
      }
      doc.isNew = false;
      return doc;
    });
  }

  function install() {
    Blog.prototype.save = function() {
      return persistDocument('blogs', this);
    };

    User.prototype.save = function() {
      return persistDocument('users', this);
    };

    setBaseExec(async function() {
      stats.execCount += 1;
      const collectionName = this.mongooseCollection.name;
      const bucket = collections[collectionName] || [];
      const filter = this.getQuery();
      const options = typeof this.getOptions === 'function' ? this.getOptions() : this.options;
      const isLean = Boolean(this._mongooseOptions && this._mongooseOptions.lean);

      const matched = applyOptions(
        bucket.filter(item => matchesFilter(item, filter)),
        options
      );

      if (this.op === 'count' || this.op === 'countDocuments') {
        return matched.length;
      }

      if (this.op === 'findOne') {
        if (matched.length === 0) {
          return null;
        }
        const first = cloneRecord(matched[0]);
        return isLean ? first : this.model.hydrate(first);
      }

      return matched.map(item => {
        const copy = cloneRecord(item);
        return isLean ? copy : this.model.hydrate(copy);
      });
    });
  }

  function reset() {
    collections.users.length = 0;
    collections.blogs.length = 0;
    stats.execCount = 0;
  }

  function restore() {
    Blog.prototype.save = origBlogSave;
    User.prototype.save = origUserSave;
    resetBaseExec();
  }

  return {
    collections,
    stats,
    install,
    reset,
    restore
  };
}

module.exports = {
  createMemoryMongoHarness
};
