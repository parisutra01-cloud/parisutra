const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache = { certs: null, expiresAt: 0 };

export function isFirebaseAdminConfigured() {
  return Boolean(
    process.env.FIREBASE_PROJECT_ID &&
      process.env.FIREBASE_CLIENT_EMAIL &&
      process.env.FIREBASE_PRIVATE_KEY
  );
}

function authError(message, status = 401) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function googleCerts() {
  if (certCache.certs && Date.now() < certCache.expiresAt) return certCache.certs;
  const response = await fetch(GOOGLE_CERTS_URL);
  if (!response.ok) {
    throw authError('Google sign-in certificates could not be loaded', 503);
  }
  const certs = await response.json();
  const maxAge = Number((response.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  certCache = { certs, expiresAt: Date.now() + maxAge * 1000 };
  return certs;
}

export async function verifyFirebaseIdToken(idToken) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) {
    throw authError('Google sign-in is not configured on the server', 503);
  }

  const { decodeProtectedHeader, importX509, jwtVerify } = await import('jose');
  let header;
  try {
    header = decodeProtectedHeader(idToken);
  } catch {
    throw authError('Invalid Google token');
  }
  if (!header?.kid) throw authError('Invalid Google token');

  const certs = await googleCerts();
  const certificate = certs[header.kid];
  if (!certificate) throw authError('Google token signing key was not found');

  try {
    const key = await importX509(certificate, 'RS256');
    const { payload } = await jwtVerify(idToken, key, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    });
    return { ...payload, uid: payload.sub || payload.user_id };
  } catch (err) {
    console.error('Google token verification failed:', err.message);
    throw authError('Google sign-in could not be verified');
  }
}
