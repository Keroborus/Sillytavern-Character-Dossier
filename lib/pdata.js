// Character Workspace 2.2.0: personas. The data side: sections, versions and incarnations, tags and favourites.
//
// A persona is SillyTavern's own: its name in power_user.personas, its description, position, depth, role,
// lorebook and title in power_user.persona_descriptions. What the AI gets is always that saved description, as
// plain text: nothing is added while a reply is written.
//
// What this extension keeps, per persona, in extension_settings.CharacterWorkspace.personas[avatar]:
//   tags: [names], fav: bool
//   sections: { core, list: [{ id, title, enabled, collapsed, fields: [{ id, label, value }] | null, content }] }
//       only for writing: they are joined into the description as "[Title: Label: value …]" when saved
//   identity: the identity in use ('main' or an incarnation's id)
//   identities: { main: { name }, <id>: { name } }   an incarnation is another identity: its own name and picture
//   versions: { active, list: [{ id, identity, label, tag, saved, snap }] }
//       snap = { description, position, depth, role, lorebook, title, sections }
//   gallery: { <identity>: { folder, current, original, order } }   (lib/pgallery.js)
// Section templates: extension_settings.CharacterWorkspace.personaTemplates = { custom, edited, hidden }.
// Chats remember their version in chat_metadata.cw_persona_ver = { <avatar>: <version id> }.
// A copy of all this is kept in user/files/cw-personas.json, so a stale tab saving old settings can't lose it.
// 2.6.0: the versions' snapshots (snap) are kept in that file only: in memory they are hidden properties, so
// SillyTavern's settings.json doesn't carry them (about 650 KB). cwSettings().personaSnapsInFile marks this.

import { ctx, cwSettings } from './host.js';
import { saveSettingsDebounced, saveSettings, setUserName } from '../../../../../script.js';
import { user_avatar, setPersonaDescription, getUserAvatars } from '../../../../personas.js';
import { power_user } from '../../../../power-user.js';

export const LOG = '[Dossier]';
export const META = 'cw_persona_ver';
export const MAIN = 'main';
const FILE = 'cw-personas.json';
export const POSITIONS = [[0, 'In the story string / prompt manager'], [2, 'Top of the author\'s note'], [3, 'Bottom of the author\'s note'], [4, 'In chat, at a depth'], [9, 'Not sent']];
export const ROLES = [[0, 'System'], [1, 'User'], [2, 'Assistant']];
export const DEFAULT_DEPTH = 2;

export const uid = (p = 'p') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
export const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export const toast = (msg, kind = 'success', title = 'Personas') => globalThis.toastr?.[kind]?.(msg, title, { timeOut: kind === 'error' ? 8000 : 3500 });

/* ------------------------------------------------------------------ the store */

export function store() { const s = cwSettings(); s.personas ??= {}; return s.personas; }
/** A persona's record, if it has one (looking doesn't create one). */
export const rec = av => store()[av] || null;
export function ensure(av) {
    const s = store();
    s[av] ??= {};
    const r = s[av];
    r.tags ??= [];
    r.identities ??= { [MAIN]: { name: power_user.personas?.[av] || '' } };
    r.identity ??= MAIN;
    r.versions ??= { active: null, list: [] };
    return r;
}
/** Something changed: save SillyTavern's settings soon and refresh the copy on disk. */
export function touch() {
    cwSettings().personasAt = Date.now();
    if (cwSettings().personaSnapsInFile) hideSnaps();
    saveSettingsDebounced();
    scheduleMirror();
}

/* ------------------------------------------------------------------ SillyTavern's persona */

export const personaName = av => power_user.personas?.[av] ?? '';
/** A persona by its avatar file, or by name (case and accents ignored). */
export function findPersonaByName(name) {
    const all = power_user.personas || {};
    if (Object.prototype.hasOwnProperty.call(all, name)) return name;
    const norm = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    return Object.keys(all).find(av => norm(all[av]) === norm(name)) || null;
}
export const exists = av => Object.prototype.hasOwnProperty.call(power_user.personas || {}, av);
export const activeAvatar = () => user_avatar;
export const isActive = av => av && av === user_avatar;
export function descOf(av, create = false) {
    let d = power_user.persona_descriptions?.[av];
    if (!d && create) {
        power_user.persona_descriptions ??= {};
        d = power_user.persona_descriptions[av] = { description: '', position: 0, depth: DEFAULT_DEPTH, role: 0, lorebook: '', connections: [], title: '' };
    }
    return d || null;
}

