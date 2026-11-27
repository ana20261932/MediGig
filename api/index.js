import apiServer from '../server/index.js';

export default function handler(req, res) {
  if (!req.url || (!req.url.startsWith('/api') && !req.url.startsWith('/uploads'))) {
    const fwd = req.headers['x-forwarded-url'];
    if (fwd && (fwd.startsWith('/api') || fwd.startsWith('/uploads'))) {
      req.url = fwd;
    }
  }
  return apiServer.emit('request', req, res);
}
