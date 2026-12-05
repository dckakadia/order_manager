/**
 * Helpers for building audit log payloads.
 */

const SENSITIVE_KEY = /^(pin|password|token|imageBase64)$/i;

// Strips secrets (and huge blobs) from anything about to be stored or shown in the audit trail.
const redact = (value) => {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, SENSITIVE_KEY.test(key) ? '[redacted]' : redact(v)])
    );
  }
  return value;
};

// Reads a record's current state for the audit trail. A failed read must never
// break the request being audited, so errors resolve to null.
const snapshot = async (read) => {
  try {
    return (await read()) || null;
  } catch (error) {
    console.error('Audit snapshot failed:', error.message);
    return null;
  }
};

const normalize = (v) => (v instanceof Date ? v.toISOString() : v ?? null);

// { field: { from, to } } for each listed field that differs between the two records.
const diffFields = (before, after, fields) => {
  const changed = {};
  if (!before || !after) return changed;
  for (const field of fields) {
    const from = normalize(before[field]);
    const to = normalize(after[field]);
    if (from !== to) changed[field] = { from, to };
  }
  return changed;
};

module.exports = { redact, snapshot, diffFields };
