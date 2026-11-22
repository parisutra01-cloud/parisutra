// Unit tests for the destructive-seed safety gate (audit S-01, Phase A.1).
// No database: refusals are checked with spy dependencies that record every call.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SeedSafetyError, assertDestructiveSeedAllowed, verifyLocalMongoUri, isLoopbackHost, isDevDatabaseName,
  redactConnectionStrings, OPT_IN_HELP,
} from '../../src/utils/seedSafety.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PASSWORD = 'local-Seed-Pass-9';
const SAFE = {
  ALLOW_DESTRUCTIVE_SEED: 'true',
  SEED_ADMIN_PASSWORD: PASSWORD,
  MONGODB_URI: 'mongodb://127.0.0.1:27017/parisutra_dev',
};

/** Asserts a SeedSafetyError whose message matches `re` and never echoes the URI or the password. */
function assertRefused(env, re) {
  assert.throws(() => assertDestructiveSeedAllowed(env), (err) => {
    assert.ok(err instanceof SeedSafetyError, `expected SeedSafetyError, got ${err?.name}: ${err?.message}`);
    assert.match(err.message, re);
    // The reason (first paragraph) is built from the input; the help text after it is a fixed placeholder.
    const reason = err.message.split('\n\n')[0];
    assert.ok(err.message.includes(OPT_IN_HELP), 'message ends with the fixed opt-in help');
    if (env.MONGODB_URI?.trim()) assert.ok(!reason.includes(env.MONGODB_URI.trim()), 'reason must not contain the connection string');
    if (env.SEED_ADMIN_PASSWORD?.trim()) assert.ok(!err.message.includes(env.SEED_ADMIN_PASSWORD), 'message must not contain the password');
    assert.match(err.message, /ALLOW_DESTRUCTIVE_SEED=true/, 'message explains how to opt in');
    return true;
  });
}

describe('SEED-01 explicit destructive authorisation', () => {
  test('SEED-01a missing ALLOW_DESTRUCTIVE_SEED is refused', () => {
    const { ALLOW_DESTRUCTIVE_SEED, ...env } = SAFE;
    assertRefused(env, /ALLOW_DESTRUCTIVE_SEED is not set/);
  });
  for (const value of ['false', '', 'TRUE', 'True', ' true', 'true ', '1', 'yes', 'on']) {
    test(`SEED-01b ALLOW_DESTRUCTIVE_SEED=${JSON.stringify(value)} is refused`, () => {
      assertRefused({ ...SAFE, ALLOW_DESTRUCTIVE_SEED: value }, /must be exactly "true"/);
    });
  }
});

describe('SEED-02 admin password', () => {
  test('SEED-02a missing SEED_ADMIN_PASSWORD is refused', () => {
    const { SEED_ADMIN_PASSWORD, ...env } = SAFE;
    assertRefused(env, /SEED_ADMIN_PASSWORD is not set/);
  });
  for (const value of ['', '   ', '\t']) {
    test(`SEED-02b empty/blank SEED_ADMIN_PASSWORD ${JSON.stringify(value)} is refused`, () => {
      assertRefused({ ...SAFE, SEED_ADMIN_PASSWORD: value }, /SEED_ADMIN_PASSWORD is not set/);
    });
  }
  test('SEED-02c a password shorter than 8 characters is refused', () => {
    assertRefused({ ...SAFE, SEED_ADMIN_PASSWORD: 'short1' }, /at least 8 characters/);
  });
  test('SEED-02d the old published default password is refused (any case)', () => {
    assertRefused({ ...SAFE, SEED_ADMIN_PASSWORD: 'Admin@12345' }, /old published default/);
    assertRefused({ ...SAFE, SEED_ADMIN_PASSWORD: 'ADMIN@12345' }, /old published default/);
  });
});

