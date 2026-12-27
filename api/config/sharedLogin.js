/**
 * Optional shared login: accounts from the owner's Supabase Auth project.
 *
 * The API runs without internet access, so the project's public signing keys are configured
 * (SHARED_LOGIN_JWKS) instead of fetched. If the project rotates its key, update that value.
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createSharedLogin(env = process.env) {
  const { SHARED_LOGIN_URL: url, SHARED_LOGIN_PUBLISHABLE_KEY: publishableKey, SHARED_LOGIN_JWKS: jwks } = env;
  if (!url && !publishableKey && !jwks) return null;

  const keys = new Map();
  try {
    if (new URL(url).origin !== url) throw new Error('SHARED_LOGIN_URL must be a bare origin');
    if (!publishableKey) throw new Error('SHARED_LOGIN_PUBLISHABLE_KEY is missing');
    for (const jwk of JSON.parse(jwks).keys) {
      if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.kid || jwk.d) {
        throw new Error('SHARED_LOGIN_JWKS must contain only public P-256 keys');
      }
      keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
    }
    if (keys.size === 0) throw new Error('SHARED_LOGIN_JWKS has no keys');
  } catch (error) {
    console.error('Shared login is disabled:', error.message);
    return null;
  }

  const issuer = `${url}/auth/v1`;
  return {
    url,
    publishableKey,
    /** Returns the verified identity, or throws. */
    verify(token) {
      const key = keys.get(jwt.decode(token, { complete: true })?.header.kid);
      if (!key) throw new Error('Unknown signing key');
      const claims = jwt.verify(token, key, {
        algorithms: ['ES256'], issuer, audience: 'authenticated', clockTolerance: 30
      });
      if (!claims.exp || claims.role !== 'authenticated' || claims.is_anonymous === true ||
          !UUID.test(claims.sub) || typeof claims.email !== 'string' || !claims.email) {
        throw new Error('Not a signed-in user');
      }
      const name = claims.user_metadata?.full_name || claims.user_metadata?.name;
      return {
        issuer,
        subject: claims.sub,
        email: claims.email.toLowerCase(),
        name: typeof name === 'string' ? name : ''
      };
    }
  };
}

module.exports = { createSharedLogin };
