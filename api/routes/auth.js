/**
 * Authentication routes for user registration and login
 * Cloud-ready with rate limiting and security middleware
 */

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const UserService = require('../services/UserService');
const jwt = require('jsonwebtoken');
const { createSharedLogin } = require('../config/sharedLogin');
const { readCookie, cookieOptions, setSession, clearSession, sessionToken } = require('../config/session');

const LOGIN_STATE_COOKIE = 'ekosim_login';
const LOGIN_STATE_MS = 10 * 60 * 1000;

class AuthRoutes {
  constructor(authConfig, sharedLogin = createSharedLogin()) {
    this.sharedLogin = sharedLogin;
    this.router = express.Router();
    this.userService = new UserService(authConfig);
    this.authConfig = authConfig;
    this.setupMiddleware();
    this.setupRoutes();
  }

  /**
   * Setup security middleware
   */
  setupMiddleware() {
    // Rate limiting for auth endpoints
    const authLimiter = rateLimit({
      windowMs: this.authConfig.security.rateLimit.windowMs, // 15 minutes
      max: this.authConfig.security.rateLimit.maxRequests, // limit each IP to X requests per windowMs
      message: {
        success: false,
        error: 'Too many authentication attempts, please try again later.'
      },
      standardHeaders: true,
      legacyHeaders: false,
    });

    // Apply rate limiting to all auth routes
    this.router.use(authLimiter);

    // JSON parsing middleware
    this.router.use(express.json({ limit: '10mb' }));

    // Initialize user service
    this.router.use(async (req, res, next) => {
      try {
        await this.userService.initialize();
        next();
      } catch (error) {
        console.error('Failed to initialize user service:', error.message);
        res.status(500).json({
          success: false,
          error: 'Authentication service unavailable'
        });
      }
    });
  }

