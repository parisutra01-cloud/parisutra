/**
 * Admin customer list / detail / patch rules (QA-05).
 * No database, Express, or payment-provider imports.
 *
 * Total spent definition (documented for API and UI):
 * Sum of Order.total for that user's orders where paymentStatus === 'paid'.
 * Pending and failed payments are excluded. Cancelled-but-paid orders still
 * count if paymentStatus remains 'paid'. Order count and lastOrderAt use every
 * order for the user, regardless of payment status.
 */

export const ADMIN_CUSTOMER_PAGE_MAX = 100_000;
export const ADMIN_CUSTOMER_LIMIT_MAX = 100;
export const ADMIN_CUSTOMER_LIMIT_DEFAULT = 20;
export const ADMIN_CUSTOMER_NAME_MAX = 120;
export const ADMIN_CUSTOMER_PHONE_MAX = 30;
export const ADMIN_CUSTOMER_SEARCH_MAX = 100;

const OBJECT_ID = /^[a-fA-F0-9]{24}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Safe admin customer projection. Never includes password or firebaseUid.
 * Addresses are read-only on detail when provided.
 */
export function toAdminCustomer(user, stats = {}) {
  if (!user) return null;
  const id = user._id ?? user.id;
  const base = {
    id: id != null ? String(id) : null,
    name: user.name ?? null,
    email: user.email ?? null,
    phone: user.phone ?? null,
    role: user.role ?? null,
    marketingOptIn: Boolean(user.marketingOptIn),
    createdAt: user.createdAt ?? null,
    updatedAt: user.updatedAt ?? null,
    orderCount: Number(stats.orderCount) || 0,
    totalSpent: typeof stats.totalSpent === 'number' && Number.isFinite(stats.totalSpent)
      ? Math.round(stats.totalSpent * 100) / 100
      : 0,
    lastOrderAt: stats.lastOrderAt ?? null,
  };
  if (Array.isArray(user.addresses)) {
    base.addresses = user.addresses.map((a) => ({
      id: a._id != null ? String(a._id) : null,
      label: a.label ?? null,
      fullName: a.fullName ?? null,
      phone: a.phone ?? null,
      line1: a.line1 ?? null,
      line2: a.line2 ?? null,
      city: a.city ?? null,
      state: a.state ?? null,
      pincode: a.pincode ?? null,
      isDefault: Boolean(a.isDefault),
    }));
  }
  return base;
}

/** Strip forbidden keys if a raw document is ever passed through. */
export function assertSafeCustomerProjection(customer) {
  if (!customer || typeof customer !== 'object') return customer;
  if ('password' in customer || 'firebaseUid' in customer) {
    throw new Error('Unsafe customer projection');
  }
  return customer;
}

export function parseAdminCustomerListQuery(query = {}) {
  const pageRaw = query.page;
  const limitRaw = query.limit;
  const qRaw = query.q;
  if (pageRaw !== undefined && typeof pageRaw !== 'string') return { error: 'Invalid page' };
  if (limitRaw !== undefined && typeof limitRaw !== 'string') return { error: 'Invalid limit' };
  if (qRaw !== undefined && typeof qRaw !== 'string') return { error: 'Invalid search' };

  let page = 1;
  if (pageRaw && pageRaw.trim()) {
    if (!/^[1-9]\d*$/.test(pageRaw.trim())) return { error: 'Invalid page' };
    page = Math.min(ADMIN_CUSTOMER_PAGE_MAX, Number(pageRaw.trim()));
  }
  let limit = ADMIN_CUSTOMER_LIMIT_DEFAULT;
  if (limitRaw && limitRaw.trim()) {
    if (!/^[1-9]\d*$/.test(limitRaw.trim())) return { error: 'Invalid limit' };
    limit = Math.min(ADMIN_CUSTOMER_LIMIT_MAX, Number(limitRaw.trim()));
  }

  const filter = { role: 'customer' };
  const q = (qRaw || '').trim();
  if (q) {
    if (q.length > ADMIN_CUSTOMER_SEARCH_MAX) {
      return { error: `Search must be at most ${ADMIN_CUSTOMER_SEARCH_MAX} characters` };
    }
    const contains = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ name: contains }, { email: contains }, { phone: contains }];
  }

  return { page, limit, skip: (page - 1) * limit, filter, q };
}

