/**
 * Allow-listed CMS write input (audit QA-10). Pure: no database, Express, or providers.
 *
 * Only schema fields listed here can be written. Server-managed identity/timestamps are never
 * accepted. URL fields must be site-relative paths or https: (never javascript: / data: / etc.).
 */

import { slugify } from './slugify.js';

export const BANNER_PLACEMENTS = ['homepage-hero', 'homepage-promo', 'wholesale'];
export const BANNER_STATUSES = ['draft', 'published', 'scheduled'];
export const ANNOUNCEMENT_PLACEMENTS = ['top-bar'];
export const ANNOUNCEMENT_STATUSES = ['draft', 'published'];
export const FAQ_STATUSES = ['draft', 'published'];
export const BLOG_STATUSES = ['draft', 'published'];
export const HOMEPAGE_SECTION_KEYS = ['hero-fallback', 'promo-banner', 'story-teaser'];

const SERVER_MANAGED = new Set(['_id', '__v', 'createdAt', 'updatedAt', 'id']);

const LIMITS = {
  title: [1, 200],
  subtitle: [0, 500],
  text: [1, 500],
  question: [1, 500],
  answer: [1, 20000],
  excerpt: [0, 2000],
  content: [0, 100000],
  body: [0, 20000],
  category: [0, 120],
  author: [0, 120],
  ctaLabel: [0, 80],
  imageUrl: [1, 1000],
  coverImage: [0, 1000],
  slug: [1, 200],
};

function sourceOf(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  return body;
}

