function requireAuthentication(authMiddleware) {
  return (req, res, next) => {
    if (!authMiddleware) return res.status(503).json({ success: false, error: 'Authentication service unavailable' });
    return authMiddleware.verifyToken()(req, res, next);
  };
}

function requireCountryAccess(authMiddleware) {
  return (req, res, next) => {
    const countryRoute = /^\/(?:put|putCompanyParameter|read|getAllParameters|getCompany|moneytable\/update|timetable\/update|companytable\/update)\/([^/]+)/.exec(req.path);
    const cityRoute = /^\/(?:companies|events)\/([^/]+)/.exec(req.path);
    const match = countryRoute || cityRoute;
    if (!match) return next();
    let name;
    try { name = decodeURIComponent(match[1]); }
    catch { return res.status(400).json({ success: false, error: 'Invalid country path' }); }
    req.params = { ...(req.params || {}), ...(cityRoute ? { cityName: name } : { myCountry: name }) };
    return authMiddleware.requireCountryAccess()(req, res, next);
  };
}

module.exports = { requireAuthentication, requireCountryAccess };
