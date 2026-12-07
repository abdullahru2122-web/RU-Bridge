'use strict';

const crypto = require('node:crypto');

/* ---------- small value helpers ---------- */
const nowIso = () => new Date().toISOString();
const makeId = () => crypto.randomUUID();
const asString = (value) => String(value ?? '').trim();
const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ''));

/** Escapes LIKE wildcards so user search text is matched literally. */
const likePattern = (value) => `%${asString(value).replace(/[\\%_]/g, '\\$&')}%`;

/** Turns "a, b, c" or ["a","b"] into a clean, de-duplicated list. */
function parseStringList(value, { maxItems = 12, maxLength = 48 } = {}) {
  const input = Array.isArray(value) ? value : String(value ?? '').split(',');
  const seen = new Set();
  const result = [];
  for (const raw of input) {
    const item = asString(raw).replace(/\s+/g, ' ');
    const key = item.toLocaleLowerCase();
    if (!item || item.length > maxLength || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= maxItems) break;
  }
  return result;
}
function parseStoredList(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch (_) { return []; }
}
function tooManyItems(value, max = 12) {
  return Array.isArray(value) ? value.length > max : String(value ?? '').split(',').filter((x) => x.trim()).length > max;
}

/** Reads ?page=&limit= safely. */
function pageParams(query, { defaultLimit = 10, maxLimit = 50 } = {}) {
  const page = Math.max(1, Math.min(10000, Number.parseInt(query.page, 10) || 1));
  const limit = Math.max(1, Math.min(maxLimit, Number.parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

/* ---------- reference data ---------- */
const DEPARTMENTS = [
  'Accounting & Information Systems', 'Anthropology', 'Applied Chemistry & Chemical Engineering', 'Arabic',
  'Banking & Insurance', 'Bangla', 'Biochemistry & Molecular Biology', 'Botany', 'Chemistry',
  'Computer Science & Engineering', 'Criminology', 'Economics', 'Electrical & Electronic Engineering',
  'English', 'Environmental Science', 'Finance', 'Fisheries', 'Genetic Engineering & Biotechnology',
  'Geography & Environmental Studies', 'Geology & Mining', 'History', 'Information & Communication Engineering',
  'Islamic Studies', 'Law', 'Management', 'Marketing', 'Mathematics', 'Microbiology', 'Pharmacy',
  'Philosophy', 'Physics', 'Political Science', 'Population Science', 'Psychology', 'Public Administration',
  'Social Work', 'Sociology', 'Statistics', 'Theatre & Performance Studies', 'Zoology'
];
const allowedDepartments = new Set(DEPARTMENTS);

/** Community post types. Labels are shared with the frontend (public/common.js). */
const POST_TYPES = {
  general: 'General Campus Community',
  club: 'Student Clubs',
  teammates: 'Looking for Teammates',
  'lost-found': 'Lost & Found',
  event: 'Events & Volunteers',
  'research-project': 'Research & Study',
  'study-group': 'Study',
  hackathon: 'Hackathon',
  competition: 'Competition',
  'skills-services': 'Skill Swap',
  announcement: 'Official Announcement',
  // legacy values accepted from older databases
  'community-post': 'General Campus Community',
  'volunteer-opportunities': 'Events & Volunteers'
};
const STUDENT_POST_TYPES = new Set(['general', 'club', 'teammates', 'lost-found', 'event', 'research-project', 'study-group', 'hackathon', 'competition', 'skills-services']);
/** Types that may be previewed on the public landing page (Lost & Found may contain personal details). */
const PUBLIC_PREVIEW_TYPES = ['general', 'club', 'teammates', 'event', 'research-project', 'study-group', 'hackathon', 'competition', 'skills-services', 'announcement'];
const CLUB_CATEGORIES = new Set(['research', 'academic', 'technology', 'culture', 'sports', 'volunteering', 'other']);
const ADMIN_ROLES = ['super_admin', 'verification_admin', 'content_moderator'];
const ROLE_LABELS = {
  student: 'Student',
  super_admin: 'Super Admin',
  verification_admin: 'Verification Admin',
  content_moderator: 'Content Moderator'
};

/* ---------- record shapes sent to the browser ---------- */
/** URL of a user's profile picture (served only to signed-in users), or null for the default avatar. */
function avatarUrl(id, filename, version) {
  return filename ? `/api/avatars/${encodeURIComponent(id)}?v=${encodeURIComponent(version || '1')}` : null;
}
/** The signed-in user's OWN account details (never sent about anyone else). */
function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id, fullName: row.full_name, email: row.email, role: row.role,
    roleLabel: ROLE_LABELS[row.role] || row.role, status: row.status,
    verified: row.role !== 'student' || row.status === 'approved',
    department: row.department || '', session: row.session_name || '',
    rollNumber: row.roll_number || '', createdAt: row.created_at,
    avatarUrl: avatarUrl(row.id, row.avatar_filename, row.avatar_updated_at)
  };
}
function userRecord(row) {
  return {
    id: row.id, fullName: row.full_name, email: row.email, role: row.role,
    status: row.status, department: row.department || '', session: row.session_name || '',
    rollNumber: row.roll_number || '', createdAt: row.created_at, updatedAt: row.updated_at,
    hasIdCard: Boolean(row.id_card_filename), warningCount: Number(row.warning_count || 0),
    verificationNote: row.verification_note || '', suspensionReason: row.suspension_reason || '',
    deletedAt: row.deleted_at || null, isDemo: Boolean(row.is_demo), demoUsername: row.is_demo ? (row.demo_username || '') : '',
    avatarUrl: avatarUrl(row.id, row.avatar_filename, row.avatar_updated_at)
  };
}
function postRecord(row) {
  return {
    id: row.id, authorId: row.author_id, authorName: row.author_name, authorRole: row.author_role,
    authorDepartment: row.author_role === 'student' ? (row.author_department || '') : '',
    authorSession: row.author_role === 'student' ? (row.author_session || '') : '',
    authorAvatarUrl: avatarUrl(row.author_id, row.author_avatar, row.author_avatar_v),
    type: row.type, typeLabel: POST_TYPES[row.type] || row.category, category: row.category,
    title: row.title, body: row.body, status: row.status,
    publishedTitle: row.published_title, publishedBody: row.published_body,
    createdAt: row.created_at, updatedAt: row.updated_at, publishedAt: row.published_at,
    moderationNote: row.moderation_note || '', removedAt: row.removed_at,
    commentCount: Number(row.comment_count || 0)
  };
}
/** Full profile, for the owner only (includes private phone and visibility choices). */
function profilePayload(row) {
  return {
    bio: row.bio || '', skills: parseStoredList(row.skills_json), interests: parseStoredList(row.interests_json),
    preferredRoles: parseStoredList(row.preferred_roles_json), availability: row.availability || '', updatedAt: row.updated_at,
    phone: row.phone || '',
    visibility: { session: row.show_session !== 0, phone: Boolean(row.show_phone), availability: row.show_availability !== 0 }
  };
}
/** What other verified students may see, after applying the owner's privacy choices. */
function publicProfilePayload(row) {
  const p = profilePayload(row);
  return {
    bio: p.bio, skills: p.skills, interests: p.interests, preferredRoles: p.preferredRoles,
    availability: p.visibility.availability ? p.availability : '',
    phone: p.visibility.phone ? p.phone : '',
    session: p.visibility.session ? (row.session_name || '') : ''
  };
}
/** SQL fragment: a student's session only when they allow it. Needs aliases u (users) and sp (student_profiles). */
const SESSION_IF_VISIBLE = 'CASE WHEN COALESCE(sp.show_session,1)=1 THEN u.session_name ELSE NULL END';
function projectPayload(row) {
  return {
    id: row.id, ownerId: row.owner_id, ownerName: row.owner_name || '', ownerDepartment: row.owner_department || '',
    title: row.title, description: row.description, projectArea: row.project_area,
    requirements: row.requirements || '', interests: parseStoredList(row.interests_json),
    requiredSkills: parseStoredList(row.required_skills_json), capacity: Number(row.capacity),
    memberCount: Number(row.member_count || 0), pendingRequests: Number(row.pending_requests || 0),
    myStatus: row.my_status || null, status: row.status, stage: row.stage || 'planning',
    reviewStatus: row.review_status || 'approved', moderationNote: row.moderation_note || '',
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}
function clubPayload(row) {
  return {
    id: row.id, ownerId: row.owner_id, ownerName: row.owner_name || '', name: row.name,
    description: row.description, category: row.category, status: row.status,
    moderationNote: row.moderation_note || '', memberCount: Number(row.member_count || 0),
    pendingCount: Number(row.pending_count || 0),
    myMembershipStatus: row.my_membership_status || null, isOwner: Boolean(row.is_owner),
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}
function eventPayload(row) {
  return {
    id: row.id, createdBy: row.created_by, creatorName: row.creator_name || '', creatorRole: row.creator_role || 'student',
    clubId: row.club_id || null, clubName: row.club_name || '',
    title: row.title, description: row.description, kind: row.kind, startsAt: row.starts_at,
    venue: row.venue, capacity: row.capacity == null ? null : Number(row.capacity),
    registrationCount: Number(row.registration_count || 0), myRegistrationStatus: row.my_registration_status || null,
    status: row.status, moderationNote: row.moderation_note || '', createdAt: row.created_at
  };
}
function auditRecord(row) {
  return {
    id: row.id, actorUserId: row.actor_user_id, actorName: row.actor_name, actorRole: row.actor_role,
    action: row.action, targetType: row.target_type, targetId: row.target_id, note: row.note, createdAt: row.created_at
  };
}

/** Signals an expected, user-facing error from inside a transaction. */
class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; this.expose = true; }
}

module.exports = {
  nowIso, makeId, asString, isEmail, likePattern, parseStringList, parseStoredList, tooManyItems, pageParams,
  DEPARTMENTS, allowedDepartments, POST_TYPES, STUDENT_POST_TYPES, PUBLIC_PREVIEW_TYPES, CLUB_CATEGORIES,
  ADMIN_ROLES, ROLE_LABELS, avatarUrl, publicUser, userRecord, postRecord, profilePayload, publicProfilePayload, SESSION_IF_VISIBLE, projectPayload, clubPayload,
  eventPayload, auditRecord, HttpError
};
