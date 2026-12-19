/**
 * Installs the trial build ("Meyar Sinaq") on the throwaway CI machine beside the ordinary Meyar
 * and starts it the way a user does. MEYAR_DATA_DIR is NOT set for the checks of the standard data
 * folder and of the updates; only the last, functional smoke uses it.
 *
 * It installs programs and puts a decoy into %APPDATA%\Meyar, so it refuses to run anywhere but on
 * a GitHub-hosted runner.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted')
  throw new Error('Only for a GitHub-hosted runner: it installs programs and writes to %APPDATA%.');

const NAME = 'Meyar Sinaq';
const { APPDATA, LOCALAPPDATA, RUNNER_TEMP } = process.env;
const programs = path.join(LOCALAPPDATA, 'Programs');
const trialDir = path.join(programs, NAME);
const trialExe = path.join(trialDir, `${NAME}.exe`);
const trialData = path.join(APPDATA, NAME);
const realDir = path.join(programs, 'Meyar');
const realExe = path.join(realDir, 'Meyar.exe');
const realData = path.join(APPDATA, 'Meyar');

const note = (text) => console.log(`::notice title=Meyar Sinaq::${text}`);
const clean = (extra = {}) => {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env))
    if (key.startsWith('MEYAR_') && !(key in extra)) delete env[key];
  return env;
};
/** Every file below a folder with its content's hash: equal means nothing was touched. */
const contents = (dir) =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => path.join(f.parentPath, f.name))
      .sort()
      .map((f) => [f, createHash('sha256').update(fs.readFileSync(f)).digest('hex')]),
  );
async function until(what, seconds, probe) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    const value = await probe();
    if (value) return value;
  }
  throw new Error(`Timed out after ${seconds} s: ${what}`);
}
const powershell = (code) =>
  execFileSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' }).trim();

/** Starts an installed program, waits for its window, lets `during` look at it, closes it. */
async function running(exe, env, during) {
  const app = spawn(exe, [], { env, stdio: 'ignore' });
  const exited = new Promise((resolve) => app.once('exit', resolve));
  try {
    await until(`the window of ${exe}`, 60, () => {
      assert.equal(app.exitCode, null, `${exe} stopped by itself`);
      return powershell(`(Get-Process -Id ${app.pid}).MainWindowHandle`) !== '0';
    });
    await during(app);
    assert.equal(app.exitCode, null, `${exe} stopped by itself`);
  } finally {
    // Closed as the user closes it; by force only if it does not answer.
    if (app.exitCode === null) {
      spawnSync('taskkill', ['/PID', String(app.pid)]);
      await Promise.race([exited, sleep(10_000)]);
    }
    if (app.exitCode === null) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
  }
}

