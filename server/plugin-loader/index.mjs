// Dossier Cards: loader. SillyTavern only starts server plugins from its plugins folder, so this file goes in
// plugins/dossier-cards/index.mjs. The plugin itself is part of Dossier: server/dossier-cards.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');   // SillyTavern's folder
const PLUGIN = path.join('Sillytavern-Character-Dossier', 'server', 'dossier-cards.mjs');

/** Dossier for all users, then for one user (data/<user>/extensions). */
function findPlugin() {
    const places = [path.join(ROOT, 'public/scripts/extensions/third-party')];
    const data = path.join(ROOT, 'data');
    if (fs.existsSync(data)) for (const user of fs.readdirSync(data)) places.push(path.join(data, user, 'extensions'));
    const found = places.map(p => path.join(p, PLUGIN)).find(p => fs.existsSync(p));
    if (!found) throw new Error('Dossier wasn\'t found, so its card search plugin can\'t start. Reinstall Dossier, or delete plugins/dossier-cards.');
    return found;
}

export const { info, init, exit } = await import(pathToFileURL(findPlugin()).href);
