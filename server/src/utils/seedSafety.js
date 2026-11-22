/**
 * Safety checks for the destructive seed (`npm run seed`, `node server/src/seed.js`). Audit item S-01.
 * The catalog seed (`npm run seed:catalog`) uses the same opt-in and target checks through
 * assertCatalogSeedAllowed(); it needs no admin password because it creates no users (Phase A1.1).
 *
 * The seed DELETES every order, product and category before inserting sample data, so it may only run
 * when ALL of the following hold. Every check is pure (no database access) and runs before any
 * connection is opened:
 *
 *   1. ALLOW_DESTRUCTIVE_SEED is exactly "true", set by the invoking shell (not by a .env file).
 *   2. SEED_ADMIN_PASSWORD is set: at least 8 characters, and not the old published default.
 *   3. MONGODB_URI is a single-host `mongodb://` URI whose host is a loopback address
 *      (localhost, 127.x.x.x or [::1]), with an explicit database name that is identifiably a
 *      development/test database and only known-harmless options.
 *
 * Anything that cannot be positively verified is refused (fail closed). Messages never include the
 * connection string or the password.
 *
 * This module has no imports on purpose, so it can be loaded and tested without mongoose or a database.
 */

export class SeedSafetyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SeedSafetyError';
  }
}

/** The password that used to be the silent fallback and is still in old copies of .env.example. */
const PUBLISHED_DEFAULT_PASSWORDS = new Set(['admin@12345']);
const MIN_PASSWORD_LENGTH = 8; // same minimum as POST /api/auth/register

/** A database name must contain one of these as a whole word (split on "_" and "-"). */
const DEV_DB_TOKENS = new Set(['dev', 'development', 'test', 'testing', 'local', 'seed']);
/** MongoDB's own databases are never seed targets. */
const SYSTEM_DATABASES = new Set(['admin', 'local', 'config']);
/**
 * URI options that cannot change which server is reached. Everything else (proxyHost, tls*, loadBalanced,
 * srv*, …) is refused: proxyHost, for example, would resolve "localhost" on a remote proxy.
 */
const ALLOWED_URI_OPTIONS = new Set([
  'authsource', 'authmechanism', 'directconnection', 'replicaset', 'retrywrites', 'w',
  'serverselectiontimeoutms', 'connecttimeoutms', 'appname',
]);

const USERINFO = "[A-Za-z0-9%._~!$&'()*+,;=-]";
const URI_GRAMMAR = new RegExp(
  `^mongodb://(?:(${USERINFO}+)(?::(${USERINFO}*))?@)?`  // optional user[:password]@
  + '(\\[[0-9a-fA-F:]+\\]|[A-Za-z0-9.-]+)(?::(\\d{1,5}))?' // exactly one host[:port]
  + '/([A-Za-z0-9_-]+)'                                    // required database name
  + '(?:\\?([A-Za-z0-9_.=&-]*))?$',                        // options: plain characters only
);

export const OPT_IN_HELP = [
  'To seed a LOCAL development database on purpose, run (placeholder values):',
  '',
  '  ALLOW_DESTRUCTIVE_SEED=true \\',
  '  MONGODB_URI="mongodb://127.0.0.1:27017/parisutra_dev" \\',
  '  SEED_ADMIN_PASSWORD="<choose-a-local-password>" \\',
  '  npm run seed',
  '',
  'The seed deletes ALL orders, products and categories in that database. It only runs against a',
  'MongoDB on this machine (localhost / 127.0.0.1 / ::1) whose database name contains "dev", "test",',
  '"local" or "seed". Atlas and other remote databases are always refused.',
].join('\n');

