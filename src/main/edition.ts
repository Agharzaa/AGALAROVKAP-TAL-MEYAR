import { app } from 'electron';

/**
 * The trial build (npm run dist:sinaq) is installed beside Meyar under its own name: it has its
 * own data folder and never updates itself, so it can neither open nor upgrade the real books.
 */
export const TRIAL_NAME = 'Meyar Sinaq';
export const isTrial = app.getName() === TRIAL_NAME;