function hasOwn(input, key) {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function isBlank(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** Relative storefront path (/…) or https: URL. Rejects javascript:, data:, //evil, etc. */
export function isAllowedCmsLink(value) {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  if (!url || url.length > 2000) return false;
  if (/[\s"'<>\\]/.test(url)) return false;
  if (url.startsWith('/')) {
    if (url.startsWith('//')) return false;
    if (url.includes('..')) return false;
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Image src: /images/… or any https: URL (Cloudinary uploads and placeholders). */
export function isAllowedCmsImageUrl(value) {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  if (!url || url.length > 1000) return false;
  if (url.startsWith('/images/')) return !url.includes('..') && !/[\s"'<>\\]/.test(url);
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validationBody(errors) {
  const entries = Object.values(errors);
  const message = entries.length === 1
    ? entries[0][0].toUpperCase() + entries[0].slice(1)
    : `Please fix ${entries.length} fields`;
  return { message, errors };
}

function readString(input, key, data, errors, { required = false, min = 0, max = 500, allowEmpty = false } = {}) {
  if (!hasOwn(input, key)) {
    if (required) errors[key] = `${key} is required`;
    return;
  }
  const value = input[key];
  if (value === null || value === undefined) {
    if (required || !allowEmpty) errors[key] = `${key} is required`;
    else data[key] = '';
    return;
  }
  if (typeof value !== 'string') {
    errors[key] = `${key} must be text`;
    return;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (required || !allowEmpty) errors[key] = `${key} is required`;
    else data[key] = '';
    return;
  }
  if (trimmed.length < min || trimmed.length > max) {
    errors[key] = `${key} must be ${min ? `${min}–` : 'at most '}${max} characters`;
    return;
  }
  data[key] = trimmed;
}

function readEnum(input, key, data, errors, allowed, { required = false } = {}) {
  if (!hasOwn(input, key)) {
    if (required) errors[key] = `${key} is required`;
    return;
  }
  const value = input[key];
  if (typeof value !== 'string' || !allowed.includes(value)) {
    errors[key] = `${key} must be one of: ${allowed.join(', ')}`;
    return;
  }
  data[key] = value;
}

function readSortOrder(input, data, errors) {
  if (!hasOwn(input, 'sortOrder')) return;
  const value = input.sortOrder;
  const n = typeof value === 'number' ? value : (typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value.trim()) : NaN);
  if (!Number.isSafeInteger(n) || n < -100000 || n > 100000) {
    errors.sortOrder = 'sortOrder must be a whole number';
    return;
  }
  data.sortOrder = n;
}

function readOptionalDate(input, key, data, errors) {
  if (!hasOwn(input, key)) return;
  if (input[key] === null || input[key] === '') {
    data[key] = null;
    return;
  }
  const d = input[key] instanceof Date ? input[key] : new Date(input[key]);
  if (Number.isNaN(d.getTime())) {
    errors[key] = `${key} must be a valid date`;
    return;
  }
  data[key] = d;
}

function readOptionalLink(input, key, data, errors) {
  if (!hasOwn(input, key)) return;
  if (isBlank(input[key])) {
    data[key] = '';
    return;
  }
  if (!isAllowedCmsLink(input[key])) {
    errors[key] = `${key} must be a site path or https link`;
    return;
  }
  data[key] = String(input[key]).trim();
}

function readImage(input, key, data, errors, { required = false } = {}) {
  if (!hasOwn(input, key)) {
    if (required) errors[key] = `${key} is required`;
    return;
  }
  if (isBlank(input[key])) {
    if (required) errors[key] = `${key} is required`;
    else data[key] = '';
    return;
  }
  if (!isAllowedCmsImageUrl(input[key])) {
    errors[key] = `${key} must be an /images/ path or https URL`;
    return;
  }
  data[key] = String(input[key]).trim();
}

function rejectOperators(input, errors) {
  for (const key of Object.keys(input)) {
    if (key.startsWith('$')) errors[key] = 'Field names may not start with "$"';
  }
}

/**
 * Banner create/update fields. partial=true for updates (only provided keys are validated).
 * Never returns server-managed keys.
 */
export function parseBannerInput(body, { partial = false } = {}) {
  const input = sourceOf(body);
  const data = {};
  const errors = {};
  rejectOperators(input, errors);

  if (!partial || hasOwn(input, 'title')) {
    readString(input, 'title', data, errors, { required: true, min: LIMITS.title[0], max: LIMITS.title[1] });
  }
  if (hasOwn(input, 'subtitle')) {
    readString(input, 'subtitle', data, errors, { allowEmpty: true, max: LIMITS.subtitle[1] });
  }
  if (!partial || hasOwn(input, 'imageUrl')) {
    readImage(input, 'imageUrl', data, errors, { required: true });
  }
  if (hasOwn(input, 'ctaLabel')) {
    readString(input, 'ctaLabel', data, errors, { allowEmpty: true, max: LIMITS.ctaLabel[1] });
  }
  if (hasOwn(input, 'ctaLink')) readOptionalLink(input, 'ctaLink', data, errors);
  if (hasOwn(input, 'placement')) readEnum(input, 'placement', data, errors, BANNER_PLACEMENTS);
  if (hasOwn(input, 'status')) readEnum(input, 'status', data, errors, BANNER_STATUSES);
  readSortOrder(input, data, errors);
  readOptionalDate(input, 'publishAt', data, errors);

  return { data, errors };
}

export function parseAnnouncementInput(body, { partial = false } = {}) {
  const input = sourceOf(body);
  const data = {};
  const errors = {};
  rejectOperators(input, errors);

  if (!partial || hasOwn(input, 'text')) {
    readString(input, 'text', data, errors, { required: true, min: 1, max: LIMITS.text[1] });
  }
  if (hasOwn(input, 'linkUrl')) readOptionalLink(input, 'linkUrl', data, errors);
  if (hasOwn(input, 'placement')) readEnum(input, 'placement', data, errors, ANNOUNCEMENT_PLACEMENTS);
  if (hasOwn(input, 'status')) readEnum(input, 'status', data, errors, ANNOUNCEMENT_STATUSES);
  readSortOrder(input, data, errors);
  readOptionalDate(input, 'startAt', data, errors);
  readOptionalDate(input, 'endAt', data, errors);

  return { data, errors };
}

export function parseFaqInput(body, { partial = false } = {}) {
  const input = sourceOf(body);
  const data = {};
  const errors = {};
  rejectOperators(input, errors);

  if (!partial || hasOwn(input, 'question')) {
    readString(input, 'question', data, errors, { required: true, min: 1, max: LIMITS.question[1] });
  }
  if (!partial || hasOwn(input, 'answer')) {
    readString(input, 'answer', data, errors, { required: true, min: 1, max: LIMITS.answer[1] });
  }
  if (hasOwn(input, 'category')) {
    readString(input, 'category', data, errors, { allowEmpty: true, max: LIMITS.category[1] });
  }
  if (hasOwn(input, 'status')) readEnum(input, 'status', data, errors, FAQ_STATUSES);
  readSortOrder(input, data, errors);

  return { data, errors };
}

export function parseBlogInput(body, { partial = false } = {}) {
  const input = sourceOf(body);
  const data = {};
  const errors = {};
  rejectOperators(input, errors);

  if (!partial || hasOwn(input, 'title')) {
    readString(input, 'title', data, errors, { required: true, min: 1, max: LIMITS.title[1] });
  }

  if (hasOwn(input, 'slug') && !isBlank(input.slug)) {
    if (typeof input.slug !== 'string') errors.slug = 'slug must be text';
    else {
      const slug = slugify(input.slug).replace(/_/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
      if (!slug || slug.length > LIMITS.slug[1]) errors.slug = 'slug is invalid';
      else data.slug = slug;
    }
  } else if (!partial && data.title && !errors.title) {
    data.slug = slugify(data.title).replace(/_/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!data.slug) errors.slug = 'slug could not be derived from title';
  } else if (!partial) {
    errors.slug = errors.slug || 'slug is required';
  }

  if (hasOwn(input, 'excerpt')) readString(input, 'excerpt', data, errors, { allowEmpty: true, max: LIMITS.excerpt[1] });
  if (hasOwn(input, 'content')) readString(input, 'content', data, errors, { allowEmpty: true, max: LIMITS.content[1] });
  if (hasOwn(input, 'coverImage')) {
    if (isBlank(input.coverImage)) data.coverImage = '';
    else if (!isAllowedCmsImageUrl(input.coverImage)) errors.coverImage = 'coverImage must be an /images/ path or https URL';
    else data.coverImage = String(input.coverImage).trim();
  }
  if (hasOwn(input, 'author')) readString(input, 'author', data, errors, { allowEmpty: true, max: LIMITS.author[1] });
  if (hasOwn(input, 'status')) readEnum(input, 'status', data, errors, BLOG_STATUSES);
  readOptionalDate(input, 'publishedAt', data, errors);

  return { data, errors };
}

export function parseHomepageSectionInput(body, { partial = true } = {}) {
  const input = sourceOf(body);
  const data = {};
  const errors = {};
  rejectOperators(input, errors);

  // key is taken from the URL only — ignore or reject client key mismatches in the route
  if (hasOwn(input, 'title')) readString(input, 'title', data, errors, { allowEmpty: true, max: LIMITS.title[1] });
  if (hasOwn(input, 'subtitle')) readString(input, 'subtitle', data, errors, { allowEmpty: true, max: LIMITS.subtitle[1] });
  if (hasOwn(input, 'body')) readString(input, 'body', data, errors, { allowEmpty: true, max: LIMITS.body[1] });
  if (hasOwn(input, 'imageUrl')) {
    if (isBlank(input.imageUrl)) data.imageUrl = '';
    else if (!isAllowedCmsImageUrl(input.imageUrl)) errors.imageUrl = 'imageUrl must be an /images/ path or https URL';
    else data.imageUrl = String(input.imageUrl).trim();
  }
  if (hasOwn(input, 'ctaLabel')) readString(input, 'ctaLabel', data, errors, { allowEmpty: true, max: LIMITS.ctaLabel[1] });
  if (hasOwn(input, 'ctaLink')) readOptionalLink(input, 'ctaLink', data, errors);
  if (hasOwn(input, 'enabled')) {
    if (typeof input.enabled !== 'boolean') errors.enabled = 'enabled must be true or false';
    else data.enabled = input.enabled;
  }

  // Drop any attempt to set server-managed or key via body
  for (const key of SERVER_MANAGED) {
    if (hasOwn(data, key)) delete data[key];
  }
  if (hasOwn(data, 'key')) delete data.key;

  return { data, errors };
}

/** True when the homepage section URL key is one of the allowed enum values. */
export function isAllowedHomepageSectionKey(key) {
  return typeof key === 'string' && HOMEPAGE_SECTION_KEYS.includes(key);
}

/**
 * Keys that may appear in a banner $set after QA-01 concurrency parsing.
 * Used so parseBannerUpdate does not forward unknown / mass-assigned paths.
 */
export const BANNER_WRITE_KEYS = new Set([
  'title', 'subtitle', 'imageUrl', 'ctaLabel', 'ctaLink', 'placement', 'sortOrder', 'status', 'publishAt',
]);
