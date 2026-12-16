import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Directory that contains package.json for the API workspace. */
export const apiRoot = path.resolve(here, '..');

/** Repository root, whether this file is running from src or dist. */
export const repoRoot = path.resolve(apiRoot, '../..');