/* ------------------------------------------------------------------ sections */

export const BUILTIN_TEMPLATES = [
    { name: 'Common Characteristics', fields: ['Name', 'Species', 'Nationality', 'Sex', 'Gender', 'Age', 'Birthdate', 'Languages'] },
    { name: 'Appearance Overview', fields: ['Eyes', 'Hair', 'Height', 'Weight', 'Skin Tone', 'Tattoos', 'Physique', 'Birthmarks', 'Detailed Appearance'] },
    { name: 'Mentality', fields: ['Intelligence', 'Personality', 'Sexuality', 'Notable Habits', 'Personal Motto', 'Quirks', 'Voice', 'Speech', 'Fears', 'Desires', 'Likes', 'Dislikes'] },
    { name: 'Character Lore', fields: ['Background', 'Education', 'Career/Job', 'Reputation', 'Goals', 'Motivations', 'Secrets', 'Titles', 'Epithets', 'Nicknames'] },
    { name: 'Beliefs & Values', fields: ['Ethics', 'Morals', 'Worldview', 'Spirituality', 'Superstitions', 'Religion/Faith', 'Political Ideology', 'Cultural Traditions', 'Personal Principles', 'Personal Philosophy'] },
    { name: 'Character Statistics', fields: ['Skills', 'Talents', 'Powers', 'Special Traits', 'Drawbacks', 'Weaknesses'] },
    { name: 'Equipment Statistics', fields: ['Clothing', 'Artifacts', 'Weapons', 'Miscellaneous Items'] },
    { name: 'Social Relationships', fields: ['Family', 'Children', 'Spouse', 'Marital Status', 'Romantically Involved', 'Friends', 'Allies', 'Enemies'] },
    { name: 'Lewd Info', fields: ['Virginity', 'Fetishes', 'Sex Experience', 'Lewdity/Promiscuity', 'Pectoral Size', 'Breast Size', 'Pussy', 'Ass', 'Penis Size (Flaccid)', 'Penis Size (Erect)', 'Semen Production', 'Squirt Production'] },
];

/** "Label: value" lines of a section's filled-in fields. */
export function fieldsText(fields) {
    return (fields || []).filter(f => String(f.value ?? '').trim()).map(f => `${f.label}: ${String(f.value).trim()}`).join('\n');
}
export const sectionText = s => (Array.isArray(s.fields) ? fieldsText(s.fields) : String(s.content ?? ''));
/** The description the AI gets: the main text, then every switched-on section as "[Title: text]". */
export function compose(sec) {
    if (!sec) return '';
    const parts = [String(sec.core ?? '').trim()];
    for (const s of sec.list || []) {
        const t = sectionText(s).trim();
        if (s.enabled === false || !t) continue;
        parts.push(`[${s.title || 'Section'}: ${t}]`);
    }
    return parts.filter(Boolean).join('\n\n');
}
/** Tidy sections (ids on everything, content kept in step with the fields). */
export function normSections(sec) {
    if (!sec || typeof sec !== 'object') return null;
    const list = (Array.isArray(sec.list) ? sec.list : Array.isArray(sec.sections) ? sec.sections : []).filter(Boolean).map(s => {
        const fields = Array.isArray(s.fields) ? s.fields.map(f => ({ id: f.id || uid('f'), label: String(f.label ?? ''), value: String(f.value ?? '') })) : null;
        return { id: s.id || uid('s'), title: String(s.title ?? ''), enabled: s.enabled !== false, collapsed: !!s.collapsed, fields, content: fields ? fieldsText(fields) : String(s.content ?? '') };
    });
    return { core: String(sec.core ?? ''), list };
}
/** A persona's sections, or null when it is written as one block of text. */
export function sectionsOf(av) { return normSections(rec(av)?.sections); }

