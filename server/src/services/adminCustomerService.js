import { Order } from '../models/Order.js';
import { User } from '../models/User.js';
import {
  adminCustomerListBody,
  orderStatsGroupStage,
  orderStatsMatchStage,
  parseAdminCustomerId,
  parseAdminCustomerListQuery,
  parseAdminCustomerUpdate,
  statsForUser,
  toAdminCustomer,
} from '../utils/adminCustomerInput.js';

export class AdminCustomerError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function orderStatsByUserIds(userIds) {
  if (!userIds.length) return new Map();
  const rows = await Order.aggregate([
    orderStatsMatchStage(userIds),
    orderStatsGroupStage(),
  ]);
  const map = new Map();
  for (const row of rows) {
    map.set(String(row._id), {
      orderCount: row.orderCount || 0,
      totalSpent: typeof row.totalSpent === 'number' ? Math.round(row.totalSpent * 100) / 100 : 0,
      lastOrderAt: row.lastOrderAt || null,
    });
  }
  return map;
}

export async function listAdminCustomers(query) {
  const parsed = parseAdminCustomerListQuery(query);
  if (parsed.error) throw new AdminCustomerError(400, parsed.error);

  const [users, total] = await Promise.all([
    User.find(parsed.filter)
      .select('name email phone role marketingOptIn createdAt updatedAt')
      .sort({ createdAt: -1, _id: -1 })
      .skip(parsed.skip)
      .limit(parsed.limit)
      .lean(),
    User.countDocuments(parsed.filter),
  ]);

  const stats = await orderStatsByUserIds(users.map((u) => u._id));
  const customers = users.map((u) => toAdminCustomer(u, statsForUser(stats, u._id)));
  return adminCustomerListBody({
    customers,
    total,
    page: parsed.page,
    limit: parsed.limit,
  });
}

export async function getAdminCustomer(id) {
  const parsed = parseAdminCustomerId(id);
  if (parsed.error) throw new AdminCustomerError(400, parsed.error);

  const user = await User.findOne({ _id: parsed.id, role: 'customer' })
    .select('name email phone role marketingOptIn addresses createdAt updatedAt')
    .lean();
  if (!user) throw new AdminCustomerError(404, 'Customer not found');

  const stats = await orderStatsByUserIds([user._id]);
  return { customer: toAdminCustomer(user, statsForUser(stats, user._id)) };
}

export async function updateAdminCustomer(id, body) {
  const idParsed = parseAdminCustomerId(id);
  if (idParsed.error) throw new AdminCustomerError(400, idParsed.error);
  const parsed = parseAdminCustomerUpdate(body);
  if (parsed.error) throw new AdminCustomerError(400, parsed.error);

  const user = await User.findOneAndUpdate(
    { _id: idParsed.id, role: 'customer' },
    { $set: parsed.update },
    { new: true, runValidators: true }
  )
    .select('name email phone role marketingOptIn addresses createdAt updatedAt')
    .lean();
  if (!user) throw new AdminCustomerError(404, 'Customer not found');

  const stats = await orderStatsByUserIds([user._id]);
  return { customer: toAdminCustomer(user, statsForUser(stats, user._id)) };
}
