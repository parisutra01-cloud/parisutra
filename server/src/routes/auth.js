import { asyncRouter } from '../utils/asyncRouter.js';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { authRequired } from '../middleware/auth.js';
import { isDatabaseError } from '../middleware/errorHandler.js';
import { isFirebaseAdminConfigured, verifyFirebaseIdToken } from '../config/firebase.js';
import { clientIp, normalizeEmail, recordLoginSuccess, reserveLoginAttempt } from '../services/loginThrottle.js';

const router = asyncRouter();

function signToken(user) {
  return jwt.sign({ sub: user._id.toString(), role: user.role }, process.env.JWT_SECRET, {
    expiresIn: '7d',
  });
}

function publicUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
  };
}

router.post('/register', async (req, res, next) => {
  try {
    const { name, email, phone, password, marketingOptIn } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Name, email, and password are required' });
    }
    if ([name, email, password].some((v) => typeof v !== 'string')) {
      return res.status(400).json({ message: 'Name, email, and password must be text' });
    }
    if (password.length < 8) {
      return res.status(400).json({ message: 'Password must be at least 8 characters' });
    }
    const exists = await User.findOne({ email: email.toLowerCase() });
    if (exists) {
      return res.status(409).json({ message: 'Email already registered' });
    }
    const user = await User.create({
      name,
      email,
      phone,
      password,
      marketingOptIn: Boolean(marketingOptIn),
    });
    const token = signToken(user);
    res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    // Unexpected DB / duplicate races → central handler (409/400/503). Intentional 4xx above stay as-is.
    return next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ message: 'Email and password must be text' });
    }
    // Same normalisation as the User model (trim + lowercase), for the lookup and the throttle key.
    const normalizedEmail = normalizeEmail(email);
    const ip = clientIp(req);

    // QA-14: reserve this attempt BEFORE looking up the account or checking the password, so a correct
    // password can't bypass an active block and the answer is the same whether or not the account exists.
    let gate;
    try {
      gate = await reserveLoginAttempt({ email: normalizedEmail, ip });
    } catch (err) {
      console.error('[login-throttle] storage unavailable; refusing login:', err?.message);
      return res.status(503).json({ message: 'Sign-in is temporarily unavailable. Please try again shortly.' });
    }
    if (!gate.allowed) {
      res.set('Retry-After', String(gate.retryAfterSeconds));
      return res.status(429).json({ message: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
    }

    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    if (!user.password) {
      return res.status(401).json({
        message: 'This account uses Google sign-in. Please continue with Google.',
      });
    }
    if (!(await user.comparePassword(password))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    await recordLoginSuccess({ email: normalizedEmail, ip });
    const token = signToken(user);
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

router.post('/google', async (req, res, next) => {
  try {
    if (!isFirebaseAdminConfigured()) {
      return res.status(503).json({ message: 'Google sign-in is not configured on the server' });
    }
    const { idToken } = req.body;
    if (!idToken) {
      return res.status(400).json({ message: 'Missing Google ID token' });
    }

    const decoded = await verifyFirebaseIdToken(idToken);
    const email = decoded.email?.toLowerCase();
    if (!email || decoded.email_verified !== true) {
      return res.status(400).json({ message: 'Google account email must be verified' });
    }

    const displayName = decoded.name || email.split('@')[0];
    let user = await User.findOne({ $or: [{ firebaseUid: decoded.uid }, { email }] });

    if (!user) {
      user = await User.create({
        name: displayName,
        email,
        firebaseUid: decoded.uid,
        authProvider: 'google',
      });
    } else {
      if (!user.firebaseUid) user.firebaseUid = decoded.uid;
      if (!user.name && displayName) user.name = displayName;
      if (!user.password) user.authProvider = 'google';
      await user.save();
    }

    const token = signToken(user);
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    // QA-18: never expose provider/internal err.message or err.code. Log server-side only.
    console.error('Google auth error:', err);
    if (isDatabaseError(err)) return next(err);
    return res.status(401).json({ message: 'Google sign-in failed' });
  }
});

router.get('/me', authRequired, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ message: 'User not found' });
  res.json({ user: publicUser(user) });
});

export default router;
