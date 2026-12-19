import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

// Run the actual main entry point in a child with in-memory Electron, filesystem and worker
// substitutes. Even the unfixed regression cannot open a window or touch a real database.
function startup(smoke: boolean, dataDir?: string, name = 'Meyar') {
  const env = { ...process.env };
  delete env.MEYAR_SMOKE;
  delete env.MEYAR_SMOKE_DVX;
  delete env.MEYAR_DATA_DIR;
  if (smoke) env.MEYAR_SMOKE = 'smoke-result.json';
  if (dataDir !== undefined) env.MEYAR_DATA_DIR = dataDir;
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
    import { registerHooks } from 'node:module';
    const state = globalThis.smokeState = {
      writes: [], workers: [], commands: [], windows: 0, locks: 0, exit: null,
      userData: 'default-data'
    };
    const mocks = {
      electron: \`
        const s = globalThis.smokeState;
        export const app = {
          getName: () => '${name}',
          setPath: (_, value) => { s.userData = value; },
          getPath: (name) => name === 'userData' ? s.userData : 'default-appdata',
          requestSingleInstanceLock: () => { s.locks++; return true; },
          whenReady: async () => {}, getVersion: () => 'test', on: () => {},
          quit: () => {}, exit: (code) => {
            s.exit = code;
            throw Object.assign(new Error('app.exit'), { code: 'TEST_APP_EXIT' });
          }
        };
        export const dialog = { showErrorBox: (_, message) => { s.error = message; } };
        export const session = { defaultSession: {
          setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}
        } };
      \`,
      'node:sqlite': \`
        export class DatabaseSync { constructor() { throw new Error('Unexpected database open'); } }
        export const backup = async () => { throw new Error('Unexpected backup'); };
      \`,
      'node:fs/promises': \`
        const s = globalThis.smokeState;
        export const mkdir = async (p) => { s.writes.push(p); };
        export const writeFile = async (p) => { s.writes.push(p); };
        export const stat = async () => { throw Object.assign(new Error(), { code: 'ENOENT' }); };
        export const readdir = async () => [];
        export const rm = async (p) => { s.writes.push(p); };
      \`,
      './ledger-client.js': \`
        export class LedgerClient {
          ready = Promise.resolve();
          constructor(_, file, readOnly = false) { globalThis.smokeState.workers.push({ file, readOnly }); }
        }
      \`,
      './window.js': \`
        export async function createMainWindow() {
          const s = globalThis.smokeState;
          s.windows++;
          return { getTitle: () => 'Meyar', webContents: {
            executeJavaScript: async (code) => {
              s.commands.push(code);
              return { ok: true, value: { id: 'synthetic-company' } };
            },
            reload: () => {}, capturePage: async () => ({ toPNG: () => Buffer.from('test') })
          } };
        }
      \`
    };
    registerHooks({
      resolve(specifier, context, next) {
        return specifier in mocks ? { url: 'mock:' + specifier, shortCircuit: true } : next(specifier, context);
      },
      load(url, context, next) {
        return url.startsWith('mock:') ? { format: 'module', source: mocks[url.slice(5)], shortCircuit: true } : next(url, context);
      }
    });
    process.on('beforeExit', () => console.log(JSON.stringify(state)));
    try {
      await import(${JSON.stringify(new URL('../../src/main/main.js', import.meta.url).href)});
    } catch (error) {
      if (error.code !== 'TEST_APP_EXIT') throw error;
    }
  `,
    ],
    { env, encoding: 'utf8', timeout: 10000 },
  );
  assert.equal(result.status, 0, result.stderr || String(result.error));
  return JSON.parse(result.stdout) as {
    writes: string[];
    workers: { file: string; readOnly: boolean }[];
    commands: string[];
    windows: number;
    locks: number;
    exit: number | null;
    error?: string;
  };
}

for (const dataDir of [undefined, '', '   ']) {
  test(`T6: smoke without an explicit nonempty data directory stops before any writes (${JSON.stringify(dataDir)})`, () => {
    const s = startup(true, dataDir);
    assert.equal(s.exit, 1);
    assert.deepEqual(s.writes, []);
    assert.deepEqual(s.workers, []);
    assert.deepEqual(s.commands, []);
    assert.equal(s.windows, 0);
    assert.equal(s.locks, 0);
  });
}

test('T6: CI smoke with an explicit data directory still starts workers and runs the smoke commands', () => {
  const dataDir = path.resolve('synthetic-smoke-data');
  const s = startup(true, dataDir);
  assert.equal(s.exit, null);
  assert.equal(s.error, undefined);
  assert.deepEqual(
    s.workers,
    [false, true].map((readOnly) => ({
      file: path.join(dataDir, 'data', 'meyar-v3.sqlite'),
      readOnly,
    })),
  );
  assert.equal(s.windows, 1);
  assert.ok(s.commands.some((code) => code.includes('company.create')));
  assert.ok(s.writes.includes('smoke-result.json'));
});

test('T6: ordinary startup without smoke keeps using the default data directory', () => {
  const s = startup(false);
  assert.equal(s.exit, null);
  assert.equal(s.error, undefined);
  assert.equal(s.windows, 1);
  assert.equal(s.workers.length, 2);
  assert.equal(
    s.workers[0]!.file,
    path.join('default-appdata', 'Meyar', 'data', 'meyar-v3.sqlite'),
  );
  assert.deepEqual(s.commands, []);
});

test('the trial build opens its own data folder, never the real one', () => {
  const s = startup(false, undefined, 'Meyar Sinaq');
  const own = path.join('default-appdata', 'Meyar Sinaq');
  assert.equal(s.error, undefined);
  assert.equal(s.workers.length, 2);
  for (const w of s.workers) assert.equal(w.file, path.join(own, 'data', 'meyar-v3.sqlite'));
  assert.deepEqual(s.writes, [path.join(own, 'data'), path.join(own, 'backups')]);
});
