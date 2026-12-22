// Character Workspace 2.2.0: a persona's pictures, in its own folder in SillyTavern's image folder,
// user/images/<folder>/, so the Gallery extension sees them too. The folder is fixed the first time a picture is
// written to it, so renaming never loses the pictures.
// 3.0.0: incarnations are gone (every persona has the one gallery, "main"). A version can wear a picture of its own
// (versions[].picture); gallery.main.base is the usual picture, worn by the versions without one.
//
// The persona's picture is SillyTavern's own file (User Avatars/<avatar>). Using a gallery picture uploads it over
// that file with /api/avatars/upload (overwrite_name), as SillyTavern's own "change picture" does. Before the first
// change the picture the persona had is copied into the gallery and marked "Original".
//
// Per identity, in personas[avatar].gallery[identity] = { folder, current, original, order }.

import { ctx } from './host.js';
import { ensure, rec, touch, MAIN, setHooks, LOG, versionsOf, foldIncarnations } from './pdata.js';
import { pictureChanged, keptOriginal } from './focus.js';
import { getUserAvatars } from '../../../../personas.js';

const IMAGE_FORMATS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const lists = new Map();      // `${avatar}|${identity}` -> ordered file names
let queue = Promise.resolve();
let stamp = Date.now();
const enqueue = fn => { const next = queue.catch(() => {}).then(fn); queue = next; return next; };
const key = (av, id) => `${av}|${id}`;

/** The persona's own picture, as the page shows it (with a stamp after a change, so it isn't cached). */
export const avatarUrl = av => `User Avatars/${encodeURIComponent(av)}?v=${stamp}`;
export const thumbUrl = av => `${ctx().getThumbnailUrl('persona', av)}&v=${stamp}`;

function sanitize(name) {
    return String(name ?? '').replace(/[/?<>\\:*|"]/g, '').replace(/[\u0000-\u001f\u0080-\u009f]/g, '').replace(/^\.+$/, '')
        .replace(/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i, '').replace(/[. ]+$/, '').slice(0, 255);
}
const EMPTY = () => ({ folder: '', current: null, original: null, order: [] });
export function galRec(av, id = MAIN) {
    const g = rec(av)?.gallery?.[id];
    if (g) { g.order ??= []; return g; }
    return EMPTY();
}
function ensureGal(av, id) {
    const r = ensure(av);
    r.gallery ??= {};
    r.gallery[id] ??= EMPTY();
    r.gallery[id].order ??= [];
    return r.gallery[id];
}
export function folderFor(av, id = MAIN) {
    const g = rec(av)?.gallery?.[id];
    if (g?.folder) return g.folder;
    const base = String(av).replace(/\.[a-z0-9]+$/i, '');
    return sanitize(id === MAIN ? `persona-${base}` : `persona-${base}-${id}`);
}
function pin(av, id) { const g = ensureGal(av, id); if (!g.folder) { g.folder = folderFor(av, id); touch(); } return g; }
export const imageUrl = (av, id, file) => `user/images/${encodeURIComponent(sanitize(folderFor(av, id)))}/${encodeURIComponent(file)}`;
const imagePath = (av, id, file) => `user/images/${sanitize(folderFor(av, id))}/${file}`;
const jsonHeaders = () => ctx().getRequestHeaders();
const formHeaders = () => { const h = { ...ctx().getRequestHeaders() }; delete h['Content-Type']; delete h['content-type']; return h; };

/** The identity's pictures, in the saved order (new files at the end). */
export async function listPictures(av, id = MAIN, { fresh = false } = {}) {
    const k = key(av, id);
    if (!fresh && lists.has(k)) return lists.get(k);
    const res = await fetch('/api/images/list', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ folder: folderFor(av, id), sortField: 'date', sortOrder: 'asc' }) });
    if (!res.ok) throw new Error(`Could not list the pictures (${res.status})`);
    const files = (await res.json()).filter(f => IMAGE_FORMATS.includes(String(f).split('.').pop().toLowerCase()));
    const g = galRec(av, id);
    const known = g.order.filter(f => files.includes(f));
    const ordered = [...known, ...files.filter(f => !known.includes(f))];
    if (g.current && !files.includes(g.current)) g.current = null;
    if (g.original && !files.includes(g.original)) g.original = null;
    lists.set(k, ordered);
    return ordered;
}
export const cachedPictures = (av, id = MAIN) => lists.get(key(av, id)) ?? null;
function saveOrder(av, id, order) { const g = ensureGal(av, id); g.order = [...order]; lists.set(key(av, id), [...order]); touch(); }