export const CATALOG_OPT_IN_HELP = [
  'To load the sample catalog into a LOCAL development database on purpose, run (placeholder values):',
  '',
  '  ALLOW_DESTRUCTIVE_SEED=true \\',
  '  MONGODB_URI="mongodb://127.0.0.1:27017/parisutra_dev" \\',
  '  npm run seed:catalog -w server',
  '',
  'The catalog seed OVERWRITES price, stock, status and other fields of any product whose slug matches',
  'the sample catalog, and re-activates the six sample categories. ALLOW_DESTRUCTIVE_SEED must be given',
  'on the command line (a .env file is not enough). It only runs against a MongoDB on this machine',
  '(localhost / 127.0.0.1 / ::1) whose database name contains "dev", "test", "local" or "seed".',
  'Atlas and other remote databases are always refused.',
].join('\n');

/** Which seed a refusal is about: the label in the first line and the opt-in help that follows. */
export const DESTRUCTIVE_SEED = Object.freeze({ label: 'the destructive seed', help: OPT_IN_HELP });
export const CATALOG_SEED = Object.freeze({ label: 'the catalog seed', help: CATALOG_OPT_IN_HELP });

const refuse = (reason, kind = DESTRUCTIVE_SEED) => new SeedSafetyError(`Refusing to run ${kind.label}: ${reason}\n\n${kind.help}`);

/** True for localhost, a strict dotted-quad in 127.0.0.0/8, or [::1]. Hostnames are compared exactly. */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '[::1]') return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  // No leading zeros (some resolvers read 0177 as octal) and every octet 0–255.
  return m.slice(1).every((o) => (o === '0' || !o.startsWith('0')) && Number(o) <= 255);
}

/** True when the database name is clearly a development/test database. */
export function isDevDatabaseName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,63}$/.test(name)) return false;
  if (SYSTEM_DATABASES.has(name.toLowerCase())) return false;
  return name.toLowerCase().split(/[_-]+/).some((token) => DEV_DB_TOKENS.has(token));
}

/**
 * Parses and verifies MONGODB_URI. Returns { host, port, dbName } or throws SeedSafetyError.
 * A small strict parser is used instead of `new URL()` so that multi-host lists, encoded hosts and
 * userinfo tricks (`mongodb://localhost@remote/`) are handled explicitly.
 */
export function verifyLocalMongoUri(uri, kind = DESTRUCTIVE_SEED) {
  if (typeof uri !== 'string' || uri.trim() === '') {
    throw refuse('MONGODB_URI is not set.', kind);
  }
  const value = uri.trim();
  if (/^mongodb\+srv:/i.test(value)) {
    throw refuse('MONGODB_URI uses mongodb+srv:// (MongoDB Atlas / DNS seed list). Only a local mongodb:// database is allowed.', kind);
  }
  if (!value.startsWith('mongodb://')) {
    throw refuse('MONGODB_URI must start with mongodb:// and point at a local database.', kind);
  }
  const rest = value.slice('mongodb://'.length);
  // Clearer messages for the common mistakes; the anchored grammar below is what actually decides.
  const authority = rest.split(/[/?]/)[0];
  if (authority.slice(authority.lastIndexOf('@') + 1).includes(',')) {
    throw refuse('MONGODB_URI lists more than one host. Only a single local host is allowed.', kind);
  }
  const afterAuthority = rest.slice(authority.length);
  if (!afterAuthority.startsWith('/') || afterAuthority === '/' || afterAuthority.startsWith('/?')) {
    throw refuse('MONGODB_URI has no database name. Add one, e.g. /parisutra_dev.', kind);
  }

  // One anchored grammar for the whole URI. '@', ':' and '/' may appear only where the MongoDB driver's
  // parser reads them the same way (userinfo terminator, port separator, path start). Without this,
  // a URI such as mongodb://localhost/test_dev?appName=:x@remote is read by the driver as user
  // "localhost/test_dev?appName=" on host "remote". Userinfo uses RFC 3986 characters only.
  const m = URI_GRAMMAR.exec(value);
  if (!m) {
    throw refuse('MONGODB_URI cannot be verified as a single local host plus a database name (unix sockets, encoded hosts, extra "@", ":" or "/" are not allowed).', kind);
  }
  const [, , , host, portText, dbName, query = ''] = m;
  const port = portText === undefined ? 27017 : Number(portText);
  if (!isLoopbackHost(host)) {
    throw refuse('the MongoDB host is not this machine. Only localhost, 127.0.0.1 or [::1] is allowed.', kind);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw refuse('the port in MONGODB_URI is not valid.', kind);
  }
  if (!isDevDatabaseName(dbName)) {
    throw refuse('the database name must contain "dev", "test", "local" or "seed" (e.g. parisutra_dev), and must not be a MongoDB system database.', kind);
  }

  for (const pair of query.split('&').filter(Boolean)) {
    const key = pair.split('=')[0].toLowerCase();
    if (!ALLOWED_URI_OPTIONS.has(key)) {
      throw refuse(`the MONGODB_URI option "${key}" is not allowed for seeding (it could change which server is reached).`, kind);
    }
  }

  return { host, port, dbName };
}

