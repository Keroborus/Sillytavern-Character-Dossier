// Character Workspace: the character's picture gallery (1.2.0).
//
// The pictures live in SillyTavern's own gallery folder for the character (user/images/<folder>/), the folder
// SillyTavern's Gallery extension and image generation already use, so they show up there too. The folder is the
// Gallery's override for this card if it has one, otherwise the character's name; the first time the workspace
// writes to it, the name is pinned as the override so a rename doesn't lose the pictures.
//
// The card's picture is changed with SillyTavern's /api/characters/edit-avatar, which reads the card's data from
// disk and writes it back around the new image: the card's text is never touched. Before the first change, the
// picture the card had is copied into the gallery (as a plain PNG, without the card data) and marked "Original".
//
// Per card, in extension_settings.CharacterWorkspace.gallery[avatar]: { current, original, order } (file names).

import { pictureChanged, keptOriginal, moveFocus } from './lib/focus.js';

const IMAGE_FORMATS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const AVATAR_SAFE = ['png', 'jpg', 'jpeg'];

let A = null;     // { ctx, settings, saveSettings }
let queue = Promise.resolve();
const lists = new Map();     // avatar -> ordered file names (last listing)

export function initGallery(api) { A = api; }

/** One gallery job at a time, so two quick clicks can't race each other. */
function enqueue(fn) {
    const next = queue.catch(() => {}).then(fn);
    queue = next;
    return next;
}

function store() { const s = A.settings(); s.gallery ??= {}; return s.gallery; }
const EMPTY = () => ({ current: null, original: null, order: [] });
/** A card's record, if it has one (2.0.0: reading no longer creates one, so browsing doesn't fill the settings). */
export function recordFor(avatar) {
    const r = store()[avatar];
    if (r) { r.order ??= []; return r; }
    return EMPTY();
}
/** A card's record, made if missing: only when something is written. */
function ensureRecord(avatar) {
    const s = store();
    s[avatar] ??= EMPTY();
    s[avatar].order ??= [];
    return s[avatar];
}
/** Records left empty by 1.2.0–1.4.0 (made just by looking at a card) are dropped. */
export function pruneRecords() {
    const s = store();
    let n = 0;
    for (const [k, r] of Object.entries(s)) {
        if (!r || (!r.current && !r.original && !(r.order?.length) && !r.pendingCrop)) { delete s[k]; n++; }
    }
    if (n) A.saveSettings();
    return n;
}
export function moveRecord(oldAvatar, newAvatar) {
    moveFocus('c', oldAvatar, newAvatar);
    const s = store();
    if (s[oldAvatar] && !s[newAvatar]) { s[newAvatar] = s[oldAvatar]; delete s[oldAvatar]; A.saveSettings(); }
}

