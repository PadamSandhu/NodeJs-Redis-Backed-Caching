import { FETCH_BLOGS, FETCH_BLOG } from '../actions/types';

export default function(state = {}, action) {
  switch (action.type) {
    case FETCH_BLOG: {
      const blog = action.payload;
      if (!blog || !blog._id) {
        return state;
      }
      return { ...state, [blog._id]: blog };
    }
    case FETCH_BLOGS: {
      if (!Array.isArray(action.payload)) {
        return state;
      }
      const next = { ...state };
      action.payload.forEach(blog => {
        if (blog && blog._id) {
          next[blog._id] = blog;
        }
      });
      return next;
    }
    default:
      return state;
  }
}