/* ------------------------------------------------------------------ templates */

function tplStore() {
    const s = cwSettings();
    s.personaTemplates ??= { custom: [], edited: {}, hidden: [] };
    const t = s.personaTemplates;
    t.custom ??= []; t.edited ??= {}; t.hidden ??= [];
    return t;
}
const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
export function templates() {
    const t = tplStore();
    const out = BUILTIN_TEMPLATES.map(b => ({ name: b.name, fields: Array.isArray(t.edited[b.name]) ? t.edited[b.name] : b.fields, builtin: true, edited: Array.isArray(t.edited[b.name]) }));
    for (const c of t.custom) if (c?.name && Array.isArray(c.fields)) out.push({ name: c.name, fields: c.fields, builtin: false });
    return out.filter(x => !t.hidden.some(h => sameName(h, x.name)));
}
/** Save a section's title and field names as a template (or update the one with that name). */
export function saveTemplate(title, labels) {
    const name = String(title || '').trim();
    labels = [...new Set((labels || []).map(l => String(l || '').trim()).filter(Boolean))];
    if (!name || !labels.length) return false;
    const t = tplStore();
    t.hidden = t.hidden.filter(h => !sameName(h, name));
    const b = BUILTIN_TEMPLATES.find(x => sameName(x.name, name));
    if (b) { if (same(b.fields, labels)) delete t.edited[b.name]; else t.edited[b.name] = labels; }
    else {
        const i = t.custom.findIndex(c => sameName(c.name, name));
        if (i >= 0) t.custom[i] = { name: t.custom[i].name, fields: labels }; else t.custom.push({ name, fields: labels });
    }
    touch();
    return true;
}
export function removeTemplate(name) {
    const t = tplStore();
    const i = t.custom.findIndex(c => sameName(c.name, name));
    if (i >= 0) t.custom.splice(i, 1);
    else if (BUILTIN_TEMPLATES.some(b => sameName(b.name, name))) { delete t.edited[name]; if (!t.hidden.some(h => sameName(h, name))) t.hidden.push(name); }
    touch();
}
export function restoreBuiltins() { const t = tplStore(); t.hidden = []; t.edited = {}; touch(); }
export function newSection(tplName) {
    const tpl = tplName && templates().find(x => sameName(x.name, tplName));
    if (!tpl) return { id: uid('s'), title: 'Custom', enabled: true, collapsed: false, fields: null, content: '' };
    const fields = tpl.fields.map(label => ({ id: uid('f'), label, value: '' }));
    return { id: uid('s'), title: tpl.name, enabled: true, collapsed: false, fields, content: '' };
}

/* ------------------------------------------------------------------ the persona as it is now */

/** Everything a version holds, read from what is saved now. */
export function snapshot(av) {
    const d = descOf(av) || {};
    return {
        description: String(d.description ?? ''),
        position: Number(d.position ?? 0),
        depth: Number(d.depth ?? DEFAULT_DEPTH),
        role: Number(d.role ?? 0),
        lorebook: String(d.lorebook ?? ''),
        title: String(d.title ?? ''),
        sections: sectionsOf(av),
    };
}
/** Two states are the same version when the AI would get the same thing (sections are only for writing). */
export const SNAP_KEYS = ['description', 'position', 'depth', 'role', 'lorebook', 'title'];
export const SNAP_LABELS = { description: 'Description', position: 'Position', depth: 'Depth', role: 'Role', lorebook: 'Lorebook', title: 'Title' };
export function differences(a, b) {
    const out = SNAP_KEYS.filter(k => !same(a?.[k], b?.[k])).map(k => SNAP_LABELS[k]);
    if (!out.length && !same(a?.sections ?? null, b?.sections ?? null) && (a?.sections || b?.sections)) out.push('Sections layout');
    return out;
}
export const sameSnap = (a, b) => SNAP_KEYS.every(k => same(a?.[k], b?.[k]));

