import mongoose from 'mongoose';
import { asyncRouter } from '../utils/asyncRouter.js';
import { BannerUpdateError, MESSAGES as BANNER_MESSAGES, parseBannerUpdate, versionFilter } from '../utils/bannerUpdate.js';
import {
  parseAnnouncementInput,
  parseBannerInput,
  parseBlogInput,
  parseFaqInput,
  parseHomepageSectionInput,
  isAllowedHomepageSectionKey,
  isAllowedCmsImageUrl,
  validationBody,
} from '../utils/cmsInput.js';
import { Banner } from '../models/Banner.js';
import { Announcement } from '../models/Announcement.js';
import { Faq } from '../models/Faq.js';
import { HomepageSection } from '../models/HomepageSection.js';
import { BlogPost } from '../models/BlogPost.js';
import { StoreSettings } from '../models/StoreSettings.js';
import { DesignImage } from '../models/DesignImage.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { publishedContentFilter, activeAnnouncementFilter } from '../utils/cmsPublish.js';

const router = asyncRouter();

// ——— Public ———
router.get('/public/homepage', async (_req, res) => {
  const now = new Date();
  const heroFilter = {
    placement: 'homepage-hero',
    status: 'published',
    $or: [{ publishAt: null }, { publishAt: { $exists: false } }, { publishAt: { $lte: now } }],
  };
  const [heroBanners, promoBanners, announcements, sections] = await Promise.all([
    Banner.find(heroFilter).sort({ sortOrder: 1 }),
    Banner.find({ placement: 'homepage-promo', ...publishedContentFilter() }).sort({ sortOrder: 1 }),
    Announcement.find(activeAnnouncementFilter()).sort({ sortOrder: 1 }),
    HomepageSection.find({ enabled: true }),
  ]);
  const sectionMap = {};
  sections.forEach((s) => {
    sectionMap[s.key] = s;
  });
  res.json({
    heroBanners,
    promoBanner: promoBanners[0] || null,
    announcements,
    sections: sectionMap,
  });
});

router.get('/public/announcements', async (_req, res) => {
  const items = await Announcement.find(activeAnnouncementFilter()).sort({ sortOrder: 1 });
  res.json({ announcements: items });
});

router.get('/public/faqs', async (_req, res) => {
  const faqs = await Faq.find({ status: 'published' }).sort({ sortOrder: 1 });
  res.json({ faqs });
});

router.get('/public/blogs', async (_req, res) => {
  const posts = await BlogPost.find({ status: 'published' }).sort({ publishedAt: -1 }).limit(20);
  res.json({ posts });
});

router.get('/public/blogs/:slug', async (req, res) => {
  const post = await BlogPost.findOne({ slug: req.params.slug, status: 'published' });
  if (!post) return res.status(404).json({ message: 'Article not found' });
  res.json({ post });
});

router.get('/public/settings', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const settings = await StoreSettings.findById('storefront');
  res.json({ settings: settings || new StoreSettings().toObject() });
});

router.get('/public/design-images', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const items = await DesignImage.find().select('sourcePath imageUrl -_id').lean();
  res.json({ items });
});

// ——— Admin helpers ———
const admin = [authRequired, adminRequired];

function validDesignImageSource(value) {
  return typeof value === 'string'
    && value.length <= 500
    && value.startsWith('/images/')
    && !value.startsWith('//')
    && !value.includes('..')
    && !/[\\\s"'<>]/.test(value);
}

router.get('/design-images', ...admin, async (_req, res) => {
  const items = await DesignImage.find().sort({ sourcePath: 1 }).lean();
  res.json({ items });
});

router.put('/design-images', ...admin, async (req, res) => {
  const sourcePath = req.body?.sourcePath;
  const imageUrl = req.body?.imageUrl;
  if (!validDesignImageSource(sourcePath)) return res.status(400).json({ message: 'Choose a valid storefront image.' });
  if (!isAllowedCmsImageUrl(imageUrl)) return res.status(400).json({ message: 'Use a valid site image path or HTTPS image URL.' });
  const item = await DesignImage.findOneAndUpdate(
    { sourcePath },
    { $set: { imageUrl: imageUrl.trim() } },
    { new: true, upsert: true, runValidators: true }
  );
  res.json({ item });
});

router.delete('/design-images/:id', ...admin, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid image id.' });
  const item = await DesignImage.findByIdAndDelete(req.params.id);
  if (!item) return res.status(404).json({ message: 'Design image override not found.' });
  res.json({ ok: true });
});

