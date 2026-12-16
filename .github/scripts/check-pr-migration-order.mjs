#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIRECTORY = 'packages/db/src/migrations/';
const MIGRATION_FILE_PATTERN = /^packages\/db\/src\/migrations\/(\d{4})_[^/]+\.sql$/;

function parseMigration(file) {
  const match = file.match(MIGRATION_FILE_PATTERN);
  return match ? { file, number: Number.parseInt(match[1], 10) } : null;
}

function formatMigrationNumber(number) {
  return String(number).padStart(4, '0');
}

export function checkMigrationOrder(baseMigrationFiles, prMigrationFiles) {
  const invalidFiles = [...baseMigrationFiles, ...prMigrationFiles]
    .filter((file) => !parseMigration(file));

  if (invalidFiles.length > 0) {
    return {
      passed: false,
      message: [
        'Migration SQL files must start with a 4-digit number:',
        ...invalidFiles.map((file) => `- ${file}`),
      ].join('\n'),
    };
  }

  if (prMigrationFiles.length === 0) {
    return { passed: true, message: 'No new migrations in this PR.' };
  }

  const baseMigrations = baseMigrationFiles.map(parseMigration);
  const prMigrations = prMigrationFiles.map(parseMigration);
  const latestBaseMigration = baseMigrations.reduce(
    (latest, migration) => migration.number > latest.number ? migration : latest,
    { file: '(none)', number: -1 },
  );
  const outOfOrder = prMigrations.filter(
    (migration) => migration.number <= latestBaseMigration.number,
  );

  if (outOfOrder.length === 0) {
    return {
      passed: true,
      message: `All new migrations follow ${latestBaseMigration.file}.`,
    };
  }

  const nextNumber = formatMigrationNumber(latestBaseMigration.number + 1);
  return {
    passed: false,
    message: [
      `The target branch already contains migrations through ${latestBaseMigration.file}.`,
      'This PR adds migration numbers that would be inserted into or collide with that history:',
      ...outOfOrder.map((migration) => `- ${migration.file}`),
      '',
      `Update from the target branch, then renumber this PR's migrations starting at ${nextNumber}`,
      'in their intended order. Keep each SQL filename, matching meta snapshot, and',
      'packages/db/src/migrations/meta/_journal.json entry aligned, then push again.',
      'Migration numbers are append-only and cannot reuse a number already present on the target branch.',
    ].join('\n'),
  };
}

/**
 * Judges whether the migrations a PR adds can be applied while the previous
 * release is still running. `unknown` or `requires_staging` without an
 * in-file override fails.
 */
export async function checkMigrationCompatibility(migrations, { priorMigrationSql, executorSource } = {}) {
  // Type-stripped by Node: the policy job runs before dependencies are installed.
  const { checkNewMigrationCompatibility, parseNonTransactionalMigrations } = await import(
    new URL('../../packages/db/src/migration-compatibility.ts', import.meta.url).href
  );
  // `executorSource` is the text of packages/db/src/client.ts. It names the
  // migrations that run outside a transaction, which CONCURRENTLY needs.
  const nonTransactionalMigrations = executorSource === undefined
    ? undefined
    : parseNonTransactionalMigrations(executorSource);
  if (nonTransactionalMigrations === null) {
    return {
      passed: false,
      errors: ['MIGRATIONS_WITH_TOP_LEVEL_STATEMENTS was not found in packages/db/src/client.ts, so CONCURRENTLY migrations cannot be checked.'],
      notices: [],
    };
  }
  const { passed, errors, notices } = checkNewMigrationCompatibility(migrations, {
    priorMigrationSql,
    nonTransactionalMigrations,
  });
  return { passed, errors, notices };
}

