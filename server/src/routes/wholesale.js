import { asyncRouter } from '../utils/asyncRouter.js';
import { WholesaleEnquiry } from '../models/WholesaleEnquiry.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { parseEnquiryStatus, pickCustomerEnquiry } from '../utils/wholesaleEnquiryInput.js';

const router = asyncRouter();

router.post('/enquiries', async (req, res) => {
  const data = req.body || {};
  if (!data.companyName || !data.contactName || !data.email || !data.phone) {
    return res.status(400).json({ message: 'Company, contact name, email, and phone are required' });
  }
  // Validation and cast errors propagate to the central handler (400). Status and user are never copied.
  const enquiry = await WholesaleEnquiry.create(pickCustomerEnquiry(data));
  res.status(201).json({ message: 'Enquiry submitted. Our team will contact you shortly.', enquiry });
});

router.get('/enquiries', authRequired, adminRequired, async (_req, res) => {
  const enquiries = await WholesaleEnquiry.find().sort({ createdAt: -1 }).limit(200);
  res.json({ enquiries });
});

router.patch('/enquiries/:id/status', authRequired, adminRequired, async (req, res) => {
  const status = parseEnquiryStatus(req.body);
  if (!status) {
    return res.status(400).json({ message: 'Status must be new, contacted, quoted, or closed' });
  }
  const enquiry = await WholesaleEnquiry.findByIdAndUpdate(
    req.params.id,
    { status },
    { new: true, runValidators: true },
  );
  if (!enquiry) return res.status(404).json({ message: 'Not found' });
  res.json({ enquiry });
});

export default router;