const STORE_SETTING_FIELDS = [
  'supportEmail', 'supportPhone', 'businessAddress', 'instagramUrl', 'facebookUrl', 'youtubeUrl',
];

function parseStoreSettings(body = {}) {
  const data = {};
  const errors = {};
  for (const field of ['shippingFee', 'freeShippingThreshold']) {
    if (body[field] === undefined) continue;
    if (!Number.isSafeInteger(body[field]) || body[field] < 0 || body[field] > 100000000) {
      errors[field] = 'must be a whole rupee amount between 0 and 100000000';
    } else data[field] = body[field];
  }
  for (const field of STORE_SETTING_FIELDS) {
    if (typeof body[field] !== 'string') {
      errors[field] = 'must be text';
      continue;
    }
    const value = body[field].trim();
    const max = field === 'businessAddress' ? 500 : field.endsWith('Url') ? 500 : field === 'supportEmail' ? 254 : 32;
    if (value.length > max) errors[field] = `must be ${max} characters or fewer`;
    else if (field === 'supportEmail' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) errors[field] = 'must be a valid email address';
    else if (field.endsWith('Url') && value) {
      try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol)) errors[field] = 'must use http or https';
        else data[field] = value;
      } catch {
        errors[field] = 'must be a valid URL';
      }
    } else data[field] = value;
  }
  return { data, errors };
}

router.get('/settings', ...admin, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const settings = await StoreSettings.findById('storefront');
  res.json({ settings: settings || new StoreSettings().toObject() });
});