/**
 * Write a state into the persona: SillyTavern's description fields (and the live copy when the persona is in use),
 * and the sections. Saves soon; call saveAndCheck() to save now and make sure it took.
 */
export function applySnap(av, snap) {
    const d = descOf(av, true);
    const description = snap.sections ? compose(snap.sections) : String(snap.description ?? '');
    d.description = description;
    d.position = Number(snap.position ?? 0);
    d.depth = Number(snap.depth ?? DEFAULT_DEPTH);
    d.role = Number(snap.role ?? 0);
    d.lorebook = String(snap.lorebook ?? '');
    d.title = String(snap.title ?? '');
    const r = ensure(av);
    if (snap.sections) r.sections = normSections(snap.sections); else delete r.sections;
    if (isActive(av)) {
        power_user.persona_description = d.description;
        power_user.persona_description_position = d.position;
        power_user.persona_description_depth = d.depth;
        power_user.persona_description_role = d.role;
        power_user.persona_description_lorebook = d.lorebook;
        try { setPersonaDescription(); } catch (e) { console.warn(LOG, 'could not refresh the persona panel', e); }
    }
    touch();
    const ev = ctx().eventTypes?.PERSONA_UPDATED;
    if (ev) ctx().eventSource.emit(ev, av);
    return description;
}

/** Save SillyTavern's settings now, then read them back from the server to make sure the persona took. */
export async function saveAndCheck(av) {
    await saveSettings();
    const want = descOf(av)?.description ?? '';
    try {
        const res = await fetch('/api/settings/get', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({}), cache: 'no-cache' });
        if (!res.ok) return { ok: false, why: `the server answered ${res.status}` };
        const data = await res.json();
        const saved = JSON.parse(data.settings || '{}');
        const got = saved?.power_user?.persona_descriptions?.[av]?.description;
        if (got !== want) return { ok: false, why: 'the saved settings hold a different description' };
        const mine = saved?.extension_settings?.CharacterWorkspace?.personas?.[av];
        const sec = rec(av)?.sections;
        if (sec && !same(normSections(mine?.sections), normSections(sec))) return { ok: false, why: 'the sections did not save' };
        return { ok: true };
    } catch (e) {
        return { ok: false, why: String(e?.message || e) };
    }
}

/** Rename a persona (and the identity it is in). */
export function setName(av, name) {
    name = String(name || '').trim();
    if (!name || !exists(av)) return false;
    const old = power_user.personas[av];
    power_user.personas[av] = name;
    const r = ensure(av);
    r.identities[r.identity] ??= {};
    r.identities[r.identity].name = name;
    if (isActive(av)) { try { setUserName(name, { toastPersonaNameChange: false }); } catch { /* old version */ } }
    touch();
    const ev = ctx().eventTypes?.PERSONA_RENAMED;
    if (ev && old !== name) ctx().eventSource.emit(ev, { avatarId: av, oldName: old, newName: name });
    refreshNativeList(av);
    return true;
}
export function refreshNativeList(av) {
    try { getUserAvatars(true, av); } catch { /* panel not there yet */ }
}

/* ------------------------------------------------------------------ versions and incarnations */

export function versionsOf(av) {
    const r = rec(av);
    const list = Array.isArray(r?.versions?.list) ? r.versions.list.filter(x => x?.id && x.snap) : [];
    return { active: list.some(x => x.id === r?.versions?.active) ? r.versions.active : null, list };
}
export const identityOf = (av, id) => rec(av)?.identities?.[id] || null;
export function identityName(av, id) { return identityOf(av, id)?.name || (id === MAIN ? personaName(av) : 'Incarnation'); }
export const currentIdentity = av => rec(av)?.identity || MAIN;
export function identities(av) {
    const r = rec(av);
    const ids = Object.keys(r?.identities || { [MAIN]: {} });
    return [MAIN, ...ids.filter(i => i !== MAIN)];
}
/** The version the persona is in, and whether it has changed since that version was saved. */
export function versionState(av) {
    const v = versionsOf(av), now = snapshot(av);
    const cur = v.list.find(x => x.id === v.active) || null;
    return { ...v, cur, now, dirty: !!cur && !sameSnap(cur.snap, now), matches: v.list.find(x => x.identity === currentIdentity(av) && sameSnap(x.snap, now)) || null };
}
/** Label for badges: "Label" or "Incarnation · Label". */
export function versionLabel(av, x) {
    if (!x) return '';
    return x.identity && x.identity !== MAIN ? `${identityName(av, x.identity)} · ${x.label}` : x.label;
}

