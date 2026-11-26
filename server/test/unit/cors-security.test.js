// Pure unit tests for QA-22 CORS policy and security middleware wiring. No app.js / payments / network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { buildAllowedOrigins, isAllowedCorsOrigin } from '../../src/utils/corsPolicy.js';
import { applySecurity } from '../../src/config/security.js';

describe('QA-22 CORS origin policy', () => {
  test('CORS-01 localhost and parisutra.com origins remain allowed', () => {
    const allowed = buildAllowedOrigins({});
    assert.equal(isAllowedCorsOrigin('http://localhost:5173', allowed), true);
    assert.equal(isAllowedCorsOrigin('http://127.0.0.1:5173', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://parisutra.com', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://www.parisutra.com', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://shop.parisutra.com', allowed), true);
    assert.equal(isAllowedCorsOrigin(undefined, allowed), true);
  });

  test('CORS-02 arbitrary Vercel preview origins are rejected', () => {
    const allowed = buildAllowedOrigins({ clientUrl: 'https://parisutra.com' });
    assert.equal(isAllowedCorsOrigin('https://random-app.vercel.app', allowed), false);
    assert.equal(isAllowedCorsOrigin('https://evil-team-preview.vercel.app', allowed), false);
    assert.equal(isAllowedCorsOrigin('https://parisutra-git-main-other.vercel.app', allowed), false);
  });

  test('CORS-03 explicitly configured Vercel / CLIENT_URL / CORS_ORIGINS are accepted', () => {
    const allowed = buildAllowedOrigins({
      clientUrl: 'https://parisutra-client.vercel.app',
      vercelUrl: 'parisutra-api.vercel.app',
      corsOrigins: 'https://preview-one.vercel.app, https://preview-two.vercel.app/',
    });
    assert.equal(isAllowedCorsOrigin('https://parisutra-client.vercel.app', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://www.parisutra-client.vercel.app', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://parisutra-api.vercel.app', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://preview-one.vercel.app', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://preview-two.vercel.app', allowed), true);
    assert.equal(isAllowedCorsOrigin('https://not-listed.vercel.app', allowed), false);
  });
});

describe('QA-22 security headers wiring', () => {
  test('SEC-01 applySecurity disables X-Powered-By and sets nosniff', async () => {
    const app = express();
    applySecurity(app);
    app.get('/probe', (_req, res) => res.json({ ok: true }));

    const server = app.listen(0);
    const { port } = server.address();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/probe`);
      assert.equal(res.headers.get('x-powered-by'), null);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      // CSP must not be forced onto API JSON (would risk breaking the SPA if ever proxied).
      assert.equal(res.headers.get('content-security-policy'), null);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
