/** Split deploy: set VITE_API_URL to https://your-api.vercel.app/api (include /api) */
function normalizeApiBase(base) {
  if (!base) return '/api';
  const trimmed = base.replace(/\/$/, '');
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

const API_BASE = normalizeApiBase(import.meta.env.VITE_API_URL);

export async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };
  const token = localStorage.getItem('arc_token');
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.message || 'Request failed');
    error.status = res.status;
    // Per-field validation messages from the API, e.g. { price: 'price must be greater than 0' }
    error.errors = data.errors && typeof data.errors === 'object' ? data.errors : null;
    error.data = data; // full error body, e.g. { code: 'STOCK_CONFLICT', currentStock } on a product edit
    throw error;
  }
  return data;
}

export async function apiDownload(path) {
  const headers = {};
  const token = localStorage.getItem('arc_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const error = new Error(data.message || 'Download failed');
    error.status = res.status;
    throw error;
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const name = disposition.match(/filename="?([^";]+)"?/i)?.[1] || 'report.csv';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return { filename: name };
}
