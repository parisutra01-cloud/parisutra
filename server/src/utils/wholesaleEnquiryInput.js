/**
 * Pure allow-list for wholesale enquiries. No database, Express, or provider imports.
 * Customer creates copy only the fields the storefront form sends. Status updates accept
 * one of the schema's four values and nothing else.
 */

const CUSTOMER_FIELDS = [
  'companyName',
  'contactName',
  'email',
  'phone',
  'city',
  'businessType',
  'productInterest',
  'quantity',
  'message',
  'productTitle',
  'productId',
];

const STATUSES = ['new', 'contacted', 'quoted', 'closed'];

/** 24 hex characters. Storefront placeholders such as "ws-1" do not match. */
const OBJECT_ID = /^[a-fA-F0-9]{24}$/;

function sourceOf(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  return body;
}

/**
 * Copies the customer allow-list into a new object.
 * A productId is kept only when it is a MongoDB ObjectId; any other value is omitted.
 * productTitle is kept either way. The input object is not changed.
 */
export function pickCustomerEnquiry(body) {
  const source = sourceOf(body);
  const picked = {};
  for (const key of CUSTOMER_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    if (key === 'productId') {
      const id = source.productId;
      if (typeof id === 'string' && OBJECT_ID.test(id)) picked.productId = id;
      continue;
    }
    picked[key] = source[key];
  }
  return picked;
}

/**
 * Returns the status string when it is exactly one of the schema values.
 * Missing, blank, and any other value return null. The input object is not changed.
 */
export function parseEnquiryStatus(body) {
  const status = sourceOf(body).status;
  if (typeof status !== 'string' || !STATUSES.includes(status)) return null;
  return status;
}
