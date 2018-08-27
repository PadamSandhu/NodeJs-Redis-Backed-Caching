const mongoose = require('mongoose');
const requireLogin = require('../middlewares/requireLogin');
const cleanCache = require('../middlewares/cleanCache');

const Blog = mongoose.model('Blog');

module.exports = app => {
  app.get('/api/blogs/:id', requireLogin, async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ error: 'Invalid blog id' });
    }

    try {
      const blog = await Blog.findOne({
        _user: req.user.id,
        _id: req.params.id
      }).cache({ key: req.user.id });

      if (!blog) {
        return res.status(404).send({ error: 'Blog not found' });
      }

      return res.send(blog);
    } catch (err) {
      return res.status(500).send({ error: 'Failed to load blog' });
    }
  });

  app.get('/api/blogs', requireLogin, async (req, res) => {
    try {
      const blogs = await Blog.find({ _user: req.user.id }).cache({
        key: req.user.id
      });

      return res.send(blogs);
    } catch (err) {
      return res.status(500).send({ error: 'Failed to load blogs' });
    }
  });

  app.post('/api/blogs', requireLogin, cleanCache, async (req, res) => {
    const { title, content } = req.body || {};

    if (
      typeof title !== 'string' ||
      !title.trim() ||
      typeof content !== 'string' ||
      !content.trim()
    ) {
      return res.status(400).send({ error: 'Title and content are required' });
    }

    const blog = new Blog({
      title: title.trim(),
      content: content.trim(),
      _user: req.user.id
    });

    try {
      await blog.save();
      return res.status(201).send(blog);
    } catch (err) {
      return res.status(400).send({ error: err.message || 'Invalid blog payload' });
    }
  });
};
