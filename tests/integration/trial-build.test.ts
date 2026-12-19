import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isTrialVersion, productName, TRIAL_NAME } from '../../src/contracts/edition.js';

const load = createRequire(path.resolve('package.json'));
interface Build {
  appId: string;
  productName: string;
  artifactName: string;
  publish: unknown;
}
const pkg = load('./package.json') as { version: string; productName: string; build: Build };
const trial = load('./electron-builder.sinaq.cjs') as Build & {
  extraMetadata: { name: string; productName: string; version: string };
};

test('the trial build has a name and a version of its own, and no update feed', () => {
  assert.equal(trial.productName, TRIAL_NAME);
  assert.equal(trial.extraMetadata.productName, TRIAL_NAME);
  assert.match(trial.extraMetadata.version, /^\d+\.\d+\.\d+-sinaq\.\d+$/);
  assert.ok(trial.extraMetadata.version.startsWith(`${pkg.version}-sinaq.`));
  assert.notEqual(trial.extraMetadata.version, `${pkg.version}-sinaq.1`, 'already handed out');
  assert.equal(productName(trial.extraMetadata.version), TRIAL_NAME);
  assert.notEqual(trial.appId, pkg.build.appId);
  assert.equal(trial.publish, null);
});

test('the ordinary Meyar keeps its name and a plain version', () => {
  assert.equal(pkg.productName, 'Meyar');
  assert.equal(pkg.build.productName, 'Meyar');
  assert.equal(pkg.build.appId, 'az.meyar.app');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(isTrialVersion(pkg.version), false);
  assert.equal(productName(pkg.version), 'Meyar');
});
