const crypto = require('crypto');
const { pool } = require('../db/pool');

function readCookie(req, name) {
  const cookieHeader = req.headers.cookie ?? '';
  for (const part of cookieHeader.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return null;
}

// PP-04: Dispatch and FieldOps share one origin, so each keeps its own
// session cookie. The client names its app (X-FieldOps-App, or ?app= on links
// that cannot send headers, e.g. a Dispatch photo <img>); FieldOps by default.
const SESSION_COOKIES = { fieldops: 'fieldops_session', dispatch: 'dispatch_session' };
function sessionCookieName(req) {
  const app = req.headers['x-fieldops-app'] ?? req.query?.app;
  return app === 'dispatch' ? SESSION_COOKIES.dispatch : SESSION_COOKIES.fieldops;
}

function isUnsafeMethod(method) {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

async function authenticate(req, res, next) {
  const cookieToken = readCookie(req, sessionCookieName(req));
  const authorization = req.headers.authorization;
  const bearerToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
  const token = cookieToken || bearerToken;
  if (!token) return res.status(401).json({ error: 'Not authenticated' });

  if (cookieToken && isUnsafeMethod(req.method) && req.headers['x-fieldops-request'] !== '1') {
    return res.status(403).json({ error: 'CSRF validation failed' });
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  try {
    const result = await pool.query(
      `SELECT t.id, t.name, t.username, t.role, t.must_change_password
       FROM auth_sessions s
       JOIN technicians t ON t.id = s.technician_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND t.is_active = true AND s.expires_at > $2`,
      [tokenHash, new Date().toISOString()]
    );
    if (!result.rows.length) return res.status(401).json({ error: 'Invalid, expired or revoked session' });

    const row = result.rows[0];
    req.technician = {
      id: row.id,
      name: row.name,
      username: row.username,
      role: row.role,
      mustChangePassword: row.must_change_password,
    };
    req.sessionTokenHash = tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...roles) {
  const normalized = roles.map(role => String(role).toLowerCase());
  return function (req, res, next) {
    if (!req.technician) return res.status(401).json({ error: 'Not authenticated' });
    if (!normalized.includes(req.technician.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

function requirePasswordChanged(req, res, next) {
  if (req.technician?.mustChangePassword && !req.path.startsWith('/api/auth')) {
    return res.status(403).json({ error: 'Password change required', code: 'PASSWORD_CHANGE_REQUIRED' });
  }
  next();
}

module.exports = { authenticate, requireRole, requirePasswordChanged, readCookie, sessionCookieName };
