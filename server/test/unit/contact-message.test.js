// QA-15 contact messages. No database, app server, or payment imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import contactRoutes from '../../src/routes/contact.js';
import {
  CONTACT_LIMIT_DEFAULT, CONTACT_LIMIT_MAX, contactListBody, parseContactListQuery, parseContactSubmission, parseContactUpdate,
} from '../../src/utils/contactInput.js';

const NOW = new Date('2026-11-22T12:00:00.000Z');

function invoke(method, path, { headers = {}, body = {}, params = {}, query = {} } = {}) {
  const layer = contactRoutes.stack.find((entry) => entry.route?.path === path && entry.route.methods[method]);
  assert.ok(layer, `${method} ${path} is registered`);
  return new Promise((resolve) => {
    const req = { method, headers, body, params, query };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ statusCode: this.statusCode, body: payload }); return this; },
    };
    let index = 0;
    const next = (err) => {
      if (err) {
        resolve({ statusCode: 500, body: { message: err.message } });
        return;
      }
      const handle = layer.route.stack[index++]?.handle;
      if (!handle) {
        resolve(res);
        return;
      }
      handle(req, res, next);
    };
    next();
  });
}

test('public submission keeps the required-field message and rejects a bad email', () => {
  assert.equal(parseContactSubmission({ name: 'A' }).error, 'Name, email, subject, and message are required');
  assert.equal(parseContactSubmission({ name: ' ', email: 'a@b.co', subject: 'S', message: 'M' }).error, 'Name, email, subject, and message are required');
  assert.equal(parseContactSubmission({ name: 'A', email: 'not-an-email', subject: 'S', message: 'M' }).error, 'Enter a valid email address');
  assert.match(parseContactSubmission({ name: 'A'.repeat(121), email: 'a@b.co', subject: 'S', message: 'M' }).error, /at most 120/);
  const ok = parseContactSubmission({ name: ' Ana ', email: 'Ana@Example.com', phone: ' 98765 ', subject: ' Hello ', message: ' Hi ', status: 'replied' });
  assert.equal(ok.error, 'Unexpected field(s): status');
  const saved = parseContactSubmission({ name: ' Ana ', email: 'Ana@Example.com', phone: ' 98765 ', subject: ' Hello ', message: ' Hi ' });
  assert.deepEqual(saved.data, { name: 'Ana', email: 'ana@example.com', phone: '98765', subject: 'Hello', message: 'Hi' });
});

test('admin list pagination defaults, caps, and archive filter', () => {
  const defaults = parseContactListQuery({});
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, CONTACT_LIMIT_DEFAULT);
  assert.equal(defaults.skip, 0);
  assert.deepEqual(defaults.filter, { archived: { $ne: true } });

  const page = parseContactListQuery({ page: '3', limit: '20', archived: 'true' });
  assert.equal(page.skip, 40);
  assert.deepEqual(page.filter, { archived: true });

  const capped = parseContactListQuery({ page: '999999999', limit: '500' });
  assert.equal(capped.page, 100000);
  assert.equal(capped.limit, CONTACT_LIMIT_MAX);

  assert.equal(parseContactListQuery({ page: '0' }).error, 'Invalid page');
  assert.equal(parseContactListQuery({ limit: 'nope' }).error, 'Invalid limit');
  assert.equal(parseContactListQuery({ archived: 'maybe' }).error, 'Invalid archive filter');
  assert.deepEqual(parseContactListQuery({ archived: 'false' }).filter, { archived: { $ne: true } });
  assert.deepEqual(parseContactListQuery({ archived: 'all' }).filter, {});

  assert.deepEqual(contactListBody({ messages: [], total: 0, page: 1, limit: 20 }), {
    messages: [],
    total: 0,
    page: 1,
    limit: 20,
    pagination: { page: 1, limit: 20, total: 0, pages: 1 },
  });
});

test('status, archive, and reply updates reject anything outside the allow-list', () => {
  assert.equal(parseContactUpdate({ status: 'closed' }).error, 'Status must be new, read, or replied');
  assert.deepEqual(parseContactUpdate({ status: 'read' }).update, { status: 'read' });
  assert.deepEqual(parseContactUpdate({ archived: true }).update, { archived: true });
  assert.equal(parseContactUpdate({ archived: 'yes' }).error, 'archived must be true or false');
  assert.equal(parseContactUpdate({ reply: '   ' }).error, 'A reply cannot be empty');
  assert.match(parseContactUpdate({ reply: 'x'.repeat(5001) }).error, /at most 5000/);
  assert.equal(parseContactUpdate({ status: 'read', email: 'a@b.co' }).error, 'Unexpected field(s): email');
  assert.equal(parseContactUpdate({}).error, 'No changes');

  const replied = parseContactUpdate({ reply: ' We will call you. ', status: 'new' }, { now: NOW });
  assert.deepEqual(replied.update, {
    status: 'replied',
    reply: 'We will call you.',
    repliedAt: NOW,
  });
});

test('public callers cannot update or delete a contact message', async () => {
  const patch = await invoke('patch', '/:id', { params: { id: '507f1f77bcf86cd799439011' }, body: { status: 'read' } });
  assert.equal(patch.statusCode, 401);
  const del = await invoke('delete', '/:id', { params: { id: '507f1f77bcf86cd799439011' } });
  assert.equal(del.statusCode, 401);
  const post = await invoke('post', '/', { body: { name: 'A' } });
  assert.equal(post.statusCode, 400);
  assert.equal(post.body.message, 'Name, email, subject, and message are required');
});