/** Verifies the admin password without ever echoing it. */
export function verifyAdminPassword(password) {
  if (typeof password !== 'string' || password.trim() === '') {
    throw refuse('SEED_ADMIN_PASSWORD is not set. There is no default admin password; choose one for your local database.');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw refuse(`SEED_ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (PUBLISHED_DEFAULT_PASSWORDS.has(password.toLowerCase())) {
    throw refuse('SEED_ADMIN_PASSWORD is the old published default. Choose a different password.');
  }
}

/**
 * The single gate for the destructive seed. Call it before connecting to MongoDB.
 * `env` is the environment to check. The CLI passes the shell's ALLOW_DESTRUCTIVE_SEED value
 * (captured before .env files are loaded), so the opt-in can never come from a .env file.
 * Returns { uri, host, port, dbName, adminEmail, adminPassword }.
 */
export function assertDestructiveSeedAllowed(env = {}) {
  assertCommandLineOptIn(env, DESTRUCTIVE_SEED);
  verifyAdminPassword(env.SEED_ADMIN_PASSWORD);
  const target = verifyLocalMongoUri(env.MONGODB_URI);
  const adminEmail = typeof env.SEED_ADMIN_EMAIL === 'string' && env.SEED_ADMIN_EMAIL.trim()
    ? env.SEED_ADMIN_EMAIL.trim().toLowerCase()
    : 'admin@parisutra.in';
  return { uri: env.MONGODB_URI.trim(), ...target, adminEmail, adminPassword: env.SEED_ADMIN_PASSWORD };
}

/**
 * ALLOW_DESTRUCTIVE_SEED must be exactly "true". Seed CLIs pass the value captured from the shell
 * before .env is loaded (utils/seedRuntime.js), so a .env file can never supply it.
 */
export function assertCommandLineOptIn(env, kind = DESTRUCTIVE_SEED) {
  const allow = env.ALLOW_DESTRUCTIVE_SEED;
  if (allow === undefined) {
    throw refuse('ALLOW_DESTRUCTIVE_SEED is not set on the command line.', kind);
  }
  if (allow !== 'true') {
    throw refuse('ALLOW_DESTRUCTIVE_SEED must be exactly "true".', kind);
  }
}

/**
 * The gate for the catalog seed (`npm run seed:catalog`). It doesn't delete anything, but it overwrites
 * matching products and categories, so it needs the same opt-in and the same verified-local-target
 * policy as the destructive seed. It creates no users, so no admin password is required.
 * Returns { uri, host, port, dbName }.
 */
export function assertCatalogSeedAllowed(env = {}) {
  assertCommandLineOptIn(env, CATALOG_SEED);
  const target = verifyLocalMongoUri(env.MONGODB_URI, CATALOG_SEED);
  return { uri: env.MONGODB_URI.trim(), ...target };
}

/** Removes connection strings from text before it is printed (e.g. driver error messages). */
export function redactConnectionStrings(text) {
  return String(text).replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb$1://<redacted>');
}