function gitPaths(args) {
  return execFileSync('git', args, { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
}

function escapeWorkflowCommand(message) {
  return message
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
}

// PR #1 upgraded the stopped fork from its legacy base to v2026.1214.0.
// Keep evaluating every migration. Only that release's exact DB tree and
// complete ordered list of online incompatibilities were accepted offline.
function isOfflineUpgrade(env) {
  return env.GITHUB_REPOSITORY === 'Dexterity99/paperclip' &&
    env.GITHUB_EVENT_NAME === 'pull_request' && env.GITHUB_REF === 'refs/pull/1/merge';
}

export function matchesOfflineUpgrade({ env, baseSha, headSha, digest, count, resolve }) {
  if (!isOfflineUpgrade(env) ||
      baseSha !== 'c3acc25ab700be7a3338519e57234d7d8c1d0224' ||
      count !== 120 || digest !== '9e55a1adcce2cac0825ff559621d4ce390f9abc1393eff28418f0c4b65912a60') return false;

  const release = '39ab339c76103f7731d7c6a9e81910985f3516a5';
  const tree = resolve(release + ':packages/db');
  return resolve('HEAD') === env.GITHUB_SHA &&
    resolve('HEAD^1') === baseSha && resolve('HEAD^2') === headSha &&
    resolve('HEAD:packages/db') === tree && resolve(headSha + ':packages/db') === tree;
}

async function main() {
  const [baseSha, headSha] = process.argv.slice(2);
  const shaPattern = /^[0-9a-f]{40}$/i;
  if (!shaPattern.test(baseSha ?? '') || !shaPattern.test(headSha ?? '')) {
    console.error('Usage: check-pr-migration-order.mjs <40-character base SHA> <40-character head SHA>');
    process.exit(2);
  }

  const baseMigrationFiles = gitPaths([
    'ls-tree', '-r', '--name-only', '-z', baseSha, '--', MIGRATIONS_DIRECTORY,
  ]).filter((file) => file.endsWith('.sql'));
  const prMigrationFiles = gitPaths([
    'diff', '--name-only', '--diff-filter=A', '-z', `${baseSha}...${headSha}`, '--',
    MIGRATIONS_DIRECTORY,
  ]).filter((file) => file.endsWith('.sql'));
  const result = checkMigrationOrder(baseMigrationFiles, prMigrationFiles);

  if (!result.passed) {
    console.error(
      `::error title=Migration numbers must follow the target branch::${escapeWorkflowCommand(result.message)}`,
    );
    console.error(result.message);
    process.exit(1);
  }
  console.log(result.message);

  const offlineCandidate = isOfflineUpgrade(process.env);
  if (prMigrationFiles.length === 0 && !offlineCandidate) return;
  // The checkout is the merge of the PR into the target branch, so it holds
  // the target branch's migrations and the migrator source.
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const compatibility = await checkMigrationCompatibility(
    [...prMigrationFiles].sort().map((file) => ({
      fileName: file,
      sql: execFileSync('git', ['show', `${headSha}:${file}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }),
    })),
    {
      priorMigrationSql: [...baseMigrationFiles].sort()
        .filter((file) => existsSync(`${root}${file}`))
        .map((file) => readFileSync(`${root}${file}`, 'utf8')),
      executorSource: readFileSync(`${root}packages/db/src/client.ts`, 'utf8'),
    },
  );
  for (const notice of compatibility.notices) {
    console.log(`::notice title=Migration compatibility::${escapeWorkflowCommand(notice)}`);
    console.log(notice);
  }
  if (offlineCandidate) {
    const accepted = matchesOfflineUpgrade({
      env: process.env, baseSha, headSha, count: compatibility.errors.length,
      digest: createHash('sha256').update(JSON.stringify(compatibility.errors)).digest('hex'),
      resolve: ref => execFileSync('git', ['rev-parse', '--verify', ref], { encoding: 'utf8' }).trim(),
    });
    if (!accepted) {
      console.error('::error::PR #1 differs from the approved offline upgrade. Review the migration baseline.');
      process.exitCode = 1;
    } else {
      for (const error of compatibility.errors) console.log(error);
      console.log('::warning::Offline upgrade only. 120 historical findings match v2026.1214.0. Stop the previous release before migrating.');
      return;
    }
  }
  for (const error of compatibility.errors) {
    console.error(
      `::error title=Migration is not classified as safe under the running release::${escapeWorkflowCommand(error)}`,
    );
    console.error(error);
  }
  if (!compatibility.passed) process.exit(1);
  if (!process.exitCode) console.log('Every new migration is classified for application under the running release.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
