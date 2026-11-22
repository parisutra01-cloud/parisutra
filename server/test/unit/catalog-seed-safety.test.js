// Unit tests for the catalog-seed safety gate (Phase A1.1). No database: refusals are checked with spy
// dependencies that record every call.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SeedSafetyError, CATALOG_SEED, CATALOG_OPT_IN_HELP, OPT_IN_HELP, assertCatalogSeedAllowed, verifyLocalMongoUri,
} from '../../src/utils/seedSafety.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SAFE = { ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb://127.0.0.1:27017/parisutra_catalog_dev' };
const without = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

/** Asserts a catalog-seed refusal: right reason, catalog help, no echoed URI. */
function assertRefused(env, re) {
  assert.throws(() => assertCatalogSeedAllowed(env), (err) => {
    assert.ok(err instanceof SeedSafetyError, `expected SeedSafetyError, got ${err?.name}: ${err?.message}`);
    const reason = err.message.split('\n\n')[0];
    assert.match(reason, /^Refusing to run the catalog seed: /);
    assert.match(reason, re);
    assert.ok(err.message.endsWith(CATALOG_OPT_IN_HELP), 'message ends with the catalog opt-in help');
    assert.ok(!err.message.includes(OPT_IN_HELP), 'must not show the destructive-seed help');
    if (env.MONGODB_URI?.trim()) assert.ok(!reason.includes(env.MONGODB_URI.trim()), 'reason must not contain the connection string');
    return true;
  });
}

describe('CAT-01 command-line opt-in', () => {
  test('CAT-01a missing ALLOW_DESTRUCTIVE_SEED is refused', () => {
    assertRefused(without(SAFE, 'ALLOW_DESTRUCTIVE_SEED'), /ALLOW_DESTRUCTIVE_SEED is not set on the command line/);
  });
  for (const value of ['false', '', 'TRUE', 'True', ' true', 'true ', '1', 'yes']) {
    test(`CAT-01b ALLOW_DESTRUCTIVE_SEED=${JSON.stringify(value)} is refused`, () => {
      assertRefused({ ...SAFE, ALLOW_DESTRUCTIVE_SEED: value }, /must be exactly "true"/);
    });
  }
  test('CAT-01c the opt-in is checked before the target', () => {
    assertRefused({ MONGODB_URI: 'mongodb+srv://u:p@cluster0.x.mongodb.net/parisutra_dev' }, /ALLOW_DESTRUCTIVE_SEED is not set/);
  });
});