/**
 * Add a version (and switch to it). kind 'version' stays in the identity in use; 'incarnation' makes a new identity
 * with its own name. from: 'current' (the persona as it is now), 'blank', or { avatar } (another persona's text).
 */
export async function addVersion(av, { kind = 'version', label, tag = '', from = 'current', name } = {}) {
    const r = ensure(av);
    const v = r.versions;
    // the persona's state before the first version becomes "Original", so nothing is lost
    if (!v.list.length) {
        v.list.push({ id: uid('v'), identity: r.identity, label: 'Original', tag: '', saved: Date.now(), snap: snapshot(av) });
        v.active = v.list[0].id;
    }
    let snap;
    if (from === 'blank') snap = { description: '', position: 0, depth: DEFAULT_DEPTH, role: 0, lorebook: '', title: '', sections: null };
    else if (from && typeof from === 'object' && from.avatar) snap = snapshot(from.avatar);
    else snap = snapshot(av);
    let identity = r.identity;
    if (kind === 'incarnation') {
        identity = uid('i');
        r.identities[identity] = { name: String(name || label || 'New incarnation').trim() };
    }
    const item = { id: uid('v'), identity, label: String(label || (kind === 'incarnation' ? 'Original' : 'New version')).trim().slice(0, 80), tag: String(tag || '').trim().slice(0, 40), saved: Date.now(), snap: clone(snap) };
    v.list.push(item);
    touch();
    await switchTo(av, item.id, { force: true, quiet: true, copyPictureFrom: kind === 'incarnation' ? (from?.avatar || av) : null });
    return item;
}
/** Add a saved version without switching to it (the import uses this). The state now becomes "Original" first. */
export function addVersionSnap(av, { label, tag = '', snap }) {
    const r = ensure(av), v = r.versions;
    if (!v.list.length) {
        v.list.push({ id: uid('v'), identity: r.identity, label: 'Original', tag: '', saved: Date.now(), snap: snapshot(av) });
        v.active = v.list[0].id;
    }
    const item = { id: uid('v'), identity: r.identity, label: String(label || 'Version').trim().slice(0, 80), tag: String(tag || '').trim().slice(0, 40), saved: Date.now(), snap: clone(snap) };
    v.list.push(item);
    touch();
    return item;
}
export function updateVersion(av, id) {
    const v = ensure(av).versions, x = v.list.find(y => y.id === id);
    if (!x) return false;
    x.snap = snapshot(av); x.saved = Date.now(); v.active = id;
    touch();
    return true;
}
export function editVersion(av, id, patch) {
    const x = ensure(av).versions.list.find(y => y.id === id);
    if (!x) return false;
    if (patch.label != null) x.label = String(patch.label).trim().slice(0, 80) || x.label;
    if (patch.tag != null) x.tag = String(patch.tag).trim().slice(0, 40);
    touch();
    return true;
}
export function renameIdentity(av, id, name) {
    const r = ensure(av);
    name = String(name || '').trim();
    if (!name || !r.identities[id]) return false;
    r.identities[id].name = name;
    if (r.identity === id) setName(av, name); else touch();
    return true;
}
export function deleteVersion(av, id) {
    const r = ensure(av), v = r.versions;
    const x = v.list.find(y => y.id === id);
    if (!x) return false;
    v.list = v.list.filter(y => y.id !== id);
    if (v.active === id) v.active = null;
    // an incarnation with no versions left goes too (unless it is the one in use)
    if (x.identity !== MAIN && x.identity !== r.identity && !v.list.some(y => y.identity === x.identity)) delete r.identities[x.identity];
    touch();
    return true;
}

