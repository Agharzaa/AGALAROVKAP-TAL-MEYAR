/** Trial installer: installed beside Meyar, with its own data folder and no update feed. */
const pkg = require('./package.json');

module.exports = {
  ...pkg.build,
  appId: 'az.meyar.sinaq',
  productName: 'Meyar Sinaq',
  artifactName: 'Meyar-Sinaq-Setup-${version}.${ext}',
  // Apart from the ordinary installer, so the two are never mixed up or published together.
  directories: { output: 'release/sinaq' },
  extraMetadata: {
    name: 'meyar-sinaq',
    productName: 'Meyar Sinaq',
    version: `${pkg.version}-sinaq.1`,
  },
  publish: null,
};
