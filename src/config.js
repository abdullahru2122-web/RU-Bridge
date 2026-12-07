'use strict';

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const WEAK = /replace_with|change_me|placeholder/i;

/** Reads configuration from environment variables (.env is loaded by server.js). */
function loadConfig(env = process.env) {
  const config = {
    root: ROOT,
    env: env.NODE_ENV || 'development',
    port: Number(env.PORT || 3000),
    sessionSecret: env.SESSION_SECRET || '',
    dbPath: path.resolve(env.DATABASE_PATH || path.join(ROOT, 'data', 'ru_bridge.sqlite')),
    databaseUrl: env.DATABASE_URL || '',
    privateIdDir: path.resolve(env.PRIVATE_ID_DIR || path.join(ROOT, 'private_storage', 'id_cards')),
    avatarDir: path.resolve(env.AVATAR_DIR || path.join(ROOT, 'private_storage', 'avatars')),
    publicDir: path.join(ROOT, 'public'),
    viewsDir: path.join(ROOT, 'views'),
    trustProxy: env.TRUST_PROXY,
    seedAdmin: {
      name: env.SEED_ADMIN_NAME || 'RU Bridge Admin',
      email: (env.SEED_ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase(),
      password: env.SEED_ADMIN_PASSWORD || ''
    },
    // Rate limits can be raised for automated tests only; never in production.
    authRateLimit: Number(env.AUTH_RATE_LIMIT || 20),
    mutationRateLimit: Number(env.MUTATION_RATE_LIMIT || 300)
  };
  config.isProduction = config.env === 'production';
  // Local development only: Admin passwords may be exactly six digits (e.g. 123456).
  // Never active when NODE_ENV=production, whatever ALLOW_SIX_DIGIT_ADMIN_PASSWORD says.
  config.allowSixDigitAdminPassword = !config.isProduction && String(env.ALLOW_SIX_DIGIT_ADMIN_PASSWORD || 'true').toLowerCase() !== 'false';
  return config;
}

function validateConfig(config) {
  if (!config.sessionSecret || config.sessionSecret.length < 32 || WEAK.test(config.sessionSecret)) {
    throw new Error('SESSION_SECRET is missing or too weak. Run `npm run setup`, then restart the server.');
  }
  if (config.isProduction && config.sessionSecret.length < 48) {
    throw new Error('Production SESSION_SECRET must be at least 48 characters long.');
  }
  if (config.isProduction && (config.authRateLimit > 20 || config.mutationRateLimit > 300)) {
    throw new Error('Raised rate limits are for automated tests only and are not allowed in production.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.seedAdmin.email)) {
    throw new Error('SEED_ADMIN_EMAIL in .env is not a valid email address.');
  }
  return config;
}

module.exports = { loadConfig, validateConfig, ROOT };
