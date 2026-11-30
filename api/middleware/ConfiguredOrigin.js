/** Keep browser API access within the configured application origin. */
module.exports = function configuredOrigin(origin) {
  if (!origin || new URL(origin).origin !== origin) {
    throw new Error('CORS_ORIGIN must be one explicit application origin');
  }
  return (req, res, next) => {
    const requestOrigin = req.get('origin');
    res.vary('Origin');
    if (requestOrigin && requestOrigin !== origin) {
      return res.status(403).json({ success: false, error: 'Origin not allowed' });
    }
    if (requestOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
};
