/** The browser session: the EkoSim token in a cookie that page scripts cannot read. */

const jwt = require('jsonwebtoken');

const SESSION_COOKIE = 'ekosim_session';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return '';
}

/** Cookies are limited to this host, and Secure whenever the site itself uses HTTPS. */
function cookieOptions(authConfig, maxAge) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: authConfig.security.corsOrigin.startsWith('https://'),
    path: '/',
    maxAge
  };
}

function setSession(res, authConfig, token) {
  const maxAge = Math.max(0, jwt.decode(token).exp * 1000 - Date.now());
  res.cookie(SESSION_COOKIE, token, cookieOptions(authConfig, maxAge));
}

function clearSession(res, authConfig) {
  const { maxAge, ...options } = cookieOptions(authConfig);
  res.clearCookie(SESSION_COOKIE, options);
}

/**
 * The token from the Authorization header (scripts) or the cookie (browsers). A browser sends the
 * cookie by itself, so a cookie may change data only when the request comes from EkoSim's own pages.
 */
function sessionToken(req, authConfig) {
  const header = req.headers.authorization;
  if (header) return header.startsWith('Bearer ') ? header.slice(7) : header;
  if (!SAFE_METHODS.has(req.method) && req.headers.origin !== authConfig.security.corsOrigin) return '';
  return readCookie(req, SESSION_COOKIE);
}

module.exports = { SESSION_COOKIE, readCookie, cookieOptions, setSession, clearSession, sessionToken };