  /**
   * Setup authentication routes
   */
  setupRoutes() {
    // POST /api/auth/register - Register new user
    this.router.post('/register', async (req, res) => {
      try {
        const { username, email, password, level, role, assignedCountry } = req.body;

        // Validate required fields
        if (!username || !email || !password) {
          return res.status(400).json({
            success: false,
            error: 'Username, email, and password are required'
          });
        }

        // Public registration cannot grant roles or select another tenant.
        const tenantId = this.authConfig.database.defaultTenantId;
        if ((role !== undefined && role !== 'user') ||
            (req.headers['x-tenant-id'] !== undefined && req.headers['x-tenant-id'] !== tenantId)) {
          return res.status(400).json({
            success: false,
            error: 'Public registration only supports ordinary users in this application'
          });
        }

        // Register user
        const user = await this.userService.registerUser({
          username,
          email,
          password,
          level: level || 'beginner',
          role: 'user',
          assignedCountry,
          tenantId
        });

        setSession(res, this.authConfig, this.userService.generateToken(user, tenantId));

        res.status(201).json({
          success: true,
          message: 'User registered successfully',
          data: {
            user: {
              id: user.id,
              username: user.username,
              email: user.email,
              level: user.level,
              createdAt: user.createdAt
            }
          }
        });

        console.log(`✅ User registered via API: ${email}`);

      } catch (error) {
        console.error('Registration error:', error.message);
        
        // Handle specific error types
        if (error.message.includes('already exists')) {
          return res.status(409).json({
            success: false,
            error: 'User with this email already exists'
          });
        }

        if (error.message.includes('Invalid email') || error.message.includes('Password must be')) {
          return res.status(400).json({
            success: false,
            error: error.message
          });
        }

        res.status(500).json({
          success: false,
          error: 'Registration failed. Please try again.'
        });
      }
    });

    // POST /api/auth/login - Authenticate user
    this.router.post('/login', async (req, res) => {
      try {
        const { email, password } = req.body;

        // Validate required fields
        if (!email || !password) {
          return res.status(400).json({
            success: false,
            error: 'Email and password are required'
          });
        }

        // Get tenant ID (for multi-tenancy support)
        const tenantId = req.headers['x-tenant-id'] || this.authConfig.database.defaultTenantId;

        // Authenticate user
        const user = await this.userService.authenticateUser(email, password, tenantId);

        setSession(res, this.authConfig, this.userService.generateToken(user, tenantId));

        res.json({
          success: true,
          message: 'Login successful',
          data: {
            user: {
              id: user.id,
              username: user.username,
              email: user.email,
              level: user.level,
              createdAt: user.createdAt,
              lastLoginAt: user.lastLoginAt
            }
          }
        });

        console.log(`✅ User logged in via API: ${email}`);

      } catch (error) {
        console.error('Login error:', error.message);
        
        // Don't reveal specific error details for security
        res.status(401).json({
          success: false,
          error: 'Invalid email or password'
        });
      }
    });

    // POST /api/auth/logout - End the browser session
    this.router.post('/logout', (req, res) => {
      clearSession(res, this.authConfig);
      res.json({ success: true });
    });

    // GET /api/auth/shared-login - Whether the login page should offer Google
    this.router.get('/shared-login', (req, res) => {
      res.json({ success: true, data: { enabled: this.sharedLogin !== null } });
    });

    this.router.use('/google', (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      if (this.sharedLogin) return next();
      res.status(404).json({ success: false, error: 'Shared login is not available' });
    });

    // GET /api/auth/google - Leave for Google. ?redirect= is the EkoSim page to open afterwards.
    this.router.get('/google', (req, res) => {
      const { url, verifier } = this.sharedLogin.start();
      const { redirect } = req.query;
      this.setLoginState(res, {
        verifier,
        redirect: typeof redirect === 'string' && redirect.startsWith('/') ? redirect.slice(0, 500) : '/'
      });
      res.redirect(url);
    });

    // GET /api/auth/google/callback - Return from Google
    this.router.get('/google/callback', async (req, res) => {
      const { baseUrl } = this.sharedLogin;
      const { verifier, redirect } = this.readLoginState(req);
      const { code } = req.query;
      this.clearLoginState(res);
      if (!verifier || typeof code !== 'string') return res.redirect(`${baseUrl}/login?error=google`);
      let identity;
      try {
        identity = await this.sharedLogin.exchange(code, verifier);
        await this.finishSharedLogin(res, identity, '');
        res.redirect(baseUrl + redirect);
      } catch (error) {
        if (error.code === 'LINK_REQUIRED') {
          this.setLoginState(res, { identity, redirect });
          return res.redirect(`${baseUrl}/login?link=google`);
        }
        console.warn('Shared login failed:', error.message);
        res.redirect(`${baseUrl}/login?error=google`);
      }
    });

    // POST /api/auth/google/link - Connect Google to an existing account by confirming its password
    this.router.post('/google/link', async (req, res) => {
      const { identity, redirect } = this.readLoginState(req);
      const { password } = req.body;
      if (!identity) {
        return res.status(401).json({ success: false, error: 'This took too long. Please continue with Google again.' });
      }
      if (typeof password !== 'string' || !password) {
        return res.status(400).json({ success: false, error: 'Enter your EkoSim password.' });
      }
      try {
        const user = await this.finishSharedLogin(res, identity, password);
        this.clearLoginState(res);
        res.json({ success: true, data: { user, redirect } });
      } catch (error) {
        if (error.code === 'INVALID_PASSWORD') {
          return res.status(403).json({ success: false, error: 'Wrong password for the existing EkoSim account.' });
        }
        console.error('Shared login link failed:', error.message);
        res.status(500).json({ success: false, error: 'Sign-in failed. Please try again.' });
      }
    });

    // GET /api/auth/profile - Get current user profile (protected route)
    this.router.get('/profile', this.authenticateToken.bind(this), async (req, res) => {
      try {
        const userId = req.user.userId;
        const tenantId = req.user.tenantId || this.authConfig.database.defaultTenantId;

        const user = await this.userService.getUserById(userId, tenantId);

        res.json({
          success: true,
          data: {
            user: {
              id: user.id,
              username: user.username,
              email: user.email,
              level: user.level,
              createdAt: user.createdAt,
              lastLoginAt: user.lastLoginAt
            }
          }
        });

      } catch (error) {
        console.error('Profile fetch error:', error.message);
        res.status(404).json({
          success: false,
          error: 'User not found'
        });
      }
    });

    // PUT /api/auth/profile - Update user profile (protected route)
    this.router.put('/profile', this.authenticateToken.bind(this), async (req, res) => {
      try {
        const userId = req.user.userId;
        const tenantId = req.user.tenantId || this.authConfig.database.defaultTenantId;
        const { username, level } = req.body;

        const updates = {};
        if (username) updates.username = username;
        if (level) updates.level = level;

        if (Object.keys(updates).length === 0) {
          return res.status(400).json({
            success: false,
            error: 'No valid updates provided'
          });
        }

        const updatedUser = await this.userService.updateUser(userId, updates, tenantId);

        res.json({
          success: true,
          message: 'Profile updated successfully',
          data: {
            user: updatedUser
          }
        });

        console.log(`✅ User profile updated: ${updatedUser.email}`);

      } catch (error) {
        console.error('Profile update error:', error.message);
        res.status(500).json({
          success: false,
          error: 'Failed to update profile'
        });
      }
    });

    // POST /api/auth/verify - Verify JWT token
    this.router.post('/verify', async (req, res) => {
      try {
        const { token } = req.body;

        if (!token) {
          return res.status(400).json({
            success: false,
            error: 'Token is required'
          });
        }

        const decoded = this.userService.verifyToken(token);

        res.json({
          success: true,
          message: 'Token is valid',
          data: {
            userId: decoded.userId,
            email: decoded.email,
            username: decoded.username,
            level: decoded.level,
            expiresAt: new Date(decoded.exp * 1000).toISOString()
          }
        });

      } catch (error) {
        res.status(401).json({
          success: false,
          error: 'Invalid or expired token'
        });
      }
    });
  }