let hooks = { picture: null };
/** pgallery.js plugs in here, so switching identity changes the picture without a circular import. */
export function setHooks(h) { hooks = { ...hooks, ...h }; }

/**
 * Put the persona into a version. When what is saved now isn't in any version, asks first (or, opened from a chat,
 * leaves it and says so). Changing identity also changes the name and the picture.
 */
export async function switchTo(av, id, { quiet = false, fromChat = false, force = false, ask, copyPictureFrom = null } = {}) {
    const r = ensure(av), v = r.versions;
    const target = v.list.find(x => x.id === id);
    if (!target) return false;
    const st = versionState(av);
    if (!force && st.cur?.id === id && !st.dirty && r.identity === target.identity) return true;
    if (!force && !st.matches) {
        if (fromChat) { toast(`${personaName(av)} has changes that aren't saved to a version, so it stayed as it is. This chat uses "${versionLabel(av, target)}".`, 'warning'); return false; }
        const choice = ask ? await ask(st) : 'drop';
        if (!choice || choice === 'cancel') return false;
        if (choice === 'update' && st.cur) { st.cur.snap = st.now; st.cur.saved = Date.now(); }
        if (choice && typeof choice === 'object' && choice.label) v.list.splice(v.list.indexOf(target), 0, { id: uid('v'), identity: r.identity, label: choice.label, tag: '', saved: Date.now(), snap: st.now });
    }
    const leaving = r.identity;
    applySnap(av, target.snap);
    v.active = id;
    r.identities[target.identity] ??= { name: identityName(av, target.identity) };
    r.identities[target.identity].last = id;
    if (target.identity !== leaving) {
        r.identity = target.identity;
        const nm = identityName(av, target.identity);
        if (nm && nm !== personaName(av)) setName(av, nm);
        try { await hooks.picture?.(av, leaving, target.identity, { copyFrom: copyPictureFrom }); }
        catch (e) { console.error(LOG, e); toast(`The picture could not be changed: ${e.message || e}`, 'warning'); }
    }
    touch();
    if (!fromChat) await rememberForChat(av, id);
    if (!quiet) toast(`${personaName(av)} is now "${versionLabel(av, target)}"`);
    return true;
}

/** A chat open with this persona takes the version just chosen. */
export async function rememberForChat(av, id) {
    const c = ctx();
    if (!c.getCurrentChatId?.() || !isActive(av)) return;
    const m = c.chatMetadata;
    if (!m) return;
    m[META] ??= {};
    if (m[META][av] === id) return;
    m[META][av] = id;
    await c.saveMetadata?.();
}

/* ------------------------------------------------------------------ tags and favourites */

