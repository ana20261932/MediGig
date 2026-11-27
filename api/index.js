import apiServer from '../server/index.js';

export default function handler(req, res) {
  const originalUrl = req.headers['x-forwarded-url'] || req.headers['x-matched-path'] || req.url;
  if (originalUrl && (originalUrl.startsWith('/api') || originalUrl.startsWith('/uploads'))) {
    req.url = originalUrl;
  }
  return apiServer.emit('request', req, res);
}