/* ---------- image helpers ---------- */
function blobToBase64(blob) {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] ?? ''); r.onerror = () => reject(new Error('Could not read the image')); r.readAsDataURL(blob); });
}
const blobToDataUrl = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(blob); });
function extOf(blob, name = '') {
    const fromType = (blob.type || '').split('/')[1]?.split('+')[0]?.toLowerCase();
    const fromName = (String(name).match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
    const ext = [fromType, fromName].find(e => e && IMAGE_FORMATS.includes(e));
    return ext === 'jpeg' ? 'jpg' : ext ?? null;
}
async function toPng(blob) {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close?.();
    return await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not convert the image'))), 'image/png'));
}
async function uploadBlob(av, id, blob, { name = '', base } = {}) {
    let out = blob, ext = extOf(blob, name);
    if (!ext) { out = await toPng(blob); ext = 'png'; }
    pin(av, id);
    const res = await fetch('/api/images/upload', {
        method: 'POST', headers: jsonHeaders(), cache: 'no-cache',
        body: JSON.stringify({ image: await blobToBase64(out), format: ext, ch_name: folderFor(av, id), filename: base ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }),
    });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    const path = (await res.json())?.path;
    if (!path) throw new Error('The upload returned no file');
    return String(path).split('/').pop();
}
async function fetchBlob(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Could not read the picture (${res.status})`);
    return res.blob();
}

/** Put a picture over the persona's own file, optionally cropped. */
async function setAvatar(av, blob, crop) {
    if (!['png', 'jpg'].includes(extOf(blob) ?? '')) blob = await toPng(blob);
    const form = new FormData();
    form.append('avatar', new File([blob], blob.type === 'image/jpeg' ? 'avatar.jpg' : 'avatar.png', { type: blob.type || 'image/png' }));
    form.append('overwrite_name', av);
    const url = crop ? `/api/avatars/upload?crop=${encodeURIComponent(JSON.stringify(crop))}` : '/api/avatars/upload';
    const res = await fetch(url, { method: 'POST', headers: formHeaders(), body: form, cache: 'no-cache' });
    if (!res.ok) throw new Error(`The picture could not be changed (${res.status})`);
    await bust(av);
}
/** Refresh every copy of the persona's picture on the page. */
async function bust(av) {
    stamp = Date.now();
    const c = ctx();
    await Promise.allSettled([fetch(`User Avatars/${encodeURIComponent(av)}`, { cache: 'reload' }), fetch(c.getThumbnailUrl('persona', av), { cache: 'reload' })]);
    for (const img of document.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (src.includes(encodeURIComponent(av)) || src.includes(av)) { const s = img.src; img.src = ''; img.src = s.includes('?') ? s.replace(/([?&])v=\d+/, `$1v=${stamp}`) : s; }
    }
    try { getUserAvatars(true, av); } catch { /* panel not ready */ }
    document.dispatchEvent(new CustomEvent('cw-persona-picture', { detail: { avatar: av } }));
}

/* ---------- actions ---------- */

export function addPictures(av, id, files) {
    return enqueue(async () => {
        const order = [...await listPictures(av, id)];
        const added = [];
        for (const f of files) if (f instanceof Blob && (f.type || '').startsWith('image/')) added.push(await uploadBlob(av, id, f, { name: f.name }));
        saveOrder(av, id, [...order, ...added]);
        return added;
    });
}

/** The persona's picture now, copied once into the identity's gallery as "Original". */
async function keepOriginal(av, id, sourceAvatar = av) {
    const g = ensureGal(av, id);
    if (g.original || g.current) return g.current;
    const png = await toPng(await fetchBlob(`User Avatars/${encodeURIComponent(sourceAvatar)}`));
    const name = await uploadBlob(av, id, png, { base: `original-${Date.now()}` });
    g.original = name; g.current = name;
    if (sourceAvatar === av) keptOriginal('p', av, name);
    saveOrder(av, id, [name, ...(await listPictures(av, id, { fresh: true })).filter(f => f !== name)]);
    return name;
}

/** Make a gallery picture the identity's picture (and the persona's, when that identity is in use). */
export function usePicture(av, id, file, { crop = false } = {}) {
    return enqueue(async () => {
        const inUse = (rec(av)?.identity || MAIN) === id;
        if (inUse) await keepOriginal(av, id);
        let cropData = null;
        if (crop) {
            const { Popup, POPUP_TYPE } = ctx();
            const dlg = new Popup('Set the crop position of the picture', POPUP_TYPE.CROP, '', { cropImage: await blobToDataUrl(await fetchBlob(imageUrl(av, id, file))) });
            if (!await dlg.show()) return false;
            cropData = dlg.cropData ?? null;
        }
        if (inUse) await setAvatar(av, await fetchBlob(imageUrl(av, id, file)), cropData);
        if (inUse) pictureChanged('p', av, file, crop);
        const g = ensureGal(av, id);
        g.current = file;
        // 3.0.0: the version in use keeps it when it wears a picture of its own; otherwise it is the usual picture
        const vs = versionsOf(av), cur = vs.list.find(x => x.id === vs.active);
        if (cur?.picture) cur.picture = file; else g.base = file;
        touch();
        return true;
    });
}

/** Upload a new picture from the computer and use it (with SillyTavern's crop window). */
export function uploadAndUse(av, id, file) {
    return enqueue(async () => {
        const name = await uploadBlob(av, id, file, { name: file.name });
        saveOrder(av, id, [...await listPictures(av, id, { fresh: true })]);
        return name;
    }).then(name => usePicture(av, id, name, { crop: true }));
}

export function deletePicture(av, id, file) {
    return enqueue(async () => {
        const res = await fetch('/api/images/delete', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ path: imagePath(av, id, file) }) });
        if (!res.ok && res.status !== 404) throw new Error(`Could not delete ${file} (${res.status})`);
        const g = ensureGal(av, id);
        if (g.current === file) g.current = null;
        if (g.original === file) g.original = null;
        if (g.base === file) delete g.base;
        for (const x of versionsOf(av).list) if (x.picture === file) delete x.picture;
        saveOrder(av, id, (await listPictures(av, id, { fresh: true })).filter(f => f !== file));
    });
}
export function movePicture(av, id, file, by) {
    const order = [...(lists.get(key(av, id)) ?? [])];
    const i = order.indexOf(file), j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    saveOrder(av, id, order);
}
export function neighbour(av, id, by) {
    const order = lists.get(key(av, id)) ?? [];
    if (!order.length) return null;
    const i = order.indexOf(galRec(av, id).current);
    if (i < 0) return by > 0 ? order[0] : order[order.length - 1];
    return order[(i + by + order.length) % order.length];
}

/**
 * 3.0.0: a version is put on: it wears its own picture, or the usual one (gallery.base). When the persona wasn't
 * wearing a version's own picture, the picture it has now is the usual one, so that is noted first.
 */
async function wearPicture(av, file, { leavingOwn = false } = {}) {
    if (!file && !leavingOwn && !galRec(av, MAIN).base) return;   // nothing to change: no picture of its own, none to go back to
    await enqueue(async () => {
        const g = ensureGal(av, MAIN);
        await keepOriginal(av, MAIN);
        if (!leavingOwn && g.current) g.base = g.current;
        const want = file || g.base;
        if (!want || want === g.current) { touch(); return; }
        await setAvatar(av, await fetchBlob(imageUrl(av, MAIN, want)));
        g.current = want;
        pictureChanged('p', av, want);
        touch();
    });
}
/** 3.0.0, folding an incarnation: a copy of one of its pictures goes into the persona's own gallery. Returns its name. */
async function copyIntoMain(av, fromId, file) {
    const blob = await fetchBlob(imageUrl(av, fromId, file));
    const name = await uploadBlob(av, MAIN, blob, { name: file, base: `${String(file).replace(/\.[a-z0-9]+$/i, '')}-folded` });
    lists.delete(key(av, MAIN));
    return name;
}
/** At start-up: fold any incarnations into versions (once; a persona without any is left alone). */
export async function foldOldIncarnations() { return enqueue(() => foldIncarnations((av, id, f) => copyIntoMain(av, id, f))); }
export function initPersonaGallery() { setHooks({ picture: wearPicture }); }

/** For the import from Persona Library: an existing folder (and order) becomes the persona's gallery. */
export function adoptFolder(av, id, folder, { order = [], current = null } = {}) {
    const g = ensureGal(av, id);
    g.folder = folder;
    g.order = order;
    if (current) { g.current = current; g.original ??= current; }
    lists.delete(key(av, id));
    touch();
}
export function forgetLists(av) { for (const k of [...lists.keys()]) if (k.startsWith(`${av}|`)) lists.delete(k); }
export function currentStamp() { return stamp; }
export { LOG };
