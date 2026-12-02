// Dossier 2.6.0: a smaller settings.json. SillyTavern writes the whole file on every settings save, and
// Dossier's share of it was about 1.2 MB (plus 470 KB left by Persona Library).
//
//  - The "already reviewed" list kept the full text of every reviewed block (420 KB). It now keeps a short
//    fingerprint of the same text (doneKey), which is all the check needs.
//  - Persona Library's own settings, already brought over into Dossier, are moved to
//    user/files/cw-persona-library-archive.json and taken out of the settings. "Bring over again" reads the
//    archive when they're gone.
//  - Version snapshots are kept in user/files/cw-personas.json only (lib/pdata.js, "the copy on disk").

import { ctx, cwSettings } from './host.js';

export const LOG = '[Dossier]';

/** cyrb53: a quick 53-bit string hash. */
function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
/** The "reviewed" mark for a block of text on a persona. */
export const doneKey = (av, text) => `#${String(av).length}:${hash(`${av}\n${text}`)}`;

/** Old entries ("avatar\ntext") become fingerprints. Returns true when something changed. */
export function migrateReviewDone() {
    const s = cwSettings(), list = s.personaReviewDone;
    if (!Array.isArray(list) || !list.some(x => typeof x === 'string' && x.includes('\n'))) return false;
    const out = new Set();
    for (const x of list) {
        if (typeof x !== 'string') continue;
        if (!x.includes('\n')) { out.add(x); continue; }
        const at = x.indexOf('\n');
        out.add(doneKey(x.slice(0, at), x.slice(at + 1)));
    }
    s.personaReviewDone = [...out];
    return true;
}

// ---------------------------------------------------------------- Persona Library's leftovers ---
export const PL_KEYS = ['personaLibrary', 'personaLibraryVariants', 'personaLibrarySections', 'personaLibraryGallery',
    'personaLibraryIncarnations', 'personaLibraryModified', 'personaManagementExtended', 'userPersonaExtended'];
const PL_FILE = 'cw-persona-library-archive.json';

async function upload(name, obj) {
    const json = JSON.stringify(obj);
    const b64 = btoa(unescape(encodeURIComponent(json)));
    const r = await fetch('/api/files/upload', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ name, data: b64 }) });
    if (!r.ok) throw new Error(`upload ${r.status}`);
}
async function download(name) {
    const r = await fetch(`/user/files/${name}`, { cache: 'no-store' });
    if (!r.ok) return null;
    return await r.json();
}

/** Persona Library's settings as they were (from the settings, else from the archive). */
export async function personaLibrarySource() {
    const E = ctx().extensionSettings || {};
    if (PL_KEYS.some(k => E[k] && Object.keys(E[k]).length)) return E;
    try { return (await download(PL_FILE))?.data || null; } catch { return null; }
}

/** Once everything is brought over: move Persona Library's settings to the archive file. Returns KB moved. */
export async function archivePersonaLibrary() {
    const s = cwSettings(), E = ctx().extensionSettings || {};
    if (!s.plImported) return 0;
    const here = PL_KEYS.filter(k => k in E);
    if (!here.length) return 0;
    const data = {};
    for (const k of here) data[k] = E[k];
    const before = JSON.stringify(data);
    // keep what an earlier archive had and these settings don't
    let old = null;
    try { old = await download(PL_FILE); } catch { /* none yet */ }
    const merged = { ...(old?.data || {}), ...data };
    await upload(PL_FILE, { dossierArchive: 1, at: Date.now(), note: 'Persona Library and Persona Management Extended settings, moved out of settings.json by Dossier 2.6.0', data: merged });
    const back = await download(PL_FILE);
    if (!back?.data || here.some(k => JSON.stringify(back.data[k]) !== JSON.stringify(data[k]))) throw new Error('the archive did not read back the same');
    for (const k of here) delete E[k];
    ctx().saveSettingsDebounced();
    return Math.round(before.length / 1024);
}