export const tagsOf = av => [...(rec(av)?.tags || [])];
export function allTags() {
    const n = new Map();
    for (const [av, r] of Object.entries(store())) if (exists(av)) for (const t of r.tags || []) n.set(t, (n.get(t) || 0) + 1);
    return [...n.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
}
export function setTags(av, tags) {
    const r = ensure(av);
    r.tags = [...new Set((tags || []).map(t => String(t || '').trim()).filter(Boolean))];
    touch();
}
export const isFav = av => !!rec(av)?.fav;
export function setFav(av, on) { ensure(av).fav = !!on; touch(); }

/* ------------------------------------------------------------------ the Library's records */

const dateOf = v => { const n = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(n) ? n : 0; };
/**
 * The Library's cards: one per persona, and (2.2.2) one more for each incarnation, so an incarnation shows in the
 * list on its own. Each card has key "<avatar>|<identity>". The card of the identity not in use shows what that
 * identity had when it was last used (its latest version), not what the persona holds now.
 */
export function records() {
    const out = [];
    for (const [av, name] of Object.entries(power_user.personas || {})) {
        const d = descOf(av) || {}, r = rec(av), vs = versionsOf(av);
        const sec = sectionsOf(av);
        const ids = identities(av), here = currentIdentity(av);
        const names = ids.map(i => (i === here ? String(name || '') : identityName(av, i)));
        const shared = [...(r?.tags || []), ...names, ...vs.list.map(x => `${versionLabel(av, x)} ${x.tag || ''}`)];
        for (const idn of ids) {
            const isHere = idn === here;
            const mine = vs.list.filter(x => (x.identity || MAIN) === idn);
            const last = isHere ? vs.list.find(x => x.id === vs.active) : lastVersionOf(av, idn);
            const snap = isHere ? null : last?.snap;
            const nm = isHere ? String(name || '') : identityName(av, idn);
            const text = isHere ? String(d.description || '') : String(snap?.description || '');
            const secs = isHere ? sec : normSections(snap?.sections);
            out.push({
                key: `${av}|${idn}`, avatar: av, identity: idn, isInc: idn !== MAIN, current: isHere, mainName: identityName(av, MAIN),
                name: nm, title: String((isHere ? d.title : snap?.title) || ''), description: text, lorebook: String((isHere ? d.lorebook : snap?.lorebook) || ''),
                tags: [...(r?.tags || [])], fav: !!r?.fav, used: dateOf(d.date_last_used),
                connections: (d.connections || []).filter(x => x?.type === 'character').length,
                verCount: mine.length, verLabel: last ? last.label : '', incCount: ids.length - 1, active: isActive(av) && isHere,
                hay: [nm, (isHere ? d.title : snap?.title), text, ...shared, ...(secs?.list || []).map(s => `${s.title} ${sectionText(s)}`)].join('\n').toLowerCase(),
            });
        }
    }
    return out;
}
/** The version an identity was last in (else its newest). */
export function lastVersionOf(av, idn) {
    const vs = versionsOf(av), mine = vs.list.filter(x => (x.identity || MAIN) === idn);
    const want = rec(av)?.identities?.[idn]?.last;
    return mine.find(x => x.id === want) || [...mine].sort((a, b) => (b.saved || 0) - (a.saved || 0))[0] || null;
}
/** Put the persona into another identity (its last version). */
export async function switchToIdentity(av, idn, opts = {}) {
    const v = lastVersionOf(av, idn);
    if (!v) return false;
    return switchTo(av, v.id, opts);
}

/* ------------------------------------------------------------------ the copy on disk */

// 2.6.0: snapshots in the file only
let snapsReady = false;   // the snapshots are in memory (from the settings or the file): only then is the file written
const SNAPS = 'personaSnapsInFile';
/** Make every version's snap a hidden property: JSON (the settings save) skips it, everything else sees it. */
export function hideSnaps() {
    for (const r of Object.values(store())) {
        for (const x of r?.versions?.list || []) {
            if (x && Object.prototype.propertyIsEnumerable.call(x, 'snap')) {
                const v = x.snap;
                Object.defineProperty(x, 'snap', { value: v, writable: true, enumerable: false, configurable: true });
            }
        }
    }
}
/** The personas with their snapshots, for the file. */
function withSnaps(personas) {
    const out = JSON.parse(JSON.stringify(personas || {}));
    for (const [av, r] of Object.entries(personas || {})) {
        const src = r?.versions?.list || [], dst = out[av]?.versions?.list || [];
        dst.forEach((x, i) => { if (x && src[i]?.snap !== undefined) x.snap = src[i].snap; });
    }
    return out;
}
let mirrorTimer = 0;
function scheduleMirror() { clearTimeout(mirrorTimer); mirrorTimer = setTimeout(() => { writeMirror().catch(e => console.warn(LOG, 'persona backup', e)); }, 1500); }
function payload() { const s = cwSettings(); return { at: s.personasAt || Date.now(), personas: withSnaps(s.personas), personaTemplates: s.personaTemplates || null }; }
async function upload(name, json) {
    const b64 = btoa(unescape(encodeURIComponent(json)));
    const r = await fetch('/api/files/upload', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ name, data: b64 }) });
    if (!r.ok) throw new Error(`upload ${r.status}`);
}
async function writeMirror() {
    // never write the file without the snapshots it holds
    if (cwSettings()[SNAPS] && !snapsReady) return;
    // 2.6.0: once a day, the file as it was is kept as cw-personas.previous.json
    const day = new Date().toDateString();
    let last = '';
    try { last = localStorage.getItem('cw-personas-prev-day') || ''; } catch { /* private mode */ }
    if (last !== day) {
        try {
            const res = await fetch(`/user/files/${FILE}`, { cache: 'no-store' });
            if (res.ok) { await upload('cw-personas.previous.json', await res.text()); try { localStorage.setItem('cw-personas-prev-day', day); } catch { /* fine */ } }
        } catch { /* no file yet */ }
    }
    await upload(FILE, JSON.stringify(payload()));
}
/** A copy of one persona's record, snapshots included (clone() would drop the hidden ones). */
export const cloneRec = r => (r == null ? r : withSnaps({ x: r }).x);
/** Count of versions that have a snapshot. */
const snapCount = personas => Object.values(personas || {}).reduce((n, r) => n + (r?.versions?.list || []).filter(x => x?.snap).length, 0);
/**
 * 2.6.0, at start-up after restoreFromMirror: fill in the snapshots from the file (settings without them), or move
 * them out of the settings the first time (only once the file is checked to hold every one of them).
 */