export function parseAdminCustomerId(id) {
  if (typeof id !== 'string' || !OBJECT_ID.test(id)) return { error: 'Invalid id' };
  return { id };
}

/**
 * Admin PATCH body: name and/or phone only.
 * Rejects role, email, password, firebaseUid, addresses, wishlist, etc.
 */
export function parseAdminCustomerUpdate(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const unexpected = Object.keys(body).filter((key) => key !== 'name' && key !== 'phone');
  if (unexpected.length) return { error: `Unexpected field(s): ${unexpected.join(', ')}` };
  if (!Object.prototype.hasOwnProperty.call(body, 'name') && !Object.prototype.hasOwnProperty.call(body, 'phone')) {
    return { error: 'No changes' };
  }

  const update = {};
  if (Object.prototype.hasOwnProperty.call(body, 'name')) {
    if (typeof body.name !== 'string') return { error: 'name must be text' };
    const name = body.name.trim().replace(/\s+/g, ' ');
    if (!name) return { error: 'name cannot be empty' };
    if (name.length > ADMIN_CUSTOMER_NAME_MAX) {
      return { error: `name must be at most ${ADMIN_CUSTOMER_NAME_MAX} characters` };
    }
    update.name = name;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'phone')) {
    if (body.phone == null || body.phone === '') {
      update.phone = '';
    } else if (typeof body.phone !== 'string') {
      return { error: 'phone must be text' };
    } else {
      const phone = body.phone.trim().replace(/\s+/g, ' ');
      if (phone.length > ADMIN_CUSTOMER_PHONE_MAX) {
        return { error: `phone must be at most ${ADMIN_CUSTOMER_PHONE_MAX} characters` };
      }
      update.phone = phone;
    }
  }
  return { update };
}

/**
 * Pure merge of order rows into per-user stats.
 * paidTotal adds order.total only when paymentStatus === 'paid'.
 */
export function accumulateOrderStats(orders) {
  const byUser = new Map();
  for (const order of orders || []) {
    const key = String(order.user);
    let row = byUser.get(key);
    if (!row) {
      row = { orderCount: 0, totalSpent: 0, lastOrderAt: null };
      byUser.set(key, row);
    }
    row.orderCount += 1;
    if (order.paymentStatus === 'paid' && typeof order.total === 'number' && Number.isFinite(order.total)) {
      row.totalSpent += order.total;
    }
    const at = order.createdAt ? new Date(order.createdAt) : null;
    if (at && !Number.isNaN(at.getTime()) && (!row.lastOrderAt || at > row.lastOrderAt)) {
      row.lastOrderAt = at;
    }
  }
  for (const row of byUser.values()) {
    row.totalSpent = Math.round(row.totalSpent * 100) / 100;
  }
  return byUser;
}

export function statsForUser(map, userId) {
  const row = map.get(String(userId));
  return row || { orderCount: 0, totalSpent: 0, lastOrderAt: null };
}

export function adminCustomerListBody({ customers, total, page, limit }) {
  return {
    customers,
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

/** CSV cell escaping: wrap when needed; double internal quotes. */
export function escapeCsvCell(value) {
  if (value == null) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function customersToCsvRows(customers) {
  const header = ['ID', 'Name', 'Email', 'Phone', 'Orders', 'Total Spent (paid)', 'Last Order', 'Joined'];
  const lines = [header.map(escapeCsvCell).join(',')];
  for (const c of customers || []) {
    lines.push([
      c.id,
      c.name,
      c.email,
      c.phone,
      c.orderCount,
      c.totalSpent,
      c.lastOrderAt ? new Date(c.lastOrderAt).toISOString() : '',
      c.createdAt ? new Date(c.createdAt).toISOString() : '',
    ].map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}

/**
 * Mongo aggregation stages to compute order stats for a set of user ids.
 * Kept pure so unit tests can assert the paid-only spend expression.
 */
export function orderStatsMatchStage(userIds) {
  return { $match: { user: { $in: userIds } } };
}

export function orderStatsGroupStage() {
  return {
    $group: {
      _id: '$user',
      orderCount: { $sum: 1 },
      totalSpent: {
        $sum: {
          $cond: [
            { $eq: ['$paymentStatus', 'paid'] },
            { $ifNull: ['$total', 0] },
            0,
          ],
        },
      },
      lastOrderAt: { $max: '$createdAt' },
    },
  };
}
