'use strict';

/*
 * Password rules.
 *  - Students (and Admins in production): 12–128 characters with at least one letter and one number.
 *  - Admins in LOCAL DEVELOPMENT ONLY: exactly six digits (e.g. 123456) is also accepted, so demos are easy.
 *    Controlled by config.allowSixDigitAdminPassword, which is always false when NODE_ENV=production.
 * Passwords are always stored as bcrypt hashes, never as plain text.
 */
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
const SIX_DIGITS = /^\d{6}$/;

function passwordProblem(password, { email = '', name = '' } = {}) {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) return `Password must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`;
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Password must include at least one letter and one number.';
  const lower = password.toLowerCase();
  const localPart = email.split('@')[0].toLowerCase();
  if (localPart.length >= 4 && lower.includes(localPart)) return 'Password must not contain your email name.';
  if (name && name.length >= 4 && lower.includes(name.toLowerCase().replace(/\s+/g, ''))) return 'Password must not contain your name.';
  if (/^(.)\1+$/.test(password) || /(password|123456789|qwerty)/i.test(password)) return 'Choose a less predictable password.';
  return '';
}

function adminPasswordProblem(password, details, config) {
  if (SIX_DIGITS.test(password)) {
    return config.allowSixDigitAdminPassword ? '' : 'Six-digit Admin passwords are allowed only in local development. Use 12+ characters with letters and numbers.';
  }
  const problem = passwordProblem(password, details);
  if (problem && config.allowSixDigitAdminPassword) return `${problem} (In local development you may also use exactly six digits, e.g. 123456.)`;
  return problem;
}

module.exports = { passwordProblem, adminPasswordProblem, SIX_DIGITS, PASSWORD_MIN, PASSWORD_MAX };
