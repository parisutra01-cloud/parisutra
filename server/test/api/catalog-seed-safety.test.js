// Process-level tests for the catalog seed CLI (Phase A1.1).
//
// 1. Refusals: `node server/src/seedCatalog.js` and `npm run seed:catalog` are run for real, with
//    MONGODB_URI pointing at a local TCP listener that counts connections. A refused run must exit 2
//    without opening a single connection.
// 2. Integration: the catalog seed runs against a separate database on the harness's throwaway mongod.
//
// Direct CLI runs use an empty temporary working directory, so no .env file is read unless a test
// writes one there. The npm-alias test runs in server/ like a developer would; it always overrides
// MONGODB_URI on the command line with the counting listener, so server/.env's URI can never be used.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestContext } from '../helpers/harness.js';
import { CATALOG_OPT_IN_HELP } from '../../src/utils/seedSafety.js';
import { slugify } from '../../src/utils/slugify.js';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CATALOG_CLI = path.join(SERVER_DIR, 'src/seedCatalog.js');
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(cmd, args, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`timed out\n${stdout}\n${stderr}`)); }, 60000);
    child.once('exit', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
const runCatalogCli = (env, cwd) => run(process.execPath, [CATALOG_CLI], env, cwd);

describe('CAT-CLI refusals never open a database connection', () => {
  let listener; let port; let connections = 0; let cwd;
  before(async () => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'parisutra-catalog-cli-'));
    listener = net.createServer((socket) => { connections += 1; socket.destroy(); });
    await new Promise((r) => listener.listen(0, '127.0.0.1', r));
    port = listener.address().port;
  });
  after(async () => {
    await new Promise((r) => listener.close(r));
    rmSync(cwd, { recursive: true, force: true });
  });

  const localUri = () => `mongodb://127.0.0.1:${port}/parisutra_catalog_dev`;
  const expectRefusal = async (res, before, re, env = {}) => {
    const output = res.stdout + res.stderr;
    assert.equal(res.code, 2, `expected exit 2, got ${res.code}\n${output}`);
    assert.match(res.stderr, /Refusing to run the catalog seed: /);
    assert.match(res.stderr, re);
    assert.ok(res.stderr.includes(CATALOG_OPT_IN_HELP), 'explains the command-line opt-in');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(connections - before, 0, 'no TCP connection may be opened by a refused run');
    if (env.MONGODB_URI) assert.ok(!output.split(CATALOG_OPT_IN_HELP).join('').includes(env.MONGODB_URI), 'connection string printed');
    assert.doesNotMatch(output, /secretpw/);
  };

  const cases = [
    ['CAT-CLI-01 no opt-in', () => ({ MONGODB_URI: localUri() }), /not set on the command line/],
    ['CAT-CLI-02 ALLOW_DESTRUCTIVE_SEED=false', () => ({ ALLOW_DESTRUCTIVE_SEED: 'false', MONGODB_URI: localUri() }), /must be exactly "true"/],
    ['CAT-CLI-03 ALLOW_DESTRUCTIVE_SEED=TRUE', () => ({ ALLOW_DESTRUCTIVE_SEED: 'TRUE', MONGODB_URI: localUri() }), /must be exactly "true"/],
    ['CAT-CLI-04 production-looking db on the local listener', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: `mongodb://127.0.0.1:${port}/parisutra` }), /must contain "dev"/],
    ['CAT-CLI-05 proxyHost on the local listener', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: `${localUri()}?proxyHost=127.0.0.1&proxyPort=${port}` }), /"proxyhost" is not allowed/],
    ['CAT-CLI-06 ambiguous URI aimed at the listener', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: `mongodb://localhost/parisutra_test?appName=:x@127.0.0.1:${port}` }), /cannot be verified/],
    ['CAT-CLI-07 multiple hosts', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: `mongodb://127.0.0.1:${port},127.0.0.1:${port}/parisutra_dev` }), /more than one host/],
    ['CAT-CLI-08 Atlas SRV', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb+srv://user:secretpw@cluster0.example.mongodb.net/parisutra_dev' }), /mongodb\+srv/],
    ['CAT-CLI-09 remote host', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb://db.example.com:27017/parisutra_dev' }), /not this machine/],
    ['CAT-CLI-10 malformed', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb://' }), /cannot be verified|no database name/],
    ['CAT-CLI-11 MONGODB_URI not set', () => ({ ALLOW_DESTRUCTIVE_SEED: 'true' }), /MONGODB_URI is not set/],
  ];
  for (const [name, envFor, re] of cases) {
    test(`${name}: direct execution exits 2, 0 connections, no secrets printed`, async () => {
      const before = connections;
      const env = envFor();
      await expectRefusal(await runCatalogCli(env, cwd), before, re, env);
    });
  }

  test('CAT-CLI-12 ALLOW_DESTRUCTIVE_SEED=true only in .env does not authorise a run', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'parisutra-catalog-dotenv-'));
    try {
      writeFileSync(path.join(dir, '.env'), `ALLOW_DESTRUCTIVE_SEED=true\nMONGODB_URI=${localUri()}\n`);
      const before = connections;
      await expectRefusal(await runCatalogCli({}, dir), before, /not set on the command line/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('CAT-CLI-13 .env still supplies MONGODB_URI when the opt-in comes from the shell (refused here as remote)', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'parisutra-catalog-dotenv-'));
    try {
      writeFileSync(path.join(dir, '.env'), 'MONGODB_URI=mongodb://db.example.com/parisutra_dev\n');
      const before = connections;
      await expectRefusal(await runCatalogCli({ ALLOW_DESTRUCTIVE_SEED: 'true' }, dir), before, /not this machine/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('CAT-CLI-14 the npm script runs the guarded file', () => {
    const scripts = JSON.parse(readFileSync(path.join(SERVER_DIR, 'package.json'), 'utf8')).scripts;
    assert.equal(scripts['seed:catalog'], 'node src/seedCatalog.js');
  });

  for (const [name, optIn, re] of [
    ['CAT-CLI-15 npm run seed:catalog without opt-in', undefined, /not set on the command line/],
    ['CAT-CLI-16 npm run seed:catalog with ALLOW_DESTRUCTIVE_SEED=yes', 'yes', /must be exactly "true"/],
    ['CAT-CLI-17 npm run seed:catalog with opt-in but a production-looking db', 'true', /must contain "dev"/],
  ]) {
    test(`${name}: exit 2, 0 connections`, async () => {
      const before = connections;
      const env = { MONGODB_URI: optIn === 'true' ? `mongodb://127.0.0.1:${port}/parisutra` : localUri() };
      if (optIn !== undefined) env.ALLOW_DESTRUCTIVE_SEED = optIn;
      const res = await run(npmBin, ['run', '--silent', 'seed:catalog'], env, SERVER_DIR);
      await expectRefusal(res, before, re, env);
    });
  }
});

const ctx = await createTestContext(import.meta.url);

describe('CAT-INT the catalog seed still works on an isolated local database', { skip: ctx.skipReason }, () => {
  let cwd; let db; let uri; let res; let usersBefore;
  const matchingSlug = slugify('Pearl Beaded Gold Lace');

  before(async () => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'parisutra-catalog-int-'));
    const dbName = `parisutra_catalog_test_${process.pid}`;
    uri = `mongodb://127.0.0.1:${ctx.mongoose.connection.port}/${dbName}`;
    db = ctx.mongoose.connection.useDb(dbName, { useCache: false });

    // Existing data: an inactive "laces" category, a product with a sample slug (to be overwritten),
    // an unrelated custom product (must survive untouched), an order and a user (never touched).
    const laces = await db.collection('categories').insertOne({ name: 'Old Laces', slug: 'laces', isActive: false });
    await db.collection('products').insertOne({ title: 'Old Pearl Lace', slug: matchingSlug, category: laces.insertedId, price: 1, stock: 999, isActive: false });
    await db.collection('products').insertOne({ title: 'Custom Product', slug: 'custom-product', price: 777, stock: 5, isActive: true });
    await db.collection('orders').insertOne({ orderNumber: 'KEEP-ORDER', total: 10 });
    await db.collection('users').insertOne({ name: 'Kept', email: 'kept@catalog.test' });
    usersBefore = await db.collection('users').countDocuments();

    // A marker in the harness's own database on the same server must not be touched.
    await ctx.models.Category.create({ name: 'Harness Cat', slug: 'harness-cat' });

    res = await runCatalogCli({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: uri }, cwd);
  });
  after(async () => {
    rmSync(cwd, { recursive: true, force: true });
    await db?.dropDatabase().catch(() => {});
    await ctx.close();
  });

  test('CAT-INT-01 exits 0 and reports the local target, without printing the URI', () => {
    const output = res.stdout + res.stderr;
    assert.equal(res.code, 0, output);
    assert.match(res.stdout, /Loading the sample catalog into local database "parisutra_catalog_test_\d+" on 127\.0\.0\.1/);
    assert.match(res.stdout, /Catalog ready: \d+ products upserted/);
    assert.ok(!output.includes(uri), 'connection string printed');
  });

  test('CAT-INT-02 the six sample categories exist and are active (the inactive one was re-activated)', async () => {
    const cats = await db.collection('categories').find({ isActive: true }).toArray();
    assert.deepEqual(cats.map((c) => c.slug).sort(), ['embellishments', 'gota-patti', 'laces', 'latkans', 'pom-pom-trims', 'trims-borders']);
    assert.equal(await db.collection('categories').countDocuments({ slug: 'laces' }), 1, 'upserted, not duplicated');
  });

  test('CAT-INT-03 a product with a matching slug is overwritten with the sample values (existing behaviour)', async () => {
    const p = await db.collection('products').findOne({ slug: matchingSlug });
    assert.equal(p.title, 'Pearl Beaded Gold Lace');
    assert.equal(p.price, 320);
    assert.equal(p.isActive, true);
    assert.notEqual(p.stock, 999);
    assert.equal(await db.collection('products').countDocuments({ slug: matchingSlug }), 1);
  });

  test('CAT-INT-04 sample products were upserted; unrelated products, orders and users untouched', async () => {
    const upserted = Number(/Catalog ready: (\d+) products upserted/.exec(res.stdout)[1]);
    assert.ok(upserted >= 20, `expected the sample catalog, got ${upserted}`);
    assert.equal(await db.collection('products').countDocuments(), upserted + 1, 'sample products + the custom one');
    const custom = await db.collection('products').findOne({ slug: 'custom-product' });
    assert.deepEqual({ price: custom.price, stock: custom.stock, isActive: custom.isActive }, { price: 777, stock: 5, isActive: true });
    assert.equal(await db.collection('orders').countDocuments({ orderNumber: 'KEEP-ORDER' }), 1);
    assert.equal(await db.collection('users').countDocuments(), usersBefore, 'no users created or removed');
  });

  test('CAT-INT-05 the harness database on the same server was not touched', async () => {
    assert.equal(await ctx.models.Category.countDocuments({ slug: 'harness-cat' }), 1);
    assert.equal(await ctx.models.Product.countDocuments(), 0);
  });
});
