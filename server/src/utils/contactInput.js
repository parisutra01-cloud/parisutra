/**
 * Contact-message input rules (QA-15). No database, Express, or provider imports.
 * Public submission accepts only the form fields. Admin updates accept status,
 * archived, and a stored reply — nothing else.
 */

export const CONTACT_STATUSES = Object.freeze(['new', 'read', 'replied']);
export const CONTACT_FIELDS = Object.freeze(['name', 'email', 'phone', 'subject', 'message']);
export const CONTACT_UPDATE_FIELDS = Object.freeze(['status', 'archived', 'reply']);

export const CONTACT_LIMITS = Object.freeze({
  name: 120,
  email: 200,
  phone: 30,
  subject: 200,
  message: 5000,
  reply: 5000,
});

export const CONTACT_PAGE_MAX = 100_000;
export const CONTACT_LIMIT_MAX = 100;
export const CONTACT_LIMIT_DEFAULT = 20;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUIRED_MESSAGE = 'Name, email, subject, and message are required';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function text(value, field, max) {
  if (typeof value !== 'string') return { error: `${field} must be text` };
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) return { error: 'required' };
  if (trimmed.length > max) return { error: `${field} must be at most ${max} characters` };
  return { value: trimmed };
}

/** Public POST /contact body. Missing required fields keep the existing message. */
export function parseContactSubmission(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const unexpected = Object.keys(body).filter((key) => !CONTACT_FIELDS.includes(key));
  if (unexpected.length) return { error: `Unexpected field(s): ${unexpected.join(', ')}` };

  const name = text(body.name, 'name', CONTACT_LIMITS.name);
  const email = text(body.email, 'email', CONTACT_LIMITS.email);
  const subject = text(body.subject, 'subject', CONTACT_LIMITS.subject);
  const message = text(body.message, 'message', CONTACT_LIMITS.message);
  if (name.error === 'required' || email.error === 'required' || subject.error === 'required' || message.error === 'required'
    || body.name == null || body.email == null || body.subject == null || body.message == null) {
    return { error: REQUIRED_MESSAGE };
  }
  if (name.error) return { error: name.error };
  if (email.error) return { error: email.error };
  if (subject.error) return { error: subject.error };
  if (message.error) return { error: message.error };
  if (!EMAIL.test(email.value)) return { error: 'Enter a valid email address' };

  const data = {
    name: name.value,
    email: email.value.toLowerCase(),
    subject: subject.value,
    message: message.value,
  };
  if (Object.prototype.hasOwnProperty.call(body, 'phone') && body.phone != null && body.phone !== '') {
    const phone = text(body.phone, 'phone', CONTACT_LIMITS.phone);
    if (phone.error) return { error: phone.error === 'required' ? 'phone must be text' : phone.error };
    data.phone = phone.value;
  }
  return { data };
}

function queryText(value) {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== 'string') return { ok: false };
  return { ok: true, value: value.trim() };
}

/**
 * Admin list query. Omitted page/limit use defaults. Out-of-range numbers are capped.
 * A present but non-numeric value is rejected. archived defaults to the inbox (false).
 */
export function parseContactListQuery(query = {}) {
  const pageRaw = queryText(query.page);
  const limitRaw = queryText(query.limit);
  const archivedRaw = queryText(query.archived);
  if (!pageRaw.ok) return { error: 'Invalid page' };
  if (!limitRaw.ok) return { error: 'Invalid limit' };
  if (!archivedRaw.ok) return { error: 'Invalid archive filter' };

  let page = 1;
  if (pageRaw.value) {
    if (!/^[1-9]\d*$/.test(pageRaw.value)) return { error: 'Invalid page' };
    page = Math.min(CONTACT_PAGE_MAX, Number(pageRaw.value));
  }
  let limit = CONTACT_LIMIT_DEFAULT;
  if (limitRaw.value) {
    if (!/^[1-9]\d*$/.test(limitRaw.value)) return { error: 'Invalid limit' };
    limit = Math.min(CONTACT_LIMIT_MAX, Number(limitRaw.value));
  }

  let archived = false;
  if (archivedRaw.value) {
    if (archivedRaw.value === 'all') archived = 'all';
    else if (archivedRaw.value === 'true') archived = true;
    else if (archivedRaw.value === 'false') archived = false;
    else return { error: 'Invalid archive filter' };
  }

  const filter = archived === 'all' ? {} : archived === true ? { archived: true } : { archived: { $ne: true } };
  return { page, limit, skip: (page - 1) * limit, filter };
}

/**
 * Admin PATCH body. A reply is stored on the message and forces status to replied.
 * repliedAt is the supplied clock so tests stay deterministic. This does not send email.
 */
export function parseContactUpdate(body, { now = new Date() } = {}) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const unexpected = Object.keys(body).filter((key) => !CONTACT_UPDATE_FIELDS.includes(key));
  if (unexpected.length) return { error: `Unexpected field(s): ${unexpected.join(', ')}` };
  if (!CONTACT_UPDATE_FIELDS.some((key) => Object.prototype.hasOwnProperty.call(body, key))) {
    return { error: 'No changes' };
  }

  const update = {};
  if (Object.prototype.hasOwnProperty.call(body, 'status')) {
    if (typeof body.status !== 'string' || !CONTACT_STATUSES.includes(body.status)) {
      return { error: 'Status must be new, read, or replied' };
    }
    update.status = body.status;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'archived')) {
    if (typeof body.archived !== 'boolean') return { error: 'archived must be true or false' };
    update.archived = body.archived;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'reply')) {
    const reply = text(body.reply, 'reply', CONTACT_LIMITS.reply);
    if (reply.error === 'required' || reply.error) {
      return { error: reply.error === 'required' ? 'A reply cannot be empty' : reply.error };
    }
    update.reply = reply.value;
    update.status = 'replied';
    update.repliedAt = now;
  }
  return { update };
}

export function contactListBody({ messages, total, page, limit }) {
  return {
    messages,
    total,
    page,
    limit,
    pagination: {
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}