describe('SEED-03 database target', () => {
  const refused = [
    ['SRV / Atlas', 'mongodb+srv://user:pw@cluster0.abcde.mongodb.net/parisutra_dev', /mongodb\+srv/],
    ['SRV upper-case scheme', 'MONGODB+SRV://cluster0.abcde.mongodb.net/parisutra_dev', /mongodb\+srv/],
    ['Atlas host without SRV', 'mongodb://user:pw@cluster0-shard-00-00.abcde.mongodb.net:27017/parisutra_dev?ssl=true', /not this machine|not allowed/],
    ['remote hostname', 'mongodb://db.example.com:27017/parisutra_dev', /not this machine/],
    ['remote IP', 'mongodb://10.0.0.5:27017/parisutra_dev', /not this machine/],
    ['public IP', 'mongodb://8.8.8.8/parisutra_test', /not this machine/],
    ['localhost look-alike', 'mongodb://localhost.evil.com/parisutra_dev', /not this machine/],
    ['loopback-looking DNS name', 'mongodb://127.0.0.1.nip.io/parisutra_dev', /not this machine/],
    ['trailing-dot loopback', 'mongodb://127.0.0.1./parisutra_dev', /not this machine/],
    ['short-form 127.1', 'mongodb://127.1/parisutra_dev', /not this machine/],
    ['octal loopback', 'mongodb://0177.0.0.1/parisutra_dev', /not this machine/],
    ['hex loopback', 'mongodb://0x7f000001/parisutra_dev', /not this machine/],
    ['IPv4-mapped IPv6', 'mongodb://[::ffff:127.0.0.1]/parisutra_dev', /not this machine|cannot be verified/],
    ['0.0.0.0', 'mongodb://0.0.0.0/parisutra_dev', /not this machine/],
    ['userinfo trick (localhost@remote)', 'mongodb://localhost@db.example.com/parisutra_dev', /not this machine/],
    ['multiple hosts (one remote)', 'mongodb://127.0.0.1:27017,db.example.com:27017/parisutra_dev?replicaSet=rs0', /more than one host/],
    ['multiple local hosts', 'mongodb://127.0.0.1:27017,127.0.0.1:27018/parisutra_dev', /more than one host/],
    ['driver-parser confusion in options', 'mongodb://localhost/parisutra_test?appName=:x@db.example.com', /cannot be verified/],
    ['driver-parser confusion in path', 'mongodb://localhost/:x@db.example.com/parisutra_test', /cannot be verified|no database name/],
    ['password containing "/" before a remote host', 'mongodb://u:pa/ss@db.example.com/parisutra_dev', /cannot be verified|not this machine/],
    ['unix socket', 'mongodb://%2Ftmp%2Fmongodb-27017.sock/parisutra_dev', /cannot be verified/],
    ['proxyHost option', 'mongodb://127.0.0.1/parisutra_dev?proxyHost=db.example.com', /"proxyhost" is not allowed/],
    ['loadBalanced option', 'mongodb://127.0.0.1/parisutra_dev?loadBalanced=true', /"loadbalanced" is not allowed/],
    ['port out of range', 'mongodb://127.0.0.1:99999/parisutra_dev', /port .* not valid/],
    ['no database name', 'mongodb://127.0.0.1:27017', /no database name/],
    ['empty database name', 'mongodb://127.0.0.1:27017/', /no database name/],
    ['empty database name with options', 'mongodb://127.0.0.1:27017/?directConnection=true', /no database name/],
    ['production-looking database name', 'mongodb://127.0.0.1:27017/parisutra', /must contain "dev", "test", "local" or "seed"/],
    ['"prod" database name', 'mongodb://127.0.0.1:27017/parisutra_prod', /must contain/],
    ['token only as a substring ("devops" is not "dev")', 'mongodb://127.0.0.1:27017/devopsdata', /must contain/],
    ['system database "local"', 'mongodb://127.0.0.1:27017/local', /system database/],
    ['system database "admin"', 'mongodb://127.0.0.1:27017/admin', /system database/],
    ['other scheme', 'postgres://127.0.0.1/parisutra_dev', /must start with mongodb:\/\//],
    ['http URL', 'http://127.0.0.1:27017/parisutra_dev', /must start with mongodb:\/\//],
    ['whitespace inside', 'mongodb://127.0.0.1/parisutra dev', /cannot be verified/],
    ['fragment', 'mongodb://127.0.0.1/parisutra_dev#x', /cannot be verified/],
    ['garbage', 'not a uri', /must start with mongodb:\/\//],
  ];
  for (const [label, uri, re] of refused) {
    test(`SEED-03 refuses ${label}`, () => assertRefused({ ...SAFE, MONGODB_URI: uri }, re));
  }
  test('SEED-03 refuses a missing or empty MONGODB_URI', () => {
    const { MONGODB_URI, ...env } = SAFE;
    assertRefused(env, /MONGODB_URI is not set/);
    assertRefused({ ...SAFE, MONGODB_URI: '   ' }, /MONGODB_URI is not set/);
  });
  test('SEED-03 refuses a non-string MONGODB_URI', () => {
    assert.throws(() => verifyLocalMongoUri(undefined), SeedSafetyError);
    assert.throws(() => verifyLocalMongoUri({ toString: () => 'mongodb://127.0.0.1/x_dev' }), SeedSafetyError);
  });

  const accepted = [
    ['127.0.0.1 with port', 'mongodb://127.0.0.1:27017/parisutra_dev', { host: '127.0.0.1', port: 27017, dbName: 'parisutra_dev' }],
    ['localhost, default port', 'mongodb://localhost/parisutra_test', { host: 'localhost', port: 27017, dbName: 'parisutra_test' }],
    ['IPv6 loopback', 'mongodb://[::1]:27018/arc-local', { host: '[::1]', port: 27018, dbName: 'arc-local' }],
    ['other 127/8 address', 'mongodb://127.0.0.2:27017/seed_sandbox', { host: '127.0.0.2', port: 27017, dbName: 'seed_sandbox' }],
    ['credentials and safe options', 'mongodb://dev:p%40ss@127.0.0.1:27017/parisutra_dev?authSource=admin&directConnection=true', { host: '127.0.0.1', port: 27017, dbName: 'parisutra_dev' }],
    ['harness-style test db', 'mongodb://127.0.0.1:55001/parisutra_test_seed_123?directConnection=true', { host: '127.0.0.1', port: 55001, dbName: 'parisutra_test_seed_123' }],
  ];
  for (const [label, uri, expected] of accepted) {
    test(`SEED-04 accepts ${label}`, () => assert.deepEqual(verifyLocalMongoUri(uri), expected));
  }

  test('isLoopbackHost: exact matches only', () => {
    for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '127.255.255.254', '127.0.0.0', '[::1]']) assert.equal(isLoopbackHost(h), true, h);
    for (const h of ['::1', '127.0.0.256', '127.00.0.1', '128.0.0.1', 'localhost.', 'local', '', null, undefined]) assert.equal(isLoopbackHost(h), false, String(h));
  });
  test('isDevDatabaseName: whole-word tokens, no system databases', () => {
    for (const n of ['parisutra_dev', 'dev', 'arc-test', 'parisutra_local', 'seed', 'x_DEV']) assert.equal(isDevDatabaseName(n), true, n);
    for (const n of ['parisutra', 'developer', 'contest', 'admin', 'local', 'config', 'a/b_dev', '', 'x'.repeat(64) + '_dev']) assert.equal(isDevDatabaseName(n), false, n);
  });
});

describe('SEED-04 a safe configuration passes', () => {
  test('SEED-04a local database + explicit opt-in + password', () => {
    const config = assertDestructiveSeedAllowed({ ...SAFE, SEED_ADMIN_EMAIL: ' Admin@Local.Test ' });
    assert.deepEqual(config, {
      uri: SAFE.MONGODB_URI, host: '127.0.0.1', port: 27017, dbName: 'parisutra_dev',
      adminEmail: 'admin@local.test', adminPassword: PASSWORD,
    });
  });
  test('SEED-04b check order: authorisation is checked first, then password, then target', () => {
    assertRefused({ MONGODB_URI: 'mongodb+srv://x.mongodb.net/db' }, /ALLOW_DESTRUCTIVE_SEED is not set/);
    assertRefused({ ALLOW_DESTRUCTIVE_SEED: 'true', MONGODB_URI: 'mongodb+srv://x.mongodb.net/db' }, /SEED_ADMIN_PASSWORD is not set/);
  });
});

/** Spy dependencies: every database-touching function records its call. */
function spyDeps() {
  const calls = [];
  const model = (name) => ({
    deleteMany: async () => { calls.push(`${name}.deleteMany`); },
    create: async (doc) => { calls.push(`${name}.create`); return { _id: `${name}-id`, ...doc }; },
    findOne: async () => { calls.push(`${name}.findOne`); return null; },
  });
  return {
    calls,
    deps: {
      connect: async (config) => { calls.push(`connect:${config.dbName}`); return { name: config.dbName, host: config.host }; },
      models: { Order: model('Order'), Product: model('Product'), Category: model('Category'), User: model('User') },
      seedCmsContent: async () => { calls.push('seedCms'); },
      log: () => {},
    },
  };
}

describe('SEED-05 refusal happens before any connection, deletion or write', async () => {
  const { runDestructiveSeed } = await import('../../src/seed.js');
  const refusals = [
    ['no opt-in', (({ ALLOW_DESTRUCTIVE_SEED, ...e }) => e)(SAFE)],
    ['opt-in false', { ...SAFE, ALLOW_DESTRUCTIVE_SEED: 'false' }],
    ['no password', (({ SEED_ADMIN_PASSWORD, ...e }) => e)(SAFE)],
    ['empty password', { ...SAFE, SEED_ADMIN_PASSWORD: '' }],
    ['Atlas SRV', { ...SAFE, MONGODB_URI: 'mongodb+srv://u:p@cluster0.x.mongodb.net/parisutra_dev' }],
    ['remote host', { ...SAFE, MONGODB_URI: 'mongodb://db.example.com/parisutra_dev' }],
    ['malformed', { ...SAFE, MONGODB_URI: 'mongodb://' }],
    ['production db name', { ...SAFE, MONGODB_URI: 'mongodb://127.0.0.1/parisutra' }],
  ];
  for (const [label, env] of refusals) {
    test(`SEED-05 ${label}: rejected, and connect/deleteMany/create/seedCms were never called`, async () => {
      const { calls, deps } = spyDeps();
      await assert.rejects(runDestructiveSeed({ env, deps }), SeedSafetyError);
      assert.deepEqual(calls, [], `nothing may be touched, saw: ${calls.join(', ')}`);
    });
  }

  test('SEED-05b allowed run: connect is the first call and comes before every delete and write', async () => {
    const { calls, deps } = spyDeps();
    await runDestructiveSeed({ env: SAFE, deps });
    assert.equal(calls[0], 'connect:parisutra_dev');
    assert.deepEqual(calls.slice(1, 4).sort(), ['Category.deleteMany', 'Order.deleteMany', 'Product.deleteMany']);
    assert.ok(calls.includes('User.create') && calls.at(-1) === 'seedCms', calls.join(', '));
  });

  test('SEED-05c the admin is created with the supplied password (hashing is done by the User model)', async () => {
    const { deps } = spyDeps();
    let created;
    deps.models.User.create = async (doc) => { created = doc; return doc; };
    await runDestructiveSeed({ env: SAFE, deps });
    assert.equal(created.password, PASSWORD);
    assert.equal(created.role, 'admin');
  });

  test('SEED-05d importing seed.js runs nothing and opens no connection', async () => {
    const mongoose = (await import('mongoose')).default;
    assert.equal(mongoose.connection.readyState, 0, 'mongoose must still be disconnected after importing seed.js');
  });
});

describe('SEED-06 no default admin password anywhere in the seed path', () => {
  const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
  test('SEED-06a seed sources contain no fallback password', () => {
    for (const file of ['server/src/seed.js', 'server/src/seedCms.js', 'server/src/utils/seedSafety.js']) {
      const src = read(file);
      assert.ok(!src.includes('Admin@12345'), `${file} must not contain the old default password`);
      assert.doesNotMatch(src, /SEED_ADMIN_PASSWORD\s*(\|\||\?\?)/, `${file} must not fall back to a default password`);
    }
  });
  test('SEED-06b .env.example ships an empty SEED_ADMIN_PASSWORD', () => {
    const line = read('.env.example').split('\n').find((l) => l.startsWith('SEED_ADMIN_PASSWORD='));
    assert.equal(line, 'SEED_ADMIN_PASSWORD=');
  });
  test('SEED-06c seed.js no longer loads .env when imported (dotenv only in the CLI block)', () => {
    const src = read('server/src/seed.js');
    assert.doesNotMatch(src, /^import 'dotenv\/config'/m);
    assert.doesNotMatch(src, /connectDB/, 'seed must use its own verified connection, not the app connectDB()');
  });
  test('redactConnectionStrings hides URIs in error output', () => {
    assert.equal(redactConnectionStrings('failed mongodb+srv://u:pw@c.mongodb.net/x here'), 'failed mongodb+srv://<redacted> here');
    assert.equal(redactConnectionStrings('mongodb://u:pw@127.0.0.1/x'), 'mongodb://<redacted>');
  });
});
