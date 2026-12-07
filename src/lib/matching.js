'use strict';

/*
 * Research Partner Matching — rule-based and explainable.
 * No machine-learning model or external AI service is used.
 *
 * Fit score (0–100) = sum of these parts:
 *   Research interests overlap ........ up to 40
 *   Skills overlap ..................... up to 20
 *   Covers skills your projects need ... up to 15
 *   Same department .................... 10
 *   Complementary preferred roles ...... up to 10
 *   Both shared availability ........... 5
 *
 * "Overlap" counts an exact match as 1 and a related match (a shared meaningful word, such as
 * "machine learning" and "machine vision") as 0.5, divided by the size of both lists combined.
 * The score ranks suggestions; it is NOT a probability that a collaboration will succeed.
 */

const WEIGHTS = { interests: 40, skills: 20, projectNeeds: 15, department: 10, roles: 10, availability: 5 };
const STOP_WORDS = new Set(['and', 'the', 'for', 'with', 'from', 'into', 'using', 'based', 'study', 'studies', 'research', 'analysis', 'system', 'systems', 'data']);

const norm = (s) => String(s || '').toLocaleLowerCase().replace(/[^\p{L}\p{N}+#. ]/gu, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length >= 4 && !STOP_WORDS.has(w)));

/** Compares two lists; returns a 0–1 similarity plus the exact and related items for explanations. */
function compareLists(mine, theirs) {
  const a = mine.map((x) => ({ raw: x, key: norm(x), words: words(x) })).filter((x) => x.key);
  const b = theirs.map((x) => ({ raw: x, key: norm(x), words: words(x) })).filter((x) => x.key);
  if (!a.length || !b.length) return { similarity: 0, shared: [], related: [] };
  const usedB = new Set();
  const shared = [];
  const related = [];
  for (const item of a) {
    const exact = b.findIndex((other, i) => !usedB.has(i) && other.key === item.key);
    if (exact >= 0) { usedB.add(exact); shared.push(b[exact].raw); continue; }
    const partial = b.findIndex((other, i) => !usedB.has(i) && [...item.words].some((w) => other.words.has(w)));
    if (partial >= 0) { usedB.add(partial); related.push(`${item.raw} ↔ ${b[partial].raw}`); }
  }
  const matched = shared.length + related.length;
  const union = a.length + b.length - matched;
  return { similarity: union ? (shared.length + 0.5 * related.length) / union : 0, shared, related };
}

/**
 * @param me        { department, skills[], interests[], preferredRoles[], availability }
 * @param candidate same shape
 * @param neededSkills skills required by the current user's own open projects
 */
function scoreCandidate(me, candidate, neededSkills = []) {
  const interests = compareLists(me.interests, candidate.interests);
  const skills = compareLists(me.skills, candidate.skills);
  const needs = compareLists(neededSkills, candidate.skills);
  const needsCovered = neededSkills.length ? (needs.shared.length + 0.5 * needs.related.length) / neededSkills.length : 0;
  const sameDepartment = Boolean(me.department && candidate.department && me.department === candidate.department);
  const myRoles = new Set(me.preferredRoles.map(norm));
  const newRoles = candidate.preferredRoles.filter((r) => !myRoles.has(norm(r)));
  const roleScore = me.preferredRoles.length && candidate.preferredRoles.length ? Math.min(1, newRoles.length / 2) : 0;
  const availability = Boolean(me.availability && candidate.availability);

  const parts = {
    interests: Math.round(WEIGHTS.interests * interests.similarity),
    skills: Math.round(WEIGHTS.skills * skills.similarity),
    projectNeeds: Math.round(WEIGHTS.projectNeeds * Math.min(1, needsCovered)),
    department: sameDepartment ? WEIGHTS.department : 0,
    roles: Math.round(WEIGHTS.roles * roleScore),
    availability: availability ? WEIGHTS.availability : 0
  };
  const score = Math.min(100, Object.values(parts).reduce((sum, n) => sum + n, 0));

  const reasons = [];
  if (interests.shared.length) reasons.push(`Shared research interests: ${interests.shared.join(', ')}`);
  if (interests.related.length) reasons.push(`Related interests: ${interests.related.join('; ')}`);
  if (skills.shared.length) reasons.push(`Shared skills: ${skills.shared.join(', ')}`);
  if (parts.projectNeeds) reasons.push(`Has skills your open projects need: ${[...needs.shared, ...needs.related.map((r) => r.split(' ↔ ')[1])].join(', ')}`);
  if (sameDepartment) reasons.push('Same department');
  if (parts.roles) reasons.push(`Prefers roles you have not listed: ${newRoles.slice(0, 3).join(', ')}`);
  if (availability) reasons.push(`Availability: ${candidate.availability}`);
  // Only suggest people with at least one real point of overlap; department or availability alone is not enough.
  const meaningful = parts.interests + parts.skills + parts.projectNeeds + parts.roles > 0;
  return { score, parts, reasons, meaningful };
}

module.exports = { scoreCandidate, compareLists, WEIGHTS };
