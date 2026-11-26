import mongoose from 'mongoose';
import { asyncRouter } from '../utils/asyncRouter.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { ReturnRequest } from '../models/ReturnRequest.js';
import { ReturnRequestError, createReturnRequest, latestReturnForCustomer } from '../services/returnRequestService.js';
import { parseReturnAdminUpdate, parseReturnCreate, parseReturnListQuery } from '../utils/returnRequestInput.js';

const router = asyncRouter();

function badRequest(res, message) {
  return res.status(400).json({ message });
}

function fail(res, next, err) {
  if (err instanceof ReturnRequestError) return res.status(err.status).json({ message: err.message });
  return next(err);
}

router.post('/', authRequired, async (req, res, next) => {
  const parsed = parseReturnCreate(req.body);
  if (parsed.error) return badRequest(res, parsed.error);
  try {
    const request = await createReturnRequest({ userId: req.userId, ...parsed.data });
    res.status(201).json({ request });
  } catch (err) {
    fail(res, next, err);
  }
});

router.get('/mine', authRequired, async (req, res, next) => {
  const orderId = typeof req.query.orderId === 'string' ? req.query.orderId : '';
  try {
    const request = await latestReturnForCustomer(req.userId, orderId);
    res.json({ request });
  } catch (err) {
    fail(res, next, err);
  }
});

router.get('/', authRequired, adminRequired, async (req, res) => {
  const parsed = parseReturnListQuery(req.query);
  if (parsed.error) return badRequest(res, parsed.error);
  const [requests, total] = await Promise.all([
    ReturnRequest.find(parsed.filter)
      .populate('order', 'orderNumber customerName total')
      .populate('user', 'name email')
      .sort({ createdAt: -1, _id: -1 })
      .skip(parsed.skip)
      .limit(parsed.limit),
    ReturnRequest.countDocuments(parsed.filter),
  ]);
  res.json({
    requests,
    pagination: {
      page: parsed.page,
      limit: parsed.limit,
      total,
      pages: Math.max(1, Math.ceil(total / parsed.limit)),
    },
  });
});

router.patch('/:id', authRequired, adminRequired, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  try {
    const current = await ReturnRequest.findById(req.params.id).populate('order', 'total');
    if (!current) return res.status(404).json({ message: 'Return request not found' });
    const parsed = parseReturnAdminUpdate(req.body, {
      from: current.status,
      orderTotal: current.order?.total,
    });
    if (parsed.error) return badRequest(res, parsed.error);
    current.set(parsed.update);
    await current.save();
    res.json({ request: current });
  } catch (err) {
    fail(res, next, err);
  }
});

export default router;