  /** Signs the user in, or throws an error whose code says what is missing. */
  async finishSharedLogin(res, identity, password) {
    const tenantId = this.authConfig.database.defaultTenantId;
    const user = await this.userService.loginWithIdentity(identity, password, tenantId);
    setSession(res, this.authConfig, this.userService.generateToken(user, tenantId));
    const { id, username, email, level, createdAt, lastLoginAt } = user;
    return { id, username, email, level, createdAt, lastLoginAt };
  }

  /** What the API must remember between the steps of a Google login, signed with its own key. */
  setLoginState(res, state) {
    const value = jwt.sign(state, this.loginStateKey(), { expiresIn: LOGIN_STATE_MS / 1000 });
    res.cookie(LOGIN_STATE_COOKIE, value, cookieOptions(this.authConfig, LOGIN_STATE_MS));
  }

  readLoginState(req) {
    try {
      return jwt.verify(readCookie(req, LOGIN_STATE_COOKIE), this.loginStateKey(), { algorithms: ['HS256'] });
    } catch {
      return {};
    }
  }

  clearLoginState(res) {
    const { maxAge, ...options } = cookieOptions(this.authConfig);
    res.clearCookie(LOGIN_STATE_COOKIE, options);
  }

  loginStateKey() {
    return `${this.authConfig.jwt.secret}:google-login`;
  }

  /**
   * JWT authentication middleware
   */
  authenticateToken(req, res, next) {
    const token = sessionToken(req, this.authConfig);

    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Access token required'
      });
    }

    try {
      const decoded = this.userService.verifyToken(token);
      req.user = decoded;
      next();
    } catch (error) {
      return res.status(403).json({
        success: false,
        error: 'Invalid or expired token'
      });
    }
  }

  /**
   * Get the configured router
   */
  getRouter() {
    return this.router;
  }
}

module.exports = AuthRoutes;