/** Counts the requests a program makes to an update feed planted into its installation. */
async function askedForUpdates(dir, exe, env) {
  const asked = [];
  const feed = http.createServer((request, response) => {
    asked.push(request.url);
    response.writeHead(404).end();
  });
  await new Promise((resolve) => feed.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(
    path.join(dir, 'resources', 'app-update.yml'),
    `provider: generic\nurl: http://127.0.0.1:${feed.address().port}/\nupdaterCacheDirName: ci-feed\n`,
  );
  try {
    // The first check comes ten seconds after the start.
    await running(exe, env, () => sleep(25_000));
  } finally {
    feed.closeAllConnections();
    feed.close();
  }
  return asked;
}

// ── Before: the ordinary Meyar is installed; its data folder holds a decoy, no real books. ──
assert.ok(fs.existsSync(realExe), 'the ordinary Meyar is installed by the step before');
assert.ok(!fs.existsSync(trialDir) && !fs.existsSync(trialData), 'no trial on the machine yet');
fs.mkdirSync(path.join(realData, 'data'), { recursive: true });
const decoy = path.join(realData, 'data', 'meyar-v3.sqlite');
assert.ok(!fs.existsSync(decoy), 'no database in the standard folder of a fresh machine');
fs.writeFileSync(decoy, 'decoy: the trial build must not open this file');
const before = { program: contents(realDir), data: contents(realData) };

// ── 1. Installation address ──
const require = createRequire(path.resolve('package.json'));
const ordinary = require('./package.json').version;
const version = require('./electron-builder.sinaq.cjs').extraMetadata.version;
assert.match(version, /^\d+\.\d+\.\d+-sinaq\.\d+$/);
assert.match(ordinary, /^\d+\.\d+\.\d+$/, 'the ordinary Meyar keeps a plain version');
const setup = path.resolve('release', 'sinaq', `Meyar-Sinaq-Setup-${version}.exe`);
const installed = spawnSync(setup, ['/S'], { env: clean() });
assert.equal(installed.status, 0, `the installer ended with ${installed.status}`);
assert.ok(fs.existsSync(trialExe), `installed at ${trialExe}`);
const entries = [].concat(
  JSON.parse(
    powershell(
      `ConvertTo-Json @(Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | Where-Object DisplayName -like 'Meyar*' | Select-Object DisplayName, DisplayVersion, UninstallString)`,
    ),
  ),
);
const own = entries.filter((e) => e.UninstallString.includes(`${trialDir}\\`));
assert.equal(own.length, 1, `one uninstall entry of its own: ${JSON.stringify(entries)}`);
assert.equal(own[0].DisplayVersion, version);
assert.ok(own[0].DisplayName.startsWith(NAME), `listed as ${own[0].DisplayName}`);
assert.ok(
  entries.some((e) => e.UninstallString.includes(`${realDir}\\`) && e.DisplayVersion === ordinary),
  'the ordinary Meyar keeps its own entry and version',
);
assert.deepEqual(contents(realDir), before.program, 'the ordinary Meyar’s files are untouched');
assert.ok(!fs.existsSync(path.join(trialDir, 'resources', 'app-update.yml')), 'no update feed');
note(`Quraşdırma ünvanı: ${trialDir}; əsas Meyar-ın faylları dəyişməyib.`);

// ── 2. Standard data folder: started with no MEYAR_* variable at all ──
const database = path.join(trialData, 'data', 'meyar-v3.sqlite');
await running(trialExe, clean(), async (app) => {
  await until(`the database at ${database}`, 60, () => fs.existsSync(database));
  await sleep(3_000);
  const title = powershell(`(Get-Process -Id ${app.pid}).MainWindowTitle`);
  assert.equal(title, `${NAME} ${version}`, 'the window and the taskbar name the trial build');
});
const db = new DatabaseSync(database, { readOnly: true });
const tables = db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'`).get().n;
db.close();
assert.ok(tables > 10, `the books are created in full (${tables} tables)`);
assert.deepEqual(contents(realData), before.data, 'the ordinary data folder is untouched');
note(`Standart məlumat qovluğu: ${trialData} (${tables} cədvəl); %APPDATA%\\Meyar dəyişməyib.`);

// ── 3. Updates stay off, even with a feed beside the program ──
assert.deepEqual(await askedForUpdates(trialDir, trialExe, clean()), [], 'asks for no update');
assert.deepEqual(contents(realData), before.data, 'the ordinary data folder is still untouched');
// The same trap does catch the ordinary Meyar, so the silence above means something.
const control = await askedForUpdates(
  realDir,
  realExe,
  clean({ MEYAR_DATA_DIR: path.join(RUNNER_TEMP, 'meyar-update-control') }),
);
assert.ok(
  control.some((url) => url.includes('latest.yml')),
  `the ordinary Meyar asks the planted feed: ${JSON.stringify(control)}`,
);
note(`Yeniləmə bağlıdır: sınaq qurğusu 0 sorğu, adi Meyar (nəzarət) ${control.length} sorğu.`);

// ── 4. The installed trial works: company, cash order, trial balance, integrity ──
function smoke(exe, name) {
  const out = path.resolve('screenshots', `${name}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const run = spawnSync(exe, [], {
    env: clean({ MEYAR_DATA_DIR: path.join(RUNNER_TEMP, `${name}-smoke`), MEYAR_SMOKE: out }),
    timeout: 120_000,
  });
  assert.equal(run.status, 0, `the smoke of ${name} ended with ${run.status}`);
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.ok(
    result.company?.ok && result.trial && result.integrity && !result.error,
    JSON.stringify(result),
  );
  return result;
}
const trial = smoke(trialExe, 'meyar-sinaq');
// ── 5. Each program names itself; the ordinary one is as it was ──
assert.equal(trial.title, `${NAME} ${version}`);
assert.equal(trial.brand, `M ${NAME} ${version}`);
const real = smoke(realExe, 'meyar-adi');
assert.equal(real.title, 'Meyar');
assert.equal(real.brand, 'M Meyar');
note(`Başlıqlar: "${trial.title}"; adi proqram "${real.title}" ${ordinary}.`);
note('Quraşdırılmış sınaq proqramı açılır, uçot əməliyyatı və bütövlük yoxlaması keçir.');