// Representative targets, including the S-01 parser-confusion cases. Each must be refused by the catalog
// gate AND get the same verdict as the S-01 validator (one shared implementation, no weaker copy).
const REFUSED = [
  ['SRV / Atlas', 'mongodb+srv://user:pw@cluster0.abcde.mongodb.net/parisutra_dev', /mongodb\+srv/],
  ['Atlas host without SRV', 'mongodb://cluster0-shard-00-00.abcde.mongodb.net:27017/parisutra_dev', /not this machine/],
  ['remote hostname', 'mongodb://db.example.com/parisutra_dev', /not this machine/],
  ['remote IP', 'mongodb://10.0.0.5/parisutra_dev', /not this machine/],
  ['localhost look-alike', 'mongodb://localhost.evil.com/parisutra_dev', /not this machine/],
  ['userinfo trick', 'mongodb://localhost@db.example.com/parisutra_dev', /not this machine/],
  ['multiple hosts', 'mongodb://127.0.0.1:27017,db.example.com:27017/parisutra_dev', /more than one host/],
  ['parser confusion in options', 'mongodb://localhost/parisutra_test?appName=:x@db.example.com', /cannot be verified/],
  ['parser confusion in path', 'mongodb://localhost/:x@db.example.com/parisutra_test', /cannot be verified|no database name/],
  ['proxyHost', 'mongodb://127.0.0.1/parisutra_dev?proxyHost=db.example.com', /"proxyhost" is not allowed/],
  ['unix socket', 'mongodb://%2Ftmp%2Fmongodb.sock/parisutra_dev', /cannot be verified/],
  ['no database name', 'mongodb://127.0.0.1:27017', /no database name/],
  ['production-looking name', 'mongodb://127.0.0.1:27017/parisutra', /must contain "dev"/],
  ['"prod" name', 'mongodb://127.0.0.1:27017/parisutra_prod', /must contain "dev"/],
  ['system database', 'mongodb://127.0.0.1:27017/admin', /system database/],
  ['malformed', 'mongodb://', /no database name|cannot be verified/],
  ['garbage', 'not a uri', /must start with mongodb:\/\//],
];

describe('CAT-02 database target (same policy as S-01)', () => {
  for (const [label, uri, re] of REFUSED) {
    test(`CAT-02 refuses ${label}`, () => {
      assertRefused({ ...SAFE, MONGODB_URI: uri }, re);
      assert.throws(() => verifyLocalMongoUri(uri), SeedSafetyError, 'the S-01 validator also refuses it');
    });
  }
  test('CAT-02 refuses a missing or blank MONGODB_URI', () => {
    assertRefused(without(SAFE, 'MONGODB_URI'), /MONGODB_URI is not set/);
    assertRefused({ ...SAFE, MONGODB_URI: '  ' }, /MONGODB_URI is not set/);
  });
  test('CAT-02 the catalog kind only changes the message, never the verdict', () => {
    const uris = [...REFUSED.map(([, u]) => u), 'mongodb://127.0.0.1:27017/parisutra_dev', 'mongodb://[::1]/arc-local', 'mongodb://localhost/seed_x?directConnection=true'];
    for (const uri of uris) {
      const verdict = (fn) => { try { return JSON.stringify(fn()); } catch (e) { return `refused:${e.message.split('\n\n')[0].replace(/^Refusing to run the \w+ seed: /, '')}`; } };
      assert.equal(verdict(() => verifyLocalMongoUri(uri, CATALOG_SEED)), verdict(() => verifyLocalMongoUri(uri)), uri);
    }
  });
});

describe('CAT-03 a safe configuration passes', () => {
  test('CAT-03a local dev database + command-line opt-in, and no admin password is needed', () => {
    assert.equal(SAFE.SEED_ADMIN_PASSWORD, undefined);
    assert.deepEqual(assertCatalogSeedAllowed(SAFE), {
      uri: SAFE.MONGODB_URI, host: '127.0.0.1', port: 27017, dbName: 'parisutra_catalog_dev',
    });
  });
  test('CAT-03b other loopback forms pass', () => {
    assert.equal(assertCatalogSeedAllowed({ ...SAFE, MONGODB_URI: 'mongodb://localhost/parisutra_test' }).dbName, 'parisutra_test');
    assert.equal(assertCatalogSeedAllowed({ ...SAFE, MONGODB_URI: 'mongodb://[::1]:27018/arc-local' }).host, '[::1]');
  });
});

/** Spy dependencies. The models have no deleteMany: calling it would throw, proving it is never used. */
function spyDeps() {
  const calls = [];
  const model = (name) => ({
    findOneAndUpdate: async (filter) => { calls.push(`${name}.findOneAndUpdate`); return { _id: `${name}:${filter.slug}` }; },
    countDocuments: async () => { calls.push(`${name}.countDocuments`); return 0; },
  });
  return {
    calls,
    deps: {
      connect: async (config) => { calls.push(`connect:${config.dbName}`); return { name: config.dbName, host: config.host }; },
      models: { Category: model('Category'), Product: model('Product') },
      log: () => {},
    },
  };
}

describe('CAT-04 refusal happens before any connection or write', async () => {
  const { runCatalogSeed } = await import('../../src/seedCatalog.js');
  const refusals = [
    ['no opt-in', without(SAFE, 'ALLOW_DESTRUCTIVE_SEED')],
    ['opt-in false', { ...SAFE, ALLOW_DESTRUCTIVE_SEED: 'false' }],
    ['opt-in yes', { ...SAFE, ALLOW_DESTRUCTIVE_SEED: 'yes' }],
    ['Atlas SRV', { ...SAFE, MONGODB_URI: 'mongodb+srv://u:p@cluster0.x.mongodb.net/parisutra_dev' }],
    ['remote host', { ...SAFE, MONGODB_URI: 'mongodb://db.example.com/parisutra_dev' }],
    ['ambiguous URI', { ...SAFE, MONGODB_URI: 'mongodb://localhost/parisutra_test?appName=:x@db.example.com' }],
    ['malformed', { ...SAFE, MONGODB_URI: 'mongodb://' }],
    ['production db name', { ...SAFE, MONGODB_URI: 'mongodb://127.0.0.1/parisutra' }],
    ['no URI', without(SAFE, 'MONGODB_URI')],
  ];
  for (const [label, env] of refusals) {
    test(`CAT-04 ${label}: rejected, and connect/findOneAndUpdate were never called`, async () => {
      const { calls, deps } = spyDeps();
      await assert.rejects(runCatalogSeed({ env, deps }), SeedSafetyError);
      assert.deepEqual(calls, [], `nothing may be touched, saw: ${calls.join(', ')}`);
    });
  }

  test('CAT-04b allowed run: connect first, then 6 category and every product upsert, no deletes', async () => {
    const { calls, deps } = spyDeps();
    await runCatalogSeed({ env: SAFE, deps });
    assert.equal(calls[0], 'connect:parisutra_catalog_dev');
    const firstWrite = calls.findIndex((c) => c.endsWith('findOneAndUpdate'));
    assert.equal(firstWrite, 1, 'the first write comes straight after the verified connection');
    assert.equal(calls.filter((c) => c === 'Category.findOneAndUpdate').length, 6);
    assert.ok(calls.filter((c) => c === 'Product.findOneAndUpdate').length > 0);
    assert.ok(!calls.some((c) => /delete|drop/i.test(c)));
  });

  test('CAT-04c importing seedCatalog.js runs nothing and opens no connection', async () => {
    const mongoose = (await import('mongoose')).default;
    assert.equal(mongoose.connection.readyState, 0);
  });
});

describe('CAT-05 one implementation for every seed entry point', () => {
  const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
  test('CAT-05a seedCatalog.js has no unguarded path (no connectDB, no .env load at import, no own CLI)', () => {
    const src = read('server/src/seedCatalog.js');
    assert.doesNotMatch(src, /connectDB|dotenv|process\.exit|mongoose\.connect/);
    assert.match(src, /export async function runCatalogSeed\(\{ env = process\.env, deps = \{\} \} = \{\}\) \{\n\s+const config = assertCatalogSeedAllowed\(env\);/,
      'the gate is the first statement of the run function');
    assert.match(src, /await runSeedCli\(import\.meta\.url, runCatalogSeed\);/);
  });
  test('CAT-05b both seeds use the shared connect/CLI runtime, and only it connects or loads .env', () => {
    for (const file of ['server/src/seed.js', 'server/src/seedCatalog.js']) {
      const src = read(file);
      assert.match(src, /from '\.\/utils\/seedRuntime\.js'/, file);
      assert.doesNotMatch(src, /dotenv|mongoose\.connect|realpathSync/, `${file} must not have its own connection or .env handling`);
    }
    const runtime = read('server/src/utils/seedRuntime.js');
    assert.match(runtime, /const shellOptIn = process\.env\.ALLOW_DESTRUCTIVE_SEED;\n\s+const dotenv = await import\('dotenv'\);/,
      'the opt-in is captured before .env is loaded');
    assert.match(runtime, /directConnection: true/);
  });
  test('CAT-05c the catalog seed does not create or modify users', () => {
    assert.doesNotMatch(read('server/src/seedCatalog.js'), /User|password/i);
  });
});
