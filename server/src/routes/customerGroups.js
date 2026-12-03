import mongoose from 'mongoose';
import { asyncRouter } from '../utils/asyncRouter.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { CustomerGroup } from '../models/CustomerGroup.js';
import { User } from '../models/User.js';

const router = asyncRouter();
router.use(authRequired, adminRequired);

router.get('/', async (_req, res) => {
  const [groups, counts] = await Promise.all([
    CustomerGroup.find().sort({ name: 1 }).lean(),
    User.aggregate([{ $match: { role: 'customer', customerGroup: { $ne: null } } }, { $group: { _id: '$customerGroup', count: { $sum: 1 } } }]),
  ]);
  const countMap = new Map(counts.map((row) => [String(row._id), row.count]));
  res.json({ groups: groups.map((group) => ({ ...group, customerCount: countMap.get(String(group._id)) || 0 })) });
});

router.get('/customers', async (req, res) => {
  const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
  const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 50));
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const filter = { role: 'customer' };
  if (q) { const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); filter.$or = [{ name: new RegExp(escaped, 'i') }, { email: new RegExp(escaped, 'i') }]; }
  const [customers, total] = await Promise.all([
    User.find(filter).select('name email customerGroup').populate('customerGroup', 'name').sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  res.json({ customers, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } });
});

router.post('/', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  if (name.length < 2 || name.length > 80 || description.length > 300) return res.status(400).json({ message: 'Name must be 2–80 characters; description up to 300.' });
  const key = name.toLocaleLowerCase();
  if (await CustomerGroup.exists({ key })) return res.status(409).json({ message: 'A group with this name already exists.' });
  const group = await CustomerGroup.create({ name, key, description });
  res.status(201).json({ group: { ...group.toObject(), customerCount: 0 } });
});

router.patch('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid group id.' });
  const group = await CustomerGroup.findById(req.params.id);
  if (!group) return res.status(404).json({ message: 'Customer group not found.' });
  if (Object.hasOwn(req.body || {}, 'name')) {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2 || name.length > 80) return res.status(400).json({ message: 'Name must be 2–80 characters.' });
    const key = name.toLocaleLowerCase();
    if (await CustomerGroup.exists({ key, _id: { $ne: group._id } })) return res.status(409).json({ message: 'A group with this name already exists.' });
    group.name = name; group.key = key;
  }
  if (Object.hasOwn(req.body || {}, 'description')) {
    if (typeof req.body.description !== 'string' || req.body.description.length > 300) return res.status(400).json({ message: 'Description must be up to 300 characters.' });
    group.description = req.body.description.trim();
  }
  if (Object.hasOwn(req.body || {}, 'isActive')) {
    if (typeof req.body.isActive !== 'boolean') return res.status(400).json({ message: 'isActive must be boolean.' });
    group.isActive = req.body.isActive;
  }
  await group.save();
  const customerCount = await User.countDocuments({ role: 'customer', customerGroup: group._id });
  res.json({ group: { ...group.toObject(), customerCount } });
});

router.put('/:id/members/:customerId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.customerId)) return res.status(400).json({ message: 'Invalid group or customer id.' });
  const group = await CustomerGroup.findById(req.params.id);
  if (!group) return res.status(404).json({ message: 'Customer group not found.' });
  const customer = await User.findOne({ _id: req.params.customerId, role: 'customer' });
  if (!customer) return res.status(404).json({ message: 'Customer not found.' });
  const assignedGroupId = req.body?.groupId;
  if (assignedGroupId === null) customer.customerGroup = null;
  else if (typeof assignedGroupId === 'string' && mongoose.isValidObjectId(assignedGroupId) && assignedGroupId === String(group._id)) customer.customerGroup = group._id;
  else return res.status(400).json({ message: 'groupId must match the selected group or be null.' });
  await customer.save();
  res.json({ customer: { _id: customer._id, name: customer.name, email: customer.email, customerGroup: customer.customerGroup } });
});

router.delete('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid group id.' });
  const group = await CustomerGroup.findById(req.params.id);
  if (!group) return res.status(404).json({ message: 'Customer group not found.' });
  const count = await User.countDocuments({ role: 'customer', customerGroup: group._id });
  if (count) return res.status(409).json({ message: `Move ${count} assigned customer${count === 1 ? '' : 's'} before deleting this group.` });
  await group.deleteOne();
  res.json({ deleted: true });
});

export default router;
