/**
 * Shared runtime for the seed scripts (seed.js, seedCatalog.js), so the safety-critical steps exist only once:
 *
 *   - connectToVerifiedTarget(): connects to the URI the gate already verified, with directConnection, and
 *     re-checks the server actually reached before the caller deletes or writes anything.
 *   - runSeedCli(): when the file is executed (not imported), reads ALLOW_DESTRUCTIVE_SEED from the shell
 *     BEFORE loading .env, so the opt-in can never come from a .env file. It then runs the seed, maps
 *     refusals to exit code 2, and redacts connection strings from any other error.
 *
 * The checks themselves live in seedSafety.js (pure, no imports).
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { DESTRUCTIVE_SEED, SeedSafetyError, isLoopbackHost, redactConnectionStrings } from './seedSafety.js';

/**
 * Opens a connection to the verified target only. directConnection stops replica-set discovery from moving
 * the connection to other (possibly remote) members. Afterwards the server actually reached is checked
 * again, before the caller touches any data.
 */
export async function connectToVerifiedTarget({ uri, dbName }, kind = DESTRUCTIVE_SEED) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, directConnection: true });
  const { name, host } = mongoose.connection;
  if (name !== dbName || !isLoopbackHost(host === '::1' ? '[::1]' : host)) {
    await mongoose.disconnect();
    throw new SeedSafetyError(`Refusing to run ${kind.label}: the connected server is not the verified local database.`);
  }
  return { name, host };
}

/** True when `metaUrl` is the program being run (`node src/x.js`), not a module being imported. */
export function isMainModule(metaUrl) {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

/**
 * CLI wrapper. Does nothing unless `metaUrl` is the executed file. `run` receives { env }, where
 * ALLOW_DESTRUCTIVE_SEED is the shell's value only (a .env file can't supply it).
 */
export async function runSeedCli(metaUrl, run) {
  if (!isMainModule(metaUrl)) return;
  const shellOptIn = process.env.ALLOW_DESTRUCTIVE_SEED;
  const dotenv = await import('dotenv');
  (dotenv.default ?? dotenv).config();
  const env = { ...process.env, ALLOW_DESTRUCTIVE_SEED: shellOptIn };
  try {
    await run({ env });
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    if (err instanceof SeedSafetyError) {
      console.error(err.message);
      process.exit(2);
    }
    console.error(`Seed failed: ${redactConnectionStrings(err?.stack || err)}`);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
}
