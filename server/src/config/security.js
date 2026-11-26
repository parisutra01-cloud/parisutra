/**
 * Baseline HTTP security for the API (QA-22). No payment or route imports.
 * Helmet CSP is disabled so we do not inject a browser CSP that could break the SPA;
 * X-Content-Type-Options: nosniff and other Helmet defaults remain.
 */
import helmet from 'helmet';

export function applySecurity(app) {
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: false,
    // API responses are JSON; Cross-Origin-Embedder/Resource policies are unnecessary here.
    crossOriginEmbedderPolicy: false,
  }));
}
