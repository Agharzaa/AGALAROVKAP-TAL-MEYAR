import { app } from 'electron';
import { PRODUCT_NAME, TRIAL_NAME } from '../contracts/edition.js';

/**
 * The trial build (npm run dist:sinaq) is installed beside Meyar under its own name: it has its
 * own data folder and never updates itself, so it can neither open nor upgrade the real books.
 */
export const isTrial = app.getName() === TRIAL_NAME;
/** What the program calls itself: in its window's title, its dialogs and its data folder. */
export const APP_NAME = isTrial ? TRIAL_NAME : PRODUCT_NAME;
