// Process-level tests for the destructive seed CLI (audit S-01, Phase A.1).
//
// 1. Refusals: `node server/src/seed.js` is run for real, with MONGODB_URI pointing at a local TCP listener
//    that counts connections. A refused run must exit 2 without opening a single connection.
// 2. Integration: the full seed is run against a separate database on the harness's throwaway mongod
//    (never the developer's database). Nothing outside that database may change.
//
// Every child process runs in an empty temporary directory, so no .env file is read unless a test
// writes one there on purpose.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { createTestContext } from '../helpers/harness.js';
import { OPT_IN_HELP } from '../../src/utils/seedSafety.js';

const SEED_CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/seed.js');
const PASSWORD = 'Cli-Seed-Pass-42';

/** Runs the seed CLI with exactly `env` (plus PATH) in `cwd`. Resolves { code, stdout, stderr }. */
function runSeedCli(env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SEED_CLI], { cwd, env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`seed CLI timed out\n${stdout}\n${stderr}`)); }, 60000);
    child.once('exit', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

describe('SEED-CLI refusals never open a database connection', () => {
  let listener; let port; let connections = 0; let cwd;

  before(async () => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'parisutra-seed-cli-'));
    listener = net.createServer((socket) => { connections += 1; socket.destroy(); });
    await new Promise((r) => listener.listen(0, '127.0.0.1', r));
    port = listener.address().port;
  });
  after(async () => {
    await new Promise((r) => listener.close(r));
    rmSync(cwd, { recursive: true, force: true });
  });

  const localUri = () => `mongodb://127.0.0.1:${port}/parisutra_cli_dev`;
  const cases = [
    ['SEED-CLI-01 no ALLOW_DESTRUCTIVE_SEED', () => ({ MONGODB_URI: localUri(), SEED_ADMIN_PASSWORD: PASSWORD }), /ALLOW_DESTRUCTIVE_SEED is not set/],
    ['SEED-CLI-02 ALLOW_DESTRUCTIVE_SEED=false', () => ({ ALLOW_DESTRUCTIVE_SEED: 'false', MONGODB_URI: localUri(), SEED_ADMIN_PASSWORD: PASSWORD }), /must be exactly "true"/],
    ['SEED-CLI-03 no SEED_ADMIN_PASSWORD', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: localUri() }), /SEED_ADMIN_PASSWORD is not set/],
    ['SEED-CLI-04 empty SEED_ADMIN_PASSWORD', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: localUri(), SEED_ADMIN_PASSWORD: '' }), /SEED_ADMIN_PASSWORD is not set/],
    ['SEED-CLI-05 non-dev database name on the local listener', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: `mongodb://127.0.0.1:${port}/parisutra`, SEED_ADMIN_PASSWORD: PASSWORD }), /must contain "dev"/],
    ['SEED-CLI-06 proxyHost option on the local listener', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: `${localUri()}?proxyHost=127.0.0.1&proxyPort=${port}`, SEED_ADMIN_PASSWORD: PASSWORD }), /"proxyhost" is not allowed/],
    ['SEED-CLI-07 mongodb+srv (Atlas)', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb+srv://user:secretpw@cluster0.example.mongodb.net/parisutra_dev', SEED_ADMIN_PASSWORD: PASSWORD }), /mongodb\+srv/],
    ['SEED-CLI-08 remote host', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb://db.example.com:27017/parisutra_dev', SEED_ADMIN_PASSWORD: PASSWORD }), /not this machine/],
    ['SEED-CLI-09 malformed URI', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb://', SEED_ADMIN_PASSWORD: PASSWORD }), /cannot be verified|no database name/],
    ['SEED-CLI-10 MONGODB_URI not set', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', SEED_ADMIN_PASSWORD: PASSWORD }), /MONGODB_URI is not set/],
  ];

  for (const [name, envFor, re] of cases) {
    test(`${name}: exit 2, explanation shown, 0 connections, no secrets printed`, async () => {
      const before = connections;
      const env = envFor();
      const res = await runSeedCli(env, cwd);
      const output = res.stdout + res.stderr;
      assert.equal(res.code, 2, `expected exit 2, got ${res.code}\n${output}`);
      assert.match(res.stderr, re);
      assert.match(res.stderr, /ALLOW_DESTRUCTIVE_SEED=true/, 'explains how to opt in');
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(connections - before, 0, 'no TCP connection may be opened by a refused run');
      if (env.SEED_ADMIN_PASSWORD) assert.ok(!output.includes(env.SEED_ADMIN_PASSWORD), 'password must not be printed');
      // The fixed opt-in help contains a placeholder URI; check everything else for the caller's URI.
      if (env.MONGODB_URI) assert.ok(!output.split(OPT_IN_HELP).join('').includes(env.MONGODB_URI), 'connection string must not be printed');
      assert.doesNotMatch(output, /secretpw/);
    });
  }

  test('SEED-CLI-11 ALLOW_DESTRUCTIVE_SEED=true inside a .env file does not authorise a run', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'parisutra-seed-dotenv-'));
    try {
      writeFileSync(path.join(dir, '.env'), [
        'ALLOW_DESTRUCTIVE_SEED=true',
        `MONGODB_URI=${localUri()}`,
        `SEED_ADMIN_PASSWORD=${PASSWORD}`,
      ].join('\n'));
      const before = connections;
      const res = await runSeedCli({}, dir);
      assert.equal(res.code, 2, res.stdout + res.stderr);
      assert.match(res.stderr, /ALLOW_DESTRUCTIVE_SEED is not set/);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(connections - before, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('SEED-CLI-12 a .env file still supplies the other settings when the opt-in comes from the shell', async () => {
    // Proves .env loading is unchanged for everything except the opt-in: the URI and password come from
    // .env, the opt-in from the command line, and the run is refused only because the target is remote.
    const dir = mkdtempSync(path.join(os.tmpdir(), 'parisutra-seed-dotenv-'));
    try {
      writeFileSync(path.join(dir, '.env'), `MONGODB_URI=mongodb://db.example.com/parisutra_dev\nSEED_ADMIN_PASSWORD=${PASSWORD}\n`);
      const res = await runSeedCli({ ALLOW_DESTRUCTIVE_SEED: 'true' }, dir);
      assert.equal(res.code, 2, res.stdout + res.stderr);
      assert.match(res.stderr, /not this machine/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const ctx = await createTestContext(import.meta.url);

describe('SEED-INT the seed still works on an isolated local database', { skip: ctx.skipReason }, () => {
  let cwd; let seedDb; let seedUri; let res;
  const harnessMarker = 'HARNESS-DB-MUST-SURVIVE';

  before(async () => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'parisutra-seed-int-'));
    const { port } = ctx.mongoose.connection;
    const dbName = `parisutra_seed_test_${process.pid}`;
    seedUri = `mongodb://127.0.0.1:${port}/${dbName}`;
    seedDb = ctx.mongoose.connection.useDb(dbName, { useCache: false });

    // Existing data in the seed database: the seed must delete these, but keep the customer.
    await seedDb.collection('orders').insertOne({ orderNumber: 'OLD-ORDER', total: 1 });
    await seedDb.collection('products').insertOne({ title: 'OLD-PRODUCT', slug: 'old-product' });
    await seedDb.collection('categories').insertOne({ name: 'OLD-CATEGORY', slug: 'old-category' });
    await seedDb.collection('users').insertOne({ name: 'Kept Customer', email: 'kept@seed.test', role: 'customer' });

    // Data in the harness's own database (a different database on the same server) must not be touched.
    const cat = await ctx.models.Category.create({ name: 'Harness Cat', slug: 'harness-cat' });
    await ctx.models.Product.create({ title: harnessMarker, slug: 'harness-marker', category: cat._id, price: 10, stock: 1 });

    res = await runSeedCli({
      ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: seedUri, SEED_ADMIN_PASSWORD: PASSWORD, SEED_ADMIN_EMAIL: 'seed-admin@seed.test',
    }, cwd);
  });
  after(async () => {
    rmSync(cwd, { recursive: true, force: true });
    await seedDb?.dropDatabase().catch(() => {});
    await ctx.close();
  });

  test('SEED-INT-01 exits 0 and reports what it seeded, without printing the password or URI', () => {
    const output = res.stdout + res.stderr;
    assert.equal(res.code, 0, output);
    assert.match(res.stdout, /Seeding local database "parisutra_seed_test_\d+" on 127\.0\.0\.1/);
    assert.match(res.stdout, /Created admin: seed-admin@seed\.test/);
    assert.match(res.stdout, /Done\./);
    assert.ok(!output.includes(PASSWORD), 'password printed');
    assert.ok(!output.includes(seedUri), 'connection string printed');
  });

  test('SEED-INT-02 existing orders, products and categories were deleted; other users kept', async () => {
    assert.equal(await seedDb.collection('orders').countDocuments(), 0);
    assert.equal(await seedDb.collection('products').countDocuments({ title: 'OLD-PRODUCT' }), 0);
    assert.equal(await seedDb.collection('categories').countDocuments({ slug: 'old-category' }), 0);
    assert.equal(await seedDb.collection('users').countDocuments({ email: 'kept@seed.test', role: 'customer' }), 1);
  });

  test('SEED-INT-03 sample categories, products and CMS content were inserted', async () => {
    const slugs = (await seedDb.collection('categories').find().toArray()).map((c) => c.slug).sort();
    assert.deepEqual(slugs, ['embellishments', 'gota-patti', 'laces', 'latkans', 'pom-pom-trims', 'trims-borders']);
    const products = await seedDb.collection('products').find().toArray();
    assert.ok(products.length > 0, 'products inserted');
    const catIds = new Set((await seedDb.collection('categories').find().toArray()).map((c) => String(c._id)));
    assert.ok(products.every((p) => catIds.has(String(p.category)) && p.isActive === true), 'every product is active in a seeded category');
    assert.ok(await seedDb.collection('banners').countDocuments() > 0, 'CMS banners seeded');
  });

  test('SEED-INT-04 the admin has the supplied password, stored as a bcrypt hash', async () => {
    const admin = await seedDb.collection('users').findOne({ email: 'seed-admin@seed.test' });
    assert.equal(admin.role, 'admin');
    assert.match(admin.password, /^\$2[aby]\$12\$/, 'bcrypt hash with cost 12 (User model pre-save hook)');
    assert.notEqual(admin.password, PASSWORD);
    assert.equal(await bcrypt.compare(PASSWORD, admin.password), true);
    assert.equal(await bcrypt.compare('Admin@12345', admin.password), false);
  });

  test('SEED-INT-05 the harness database on the same server was not touched', async () => {
    assert.equal(await ctx.models.Product.countDocuments({ title: harnessMarker }), 1);
  });
});