/** The same rules as the server's sanitize-filename, so the folder in a URL matches the folder on disk. */
function sanitize(name) {
    return String(name ?? '')
        .replace(/[/?<>\\:*|"]/g, '')
        .replace(/[\u0000-\u001f\u0080-\u009f]/g, '')
        .replace(/^\.+$/, '')
        .replace(/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i, '')
        .replace(/[. ]+$/, '')
        .slice(0, 255);
}

export function folderFor(ch) {
    const g = A.ctx().extensionSettings?.gallery;
    return g?.folders?.[ch.avatar] || ch.name;
}
function pinFolder(ch) {
    const es = A.ctx().extensionSettings;
    es.gallery ??= {};
    es.gallery.folders ??= {};
    if (!es.gallery.folders[ch.avatar]) { es.gallery.folders[ch.avatar] = ch.name; A.saveSettings(); }
}

export function imageUrl(ch, file) {
    return `user/images/${encodeURIComponent(sanitize(folderFor(ch)))}/${encodeURIComponent(file)}`;
}
const imagePath = (ch, file) => `user/images/${sanitize(folderFor(ch))}/${file}`;

function jsonHeaders() { return A.ctx().getRequestHeaders(); }
function formHeaders() { const h = { ...A.ctx().getRequestHeaders() }; delete h['Content-Type']; delete h['content-type']; return h; }

/** The card's pictures, in the saved order (new files at the end). Cached per card until the next change. */
export async function listPictures(ch, { fresh = false } = {}) {
    if (!fresh && lists.has(ch.avatar)) return lists.get(ch.avatar);
    const res = await fetch('/api/images/list', {
        method: 'POST', headers: jsonHeaders(),
        body: JSON.stringify({ folder: folderFor(ch), sortField: 'date', sortOrder: 'asc' }),
    });
    if (!res.ok) throw new Error(`Could not list the pictures (${res.status})`);
    const files = (await res.json()).filter(f => IMAGE_FORMATS.includes(String(f).split('.').pop().toLowerCase()));
    const rec = recordFor(ch.avatar);
    const known = rec.order.filter(f => files.includes(f));
    const ordered = [...known, ...files.filter(f => !known.includes(f))];
    if (rec.current && !files.includes(rec.current)) rec.current = null;
    if (rec.original && !files.includes(rec.original)) rec.original = null;
    lists.set(ch.avatar, ordered);
    return ordered;
}
export const cachedPictures = avatar => lists.get(avatar) ?? null;

function saveOrder(ch, order) {
    const rec = ensureRecord(ch.avatar);
    rec.order = [...order];
    lists.set(ch.avatar, [...order]);
    A.saveSettings();
}

/* ---------- image helpers ---------- */

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
        r.onerror = () => reject(new Error('Could not read the image'));
        r.readAsDataURL(blob);
    });
}
function extOf(blob, name = '') {
    const fromType = (blob.type || '').split('/')[1]?.split('+')[0]?.toLowerCase();
    const fromName = (String(name).match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
    const ext = [fromType, fromName].find(e => e && IMAGE_FORMATS.includes(e));
    return ext === 'jpeg' ? 'jpg' : ext ?? null;
}
/** Redraws an image as a plain PNG (drops anything embedded in the file, such as a card's data). */
async function toPng(blob) {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close?.();
    return await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not convert the image'))), 'image/png'));
}

async function uploadBlob(ch, blob, { name = '', base } = {}) {
    let out = blob, ext = extOf(blob, name);
    if (!ext) { out = await toPng(blob); ext = 'png'; }
    pinFolder(ch);
    const res = await fetch('/api/images/upload', {
        method: 'POST', headers: jsonHeaders(), cache: 'no-cache',
        body: JSON.stringify({
            image: await blobToBase64(out), format: ext, ch_name: folderFor(ch),
            filename: base ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        }),
    });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    const path = (await res.json())?.path;
    if (!path) throw new Error('The upload returned no file');
    return String(path).split('/').pop();
}

/* ---------- actions ---------- */

/** Add image files to the gallery. Returns the new file names. */
export function addPictures(ch, files) {
    return enqueue(async () => {
        const order = [...await listPictures(ch)];
        const added = [];
        for (const f of files) {
            if (!(f instanceof Blob) || !(f.type || '').startsWith('image/')) continue;
            added.push(await uploadBlob(ch, f, { name: f.name }));
        }
        saveOrder(ch, [...order, ...added]);
        return added;
    });
}

/** Copy the card's current picture into the gallery once, as "Original", before it is first replaced. */
async function keepOriginal(ch) {
    const rec = ensureRecord(ch.avatar);
    if (rec.original || rec.current) return;
    const res = await fetch(`characters/${encodeURIComponent(ch.avatar)}`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Could not read the current picture (${res.status})`);
    const png = await toPng(await res.blob());
    const name = await uploadBlob(ch, png, { base: `original-${Date.now()}` });
    rec.original = name;
    rec.current = name;
    keptOriginal('c', ch.avatar, name);
    saveOrder(ch, [name, ...(await listPictures(ch)).filter(f => f !== name)]);
}

/** Refresh every copy of the card's picture on the page (as SillyTavern does after a new picture). */
async function bustPicture(ch) {
    const c = A.ctx();
    const thumb = c.getThumbnailUrl('avatar', ch.avatar);
    await Promise.allSettled([
        fetch(thumb, { cache: 'reload' }),
        fetch(`characters/${encodeURIComponent(ch.avatar)}`, { cache: 'reload' }),
    ]);
    let imgs = [];
    try { imgs = document.querySelectorAll(`img[src^="${thumb.replace(/"/g, '\\"')}"]`); } catch { /* odd file name */ }
    for (const img of imgs) {
        const src = img.src; img.src = ''; img.src = src;
    }
    const prev = document.getElementById('avatar_load_preview');
    if (prev) prev.src = `${thumb}&t=${Date.now()}`;
}

/** Make a gallery picture the card's picture, as it is (no crop). */
export function usePicture(ch, file, { beforeSave } = {}) {
    return enqueue(async () => {
        await beforeSave?.();
        await keepOriginal(ch);
        const res0 = await fetch(imageUrl(ch, file), { cache: 'no-cache' });
        if (!res0.ok) throw new Error(`Could not read ${file} (${res0.status})`);
        let blob = await res0.blob();
        if (!AVATAR_SAFE.includes(extOf(blob, file) ?? '')) blob = await toPng(blob);
        const form = new FormData();
        form.append('avatar', new File([blob], blob.type === 'image/jpeg' ? 'avatar.jpg' : 'avatar.png', { type: blob.type || 'image/png' }));
        form.append('avatar_url', ch.avatar);
        const res = await fetch('/api/characters/edit-avatar', { method: 'POST', headers: formHeaders(), body: form, cache: 'no-cache' });
        if (!res.ok) throw new Error(`The picture could not be changed (${res.status})`);
        const rec = ensureRecord(ch.avatar);
        rec.current = file;
        A.saveSettings();
        pictureChanged('c', ch.avatar, file);
        await bustPicture(ch);
    });
}

/** Hand a gallery picture to SillyTavern's own picture input, so its crop pop-up runs and the card saves with it. */
export function cropAndUse(ch, file, { beforeSave } = {}) {
    return enqueue(async () => {
        await beforeSave?.();
        await keepOriginal(ch);
        const res = await fetch(imageUrl(ch, file), { cache: 'no-cache' });
        if (!res.ok) throw new Error(`Could not read ${file} (${res.status})`);
        let blob = await res.blob();
        if (!AVATAR_SAFE.includes(extOf(blob, file) ?? '')) blob = await toPng(blob);
        const input = document.getElementById('add_avatar_button');
        if (!input) throw new Error('SillyTavern\'s picture input is missing');
        const dt = new DataTransfer();
        dt.items.add(new File([blob], blob.type === 'image/jpeg' ? 'avatar.jpg' : 'avatar.png', { type: blob.type || 'image/png' }));
        input.files = dt.files;
        const rec = ensureRecord(ch.avatar);
        rec.pendingCrop = file;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        watchCrop(rec, file);
    });
}
/** If the crop pop-up is cancelled, nothing is saved: forget the pending crop once the pop-up has closed. */
function watchCrop(rec, file) {
    const started = Date.now();
    let seenDialog = false;
    const timer = setInterval(() => {
        const open = !!document.querySelector('dialog[open]');
        if (open) seenDialog = true;
        const gone = (seenDialog && !open) || (!seenDialog && Date.now() - started > 4000) || Date.now() - started > 10 * 60 * 1000;
        if (!gone) return;
        clearInterval(timer);
        // the save after "Crop" takes a moment; settlePendingCrop() clears it first if it went through
        setTimeout(() => { if (rec.pendingCrop === file) { delete rec.pendingCrop; } }, 5000);
    }, 300);
}

/** After SillyTavern saved the card: a pending crop of a gallery picture becomes the current one. */
export function settlePendingCrop(ch) {
    const rec = store()[ch.avatar];
    if (!rec?.pendingCrop) return false;
    rec.current = rec.pendingCrop;
    pictureChanged('c', ch.avatar, rec.current, true);
    delete rec.pendingCrop;
    A.saveSettings();
    return true;
}

export function deletePicture(ch, file) {
    return enqueue(async () => {
        const res = await fetch('/api/images/delete', { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ path: imagePath(ch, file) }) });
        if (!res.ok && res.status !== 404) throw new Error(`Could not delete ${file} (${res.status})`);
        const rec = ensureRecord(ch.avatar);
        if (rec.current === file) rec.current = null;
        if (rec.original === file) rec.original = null;
        saveOrder(ch, (await listPictures(ch)).filter(f => f !== file));
    });
}

export function movePicture(ch, file, by) {
    const order = [...(lists.get(ch.avatar) ?? [])];
    const i = order.indexOf(file), j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    saveOrder(ch, order);
}

/** The next or previous picture after the current one (for the ‹ › on the portrait). */
export function neighbour(ch, by) {
    const order = lists.get(ch.avatar) ?? [];
    if (!order.length) return null;
    const cur = recordFor(ch.avatar).current;
    const i = order.indexOf(cur);
    if (i < 0) return by > 0 ? order[0] : order[order.length - 1];
    return order[(i + by + order.length) % order.length];
}
