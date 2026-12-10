import sitemapRoutes from './routes/sitemap.js';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import { connectDB } from './config/db.js';
import { applySecurity } from './config/security.js';
import { buildAllowedOrigins, isAllowedCorsOrigin } from './utils/corsPolicy.js';
import authRoutes from './routes/auth.js';
import categoryRoutes from './routes/categories.js';
import productRoutes from './routes/products.js';
import orderRoutes from './routes/orders.js';
import returnRoutes from './routes/returns.js';
import userRoutes from './routes/users.js';
import contactRoutes from './routes/contact.js';
import cmsRoutes from './routes/cms.js';
import paymentRoutes from './routes/payments.js';
import couponRoutes from './routes/coupons.js';
import wholesaleRoutes from './routes/wholesale.js';
import uploadRoutes from './routes/uploads.js';
import reviewRoutes from './routes/reviews.js';
import customerGroupRoutes from './routes/customerGroups.js';
import reportRoutes from './routes/reports.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

const app = express();

// QA-22: hide Express, add baseline security headers (CSP disabled for the SPA).
applySecurity(app);

const allowedOrigins = buildAllowedOrigins({
  clientUrl: process.env.CLIENT_URL,
  vercelUrl: process.env.VERCEL_URL,
  corsOrigins: process.env.CORS_ORIGINS,
});

const corsOptions = {
  origin(origin, callback) {
    // Explicit CLIENT_URL / VERCEL_URL / CORS_ORIGINS / localhost / *.parisutra.com only.
    // Arbitrary https://*.vercel.app hosts are not trusted (QA-22).
    callback(null, isAllowedCorsOrigin(origin, allowedOrigins));
  },
  credentials: true,
  optionsSuccessStatus: 200,
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '2mb' }));
app.use(morgan(process.env.VERCEL ? 'tiny' : 'dev'));

app.get(['/api/health', '/health'], async (req, res) => {
  const payload = { ok: true, service: 'parisutra-api' };
  if (!process.env.MONGODB_URI) {
    return res.status(503).json({ ...payload, ok: false, db: 'MONGODB_URI not set' });
  }
  try {
    await connectDB();
    res.json({ ...payload, db: 'connected' });
  } catch (err) {
    console.error('Health DB check failed:', err.message);
    const authFailed = err.code === 8000 || /bad auth|authentication failed/i.test(err.message || '');
    res.status(503).json({
      ...payload,
      ok: false,
      db: authFailed ? 'auth_failed' : 'connection failed',
    });
  }
});

app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    next(err);
  }
});

app.use('/api', sitemapRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/users', userRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/cms', cmsRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/wholesale', wholesaleRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/customer-groups', customerGroupRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/products/:productId/reviews', reviewRoutes);

app.use('/api', notFoundHandler);
app.use(errorHandler);

export default app;
