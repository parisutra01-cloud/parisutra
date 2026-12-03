import { asyncRouter } from '../utils/asyncRouter.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { User } from '../models/User.js';
import { parseDateRange } from '../utils/orderInput.js';

const router = asyncRouter();
router.use(authRequired, adminRequired);
const paidFilter = { paymentStatus: 'paid', status: { $ne: 'cancelled' } };
function queryRange(query) {
  const parsed = parseDateRange(query);
  const createdAt = parsed.createdAt || { $gte: new Date(Date.now() - 30 * 86400000) };
  if (createdAt.$gte && createdAt.$lt && createdAt.$lt - createdAt.$gte > 366 * 86400000) {
    const error = new Error('Date range cannot exceed 366 days.'); error.status = 400; throw error;
  }
  return { ...parsed, createdAt };
}
function csvCell(value) {
  let text = value == null ? '' : value instanceof Date ? value.toISOString() : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
function csv(res, filename, headers, rows) {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
  res.send([headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n'));
}

router.get('/sales', async (req, res) => {
  const { createdAt, range } = queryRange(req.query);
  const match = { ...paidFilter, ...(createdAt ? { createdAt } : {}) };
  const [summary, daily, statuses, topProducts] = await Promise.all([
    Order.aggregate([
      { $match: match },
      { $set: { orderUnits: { $reduce: { input: { $ifNull: ['$items', []] }, initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.quantity', 0] }] } } } } },
      { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 }, units: { $sum: '$orderUnits' }, averageOrderValue: { $avg: '$total' } } },
    ]),
    Order.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Asia/Kolkata' } }, revenue: { $sum: '$total' }, orders: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Order.aggregate([
      { $match: createdAt ? { createdAt } : {} },
      { $group: {
        _id: '$status',
        count: { $sum: 1 },
        paidRevenue: { $sum: { $cond: [{ $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$status', 'cancelled'] }] }, '$total', 0] } },
      } },
      { $sort: { count: -1 } },
    ]),
    Order.aggregate([{ $match: match }, { $unwind: '$items' }, { $group: { _id: '$items.product', title: { $first: '$items.title' }, units: { $sum: '$items.quantity' }, revenue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } } } }, { $sort: { units: -1 } }, { $limit: 10 }]),
  ]);
  res.json({ range, summary: summary[0] || { revenue: 0, orders: 0, units: 0, averageOrderValue: 0 }, daily, statuses, topProducts });
});

router.get('/export', async (req, res) => {
  const type = typeof req.query.type === 'string' ? req.query.type : '';
  const allowed = ['orders', 'products', 'customers', 'sales'];
  if (!allowed.includes(type)) return res.status(400).json({ message: `type must be one of: ${allowed.join(', ')}` });
  const { createdAt } = queryRange(req.query);
  if (type === 'orders' || type === 'sales') {
    const filter = { ...(type === 'sales' ? paidFilter : {}), ...(createdAt ? { createdAt } : {}) };
    const orders = await Order.find(filter).select('orderNumber createdAt customerName customerEmail status paymentStatus total items.title items.quantity items.price').sort({ createdAt: -1 }).limit(10001).lean();
    if (orders.length > 10000) return res.status(413).json({ message: 'Export exceeds 10,000 rows. Narrow the date range and try again.' });
    if (type === 'orders') return csv(res, 'orders.csv', ['Order number', 'Date', 'Customer', 'Email', 'Status', 'Payment status', 'Total', 'Item count'], orders.map((o) => [o.orderNumber, o.createdAt, o.customerName, o.customerEmail, o.status, o.paymentStatus, o.total, (o.items || []).reduce((n, i) => n + (i.quantity || 0), 0)]));
    return csv(res, 'paid-sales.csv', ['Order number', 'Date', 'Customer', 'Email', 'Total', 'Item count'], orders.map((o) => [o.orderNumber, o.createdAt, o.customerName, o.customerEmail, o.total, (o.items || []).reduce((n, i) => n + (i.quantity || 0), 0)]));
  }
  if (type === 'products') {
    const products = await Product.find().select('title sku category price stock isActive createdAt').populate('category', 'name').sort({ createdAt: -1 }).limit(10001).lean();
    if (products.length > 10000) return res.status(413).json({ message: 'Export exceeds 10,000 rows.' });
    return csv(res, 'products.csv', ['Product', 'SKU', 'Category', 'Price', 'Stock', 'Active', 'Created at'], products.map((p) => [p.title, p.sku, p.category?.name, p.price, p.stock, p.isActive, p.createdAt]));
  }
  const customers = await User.find({ role: 'customer', ...(createdAt ? { createdAt } : {}) }).select('name email phone createdAt').sort({ createdAt: -1 }).limit(10001).lean();
  if (customers.length > 10000) return res.status(413).json({ message: 'Export exceeds 10,000 rows. Narrow the date range and try again.' });
  return csv(res, 'customers.csv', ['Name', 'Email', 'Phone', 'Joined at'], customers.map((u) => [u.name, u.email, u.phone, u.createdAt]));
});

export default router;
