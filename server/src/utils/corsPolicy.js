/**
 * CORS origin policy (QA-22). Pure helpers — no Express, env side effects, or providers.
 *
 * Trusted origins:
 *   - localhost / 127.0.0.1 (dev)
 *   - CLIENT_URL (+ www/apex twin when HTTPS)
 *   - https://${VERCEL_URL} when set (this deployment only)
 *   - entries in CORS_ORIGINS
 *   - https://*.parisutra.com (brand)
 * Not trusted: arbitrary https://*.vercel.app previews from other projects.
 */

const LOCAL_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];
const PARISUTURA_ORIGIN = /^https:\/\/(?:[a-zA-Z0-9-]+\.)*parisutra\.com$/;

function stripTrailingSlash(url) {
  return url.replace(/\/$/, '');
}

/**
 * @param {{ clientUrl?: string|null, vercelUrl?: string|null, corsOrigins?: string|null }} env
 * @returns {Set<string>}
 */
export function buildAllowedOrigins(env = {}) {
  const clientUrl = env.clientUrl ? stripTrailingSlash(env.clientUrl) : 'http://localhost:5173';
  const vercelHost = env.vercelUrl ? String(env.vercelUrl).replace(/^https?:\/\//, '').replace(/\/$/, '') : null;
  const vercelOrigin = vercelHost ? `https://${vercelHost}` : null;
  const extras = String(env.corsOrigins || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .map(stripTrailingSlash);

  const allowed = new Set([clientUrl, ...LOCAL_ORIGINS, vercelOrigin, ...extras].filter(Boolean));

  if (clientUrl.startsWith('https://www.')) {
    allowed.add(clientUrl.replace('https://www.', 'https://'));
  } else if (clientUrl.startsWith('https://')) {
    allowed.add(clientUrl.replace('https://', 'https://www.'));
  }

  return allowed;
}

/**
 * @param {string|undefined|null} origin
 * @param {Set<string>} allowedOrigins
 * @returns {boolean}
 */
export function isAllowedCorsOrigin(origin, allowedOrigins) {
  if (!origin) return true;
  if (allowedOrigins.has(origin)) return true;
  if (PARISUTURA_ORIGIN.test(origin)) return true;
  return false;
}
