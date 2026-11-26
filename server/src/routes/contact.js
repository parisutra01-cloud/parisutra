import mongoose from 'mongoose';
import { asyncRouter } from '../utils/asyncRouter.js';
import { ContactMessage } from '../models/ContactMessage.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import {
  contactListBody, parseContactListQuery, parseContactSubmission, parseContactUpdate,
} from '../utils/contactInput.js';

const router = asyncRouter();

function badRequest(res, message) {
  return res.status(400).json({ message });
}

router.post('/', async (req, res, next) => {
  try {
    const parsed = parseContactSubmission(req.body);
    if (parsed.error) return badRequest(res, parsed.error);
    const doc = await ContactMessage.create(parsed.data);
    res.status(201).json({ message: 'Thank you! We will get back to you soon.', id: doc._id });
  } catch (err) {
    // Unexpected DB failures → central handler (503/400). Validation 400 above unchanged.
    return next(err);
  }
});

router.get('/', authRequired, adminRequired, async (req, res) => {
  const parsed = parseContactListQuery(req.query);
  if (parsed.error) return badRequest(res, parsed.error);
  const [messages, total] = await Promise.all([
    ContactMessage.find(parsed.filter).sort({ createdAt: -1, _id: -1 }).skip(parsed.skip).limit(parsed.limit),
    ContactMessage.countDocuments(parsed.filter),
  ]);
  res.json(contactListBody({ messages, total, page: parsed.page, limit: parsed.limit }));
});

router.patch('/:id', authRequired, adminRequired, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  const parsed = parseContactUpdate(req.body);
  if (parsed.error) return badRequest(res, parsed.error);
  try {
    const message = await ContactMessage.findByIdAndUpdate(
      req.params.id,
      { $set: parsed.update },
      { new: true, runValidators: true },
    );
    if (!message) return res.status(404).json({ message: 'Message not found' });
    res.json({ message });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', authRequired, adminRequired, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  try {
    const message = await ContactMessage.findByIdAndDelete(req.params.id);
    if (!message) return res.status(404).json({ message: 'Message not found' });
    res.json({ message: 'Message deleted' });
  } catch (err) {
    return next(err);
  }
});

export default router;