router.put('/settings', ...admin, async (req, res) => {
  const { data, errors } = parseStoreSettings(req.body);
  if (Object.keys(errors).length) return invalid(res, errors);
  const settings = await StoreSettings.findByIdAndUpdate(
    'storefront',
    { $set: data, $setOnInsert: { _id: 'storefront' } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json({ settings });
});

async function crudList(Model, sort, res) {
  const items = await Model.find().sort(sort);
  res.json({ items });
}

function invalid(res, errors) {
  return res.status(400).json(validationBody(errors));
}

function mongooseValidation(res, err) {
  if (err?.name !== 'ValidationError') return null;
  const errors = {};
  for (const [key, detail] of Object.entries(err.errors || {})) errors[key] = detail.message;
  return invalid(res, Object.keys(errors).length ? errors : { _: err.message });
}

// Banners
router.get('/banners', ...admin, (req, res) => crudList(Banner, { sortOrder: 1 }, res));
router.post('/banners', ...admin, async (req, res, next) => {
  const { data, errors } = parseBannerInput(req.body, { partial: false });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await Banner.create(data);
    res.status(201).json({ item });
  } catch (err) {
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
// Optimistic concurrency (QA-01): saved only if the banner is still at the version the client opened.
// The version check and the increment are one atomic update. Field values are allow-listed (QA-10).
router.put('/banners/:id', ...admin, async (req, res, next) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid id' });
  let parsed;
  try {
    parsed = parseBannerUpdate(id, req.body);
  } catch (err) {
    if (err instanceof BannerUpdateError) return res.status(err.status).json({ message: err.message, code: err.code });
    throw err;
  }
  const { data, errors } = parseBannerInput(parsed.update, { partial: true });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await Banner.findOneAndUpdate(
      versionFilter(id, parsed.expectedVersion),
      { $set: data, $inc: { __v: 1 } },
      { new: true, runValidators: true }
    );
    if (item) return res.json({ item });
    const current = await Banner.findById(id).select('__v').lean();
    if (!current) return res.status(404).json({ message: 'Not found' });
    return res.status(409).json({ message: BANNER_MESSAGES.conflict, code: 'BANNER_CONFLICT', currentVersion: current.__v ?? 0 });
  } catch (err) {
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
router.delete('/banners/:id', ...admin, async (req, res) => {
  const deleted = await Banner.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: 'Not found' });
  res.json({ ok: true });
});

// Announcements
router.get('/announcements', ...admin, (req, res) => crudList(Announcement, { sortOrder: 1 }, res));
router.post('/announcements', ...admin, async (req, res, next) => {
  const { data, errors } = parseAnnouncementInput(req.body, { partial: false });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await Announcement.create(data);
    res.status(201).json({ item });
  } catch (err) {
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
router.put('/announcements/:id', ...admin, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
  const { data, errors } = parseAnnouncementInput(req.body, { partial: true });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await Announcement.findByIdAndUpdate(req.params.id, { $set: data }, { new: true, runValidators: true });
    if (!item) return res.status(404).json({ message: 'Not found' });
    res.json({ item });
  } catch (err) {
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
router.delete('/announcements/:id', ...admin, async (req, res) => {
  const deleted = await Announcement.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: 'Not found' });
  res.json({ ok: true });
});

// FAQs
router.get('/faqs', ...admin, (req, res) => crudList(Faq, { sortOrder: 1 }, res));
router.post('/faqs', ...admin, async (req, res, next) => {
  const { data, errors } = parseFaqInput(req.body, { partial: false });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await Faq.create(data);
    res.status(201).json({ item });
  } catch (err) {
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
router.put('/faqs/:id', ...admin, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
  const { data, errors } = parseFaqInput(req.body, { partial: true });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await Faq.findByIdAndUpdate(req.params.id, { $set: data }, { new: true, runValidators: true });
    if (!item) return res.status(404).json({ message: 'Not found' });
    res.json({ item });
  } catch (err) {
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
router.delete('/faqs/:id', ...admin, async (req, res) => {
  const deleted = await Faq.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: 'Not found' });
  res.json({ ok: true });
});

// Homepage sections
router.get('/homepage-sections', ...admin, async (_req, res) => {
  const items = await HomepageSection.find().sort({ key: 1 });
  res.json({ items });
});
router.put('/homepage-sections/:key', ...admin, async (req, res, next) => {
  const { key } = req.params;
  if (!isAllowedHomepageSectionKey(key)) {
    return res.status(400).json({ message: 'Invalid homepage section key', errors: { key: 'key must be one of: hero-fallback, promo-banner, story-teaser' } });
  }
  const { data, errors } = parseHomepageSectionInput(req.body, { partial: true });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await HomepageSection.findOneAndUpdate(
      { key },
      { $set: data, $setOnInsert: { key } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.json({ item });
  } catch (err) {
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});

// Blogs
router.get('/blogs', ...admin, (req, res) => crudList(BlogPost, { createdAt: -1 }, res));
router.post('/blogs', ...admin, async (req, res, next) => {
  const { data, errors } = parseBlogInput(req.body, { partial: false });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await BlogPost.create(data);
    res.status(201).json({ item });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ message: 'Slug already exists', errors: { slug: 'Slug already exists' } });
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
router.put('/blogs/:id', ...admin, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
  const { data, errors } = parseBlogInput(req.body, { partial: true });
  if (Object.keys(errors).length) return invalid(res, errors);
  try {
    const item = await BlogPost.findByIdAndUpdate(req.params.id, { $set: data }, { new: true, runValidators: true });
    if (!item) return res.status(404).json({ message: 'Not found' });
    res.json({ item });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ message: 'Slug already exists', errors: { slug: 'Slug already exists' } });
    if (mongooseValidation(res, err)) return;
    next(err);
  }
});
router.delete('/blogs/:id', ...admin, async (req, res) => {
  const deleted = await BlogPost.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: 'Not found' });
  res.json({ ok: true });
});

// Content stats for admin dashboard
router.get('/stats', ...admin, async (_req, res) => {
  const [banners, announcements, faqs, blogs, publishedBanners] = await Promise.all([
    Banner.countDocuments(),
    Announcement.countDocuments(),
    Faq.countDocuments(),
    BlogPost.countDocuments(),
    Banner.countDocuments({ status: 'published' }),
  ]);
  res.json({
    total: banners + announcements + faqs + blogs,
    published: publishedBanners + (await Announcement.countDocuments({ status: 'published' })),
    banners,
    faqs,
    blogs,
  });
});

export default router;