async function settleSnaps(data) {
    const s = cwSettings();
    if (s[SNAPS]) {
        if (!data?.personas) {
            console.warn(LOG, `${FILE} could not be read: persona versions are not loaded, and the file is left alone.`);
            toast('The persona versions file (cw-personas.json) could not be read, so versions are hidden for now. Nothing was changed. Reload to try again.', 'warning');
            return;
        }
        let missing = 0;
        for (const [av, r] of Object.entries(store())) {
            const fileList = data.personas[av]?.versions?.list || [];
            for (const x of r?.versions?.list || []) {
                if (!x || x.snap) continue;
                const f = fileList.find(y => y?.id === x.id);
                if (f?.snap) x.snap = f.snap; else missing++;
            }
        }
        hideSnaps();
        snapsReady = true;
        if (missing) console.warn(LOG, `${missing} persona version(s) have no snapshot in ${FILE}.`);
        return;
    }
    // first time: the file must hold every snapshot before they leave the settings
    snapsReady = true;
    const want = snapCount(store());
    if (!want) { s[SNAPS] = true; hideSnaps(); saveSettingsDebounced(); return; }
    try {
        await writeMirror();
        const back = await (await fetch(`/user/files/${FILE}`, { cache: 'no-store' })).json();
        const ok = Object.entries(store()).every(([av, r]) => (r?.versions?.list || []).every(x => !x?.snap
            || same(back?.personas?.[av]?.versions?.list?.find(y => y?.id === x.id)?.snap, x.snap)));
        if (!ok) throw new Error('the file did not read back the same');
        s[SNAPS] = true;
        hideSnaps();
        saveSettingsDebounced();
        console.log(LOG, `${want} persona version snapshots now live in ${FILE} only`);
    } catch (e) { console.warn(LOG, 'snapshots stay in the settings for now', e); }
}

/**
 * At start-up: if the copy on disk is newer than the settings (an old tab saved over them), put it back.
 * Returns the number of personas restored.
 */
export async function restoreFromMirror() {
    const s = cwSettings();
    let data = null;
    try {
        const res = await fetch(`/user/files/${FILE}`, { cache: 'no-store' });
        if (res.ok) data = await res.json();
    } catch { /* no copy yet */ }
    let restored = 0;
    if (data?.personas && (data.at || 0) > (s.personasAt || 0)) {
        s.personas = data.personas;   // the file's copy comes with its snapshots
        if (data.personaTemplates) s.personaTemplates = data.personaTemplates;
        s.personasAt = data.at;
        saveSettingsDebounced();
        restored = Object.keys(data.personas).length;
    }
    await settleSnaps(data);
    if (!restored && snapsReady && (!data?.personas || (s.personasAt || 0) > (data.at || 0))) scheduleMirror();
    return restored;
}
