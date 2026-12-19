/**
 * The two programs built from this source: Meyar, and the trial build accountants test beside it
 * (electron-builder.sinaq.cjs). Wherever a program names itself, it says which one it is.
 */
export const PRODUCT_NAME = 'Meyar';
export const TRIAL_NAME = 'Meyar Sinaq';

/** A trial version reads "0.9.35-sinaq.2"; the ordinary one is never marked so. */
export const isTrialVersion = (version: string) => /-sinaq\.\d+$/.test(version);
export const productName = (version: string) =>
  isTrialVersion(version) ? TRIAL_NAME : PRODUCT_NAME;
