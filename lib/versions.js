// 3.29: card versions. Save a character's card as a named version ("Loki – with daughter", "Loki – with
// Vicky") and switch between them. Switching writes the version into the card itself, so what you see
// in the edit screen is exactly what the AI gets, and the card always says which version it is.
//
// Stored in the card (data.extensions.yggdrasil_versions = { active, list: [{ id, label, saved, fields }] }),
// so versions travel with the card through exports and backups. SillyTavern's merge-attributes call
// replaces arrays whole, so the list is always written in full.
//
// Each chat remembers the version it was started with (or last switched to): reopening that chat switches
// the card back to it (Library → Chats follow their version). A card with changes since its version was
// saved is never switched over silently.

import { ctx, assetUrl, libRaw } from './host.js';
import { cancelDebounce } from '../../../../utils.js';
import { createOrEditCharacter, saveCharacterDebounced } from '../../../../../script.js';

const KEY = 'yggdrasil_versions';
const META = 'ygg_version';

/** The parts of a card a version holds. The name, picture, tags and creator stay the card's own. */
export const FIELDS = [
    ['description', 'Description'],
    ['first_mes', 'First message'],
    ['alternate_greetings', 'Alternate greetings'],
    ['personality', 'Personality'],
    ['scenario', 'Scenario'],
    ['mes_example', 'Example dialogue'],
    ['creator_notes', 'Creator\'s notes'],
    ['system_prompt', 'Main prompt'],
    ['post_history_instructions', 'Post-history instructions'],
    ['depth_prompt', 'Character\'s note'],
    ['world', 'Linked lorebook'],
];

const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
const lib = () => libRaw();
export const versionsOn = () => lib().versions !== false;
const uid = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A card's fields as a version stores them. */
export function readFields(ch) {
    const d = ch?.data || {}, x = d.extensions || {};
    const dp = x.depth_prompt || {};
    return {
        description: d.description ?? ch?.description ?? '',
        first_mes: d.first_mes ?? ch?.first_mes ?? '',
        alternate_greetings: Array.isArray(d.alternate_greetings) ? [...d.alternate_greetings] : [],
        personality: d.personality ?? ch?.personality ?? '',
        scenario: d.scenario ?? ch?.scenario ?? '',
        mes_example: d.mes_example ?? ch?.mes_example ?? '',
        creator_notes: d.creator_notes ?? ch?.creatorcomment ?? '',
        system_prompt: d.system_prompt ?? '',
        post_history_instructions: d.post_history_instructions ?? '',
        depth_prompt: { prompt: dp.prompt ?? '', depth: Number(dp.depth ?? 4), role: dp.role ?? 'system' },
        world: x.world ?? '',
    };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fieldText = (f, k) => k === 'alternate_greetings' ? (f[k] || []).map((g, i) => `#${i + 1}\n${g}`).join('\n\n')
    : k === 'depth_prompt' ? (f[k]?.prompt ? `${f[k].prompt}\n(depth ${f[k].depth}, ${f[k].role})` : '') : String(f[k] ?? '');
/** Which fields differ, by label. */
export function differences(a, b) {
    return FIELDS.filter(([k]) => !same(a?.[k] ?? null, b?.[k] ?? null)).map(([k, label]) => ({ key: k, label }));
}

/** The versions kept in a card, tidied. */
export function versionsOf(ch) {
    const v = ch?.data?.extensions?.[KEY];
    const list = Array.isArray(v?.list) ? v.list.filter(x => x && x.id && x.fields) : [];
    return { active: list.some(x => x.id === v?.active) ? v.active : null, list };
}
/** Label of the version the card is in, for badges ('' when it has no versions). */
export function activeLabel(ch) {
    const v = versionsOf(ch);
    return v.list.find(x => x.id === v.active)?.label || '';
}

// ---------- reading and writing the card ----------
const chidOf = avatar => ctx().characters.findIndex(c => c.avatar === avatar);
const editorShows = avatar => {
    const c = ctx();
    return c.characterId !== undefined && c.characters[c.characterId]?.avatar === avatar && !c.groupId;
};
// typing in the edit screen sets this until SillyTavern's (delayed) save has gone through
let formPending = false;
/** The card as saved on disk. If the edit screen holds it with edits still waiting to save, they're saved first. */
async function fresh(avatar) {
    if (formPending && editorShows(avatar) && ctx().menuType !== 'create') {
        formPending = false;
        cancelDebounce(saveCharacterDebounced);
        try { await createOrEditCharacter(); } catch (e) { console.warn('[Yggdrasil] could not save the edit screen first', e); }
    }
    const res = await fetch('/api/characters/get', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar_url: avatar }) });
    if (!res.ok) throw new Error(`Couldn't read the card (${res.status})`);
    return res.json();
}
async function merge(avatar, patch) {
    const res = await fetch('/api/characters/merge-attributes', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar, ...patch }) });
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `Couldn't save the card (${res.status})`);
}
const storePatch = v => ({ data: { extensions: { [KEY]: { active: v.active, list: v.list } } } });
function fieldsPatch(f) {
    return {
        description: f.description, first_mes: f.first_mes, personality: f.personality, scenario: f.scenario, mes_example: f.mes_example,
        creatorcomment: f.creator_notes,
        data: {
            description: f.description, first_mes: f.first_mes, personality: f.personality, scenario: f.scenario, mes_example: f.mes_example,
            alternate_greetings: [...(f.alternate_greetings || [])], creator_notes: f.creator_notes,
            system_prompt: f.system_prompt, post_history_instructions: f.post_history_instructions,
            extensions: { depth_prompt: { ...f.depth_prompt }, world: f.world || '' },
        },
    };
}
const deep = (a, b) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? deep(a[k], v) : v;
    return out;
};
/** After a write: reload SillyTavern's copy, refill the edit screen if it holds this card, tell everyone. */
async function after(avatar) {
    const c = ctx();
    await c.getOneCharacter(avatar);
    const chid = chidOf(avatar), ch = c.characters[chid];
    if (ch && editorShows(avatar)) fillEditor(ch);
    await c.eventSource.emit(c.eventTypes.CHARACTER_EDITED, { detail: { id: chid, character: ch } });
    paintBar();
}
/** The fields the edit screen shows, and the hidden card data it saves back (so a later save keeps the versions). */
function fillEditor(ch) {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
    const d = ch.data || {}, x = d.extensions || {};
    set('description_textarea', ch.description);
    set('firstmessage_textarea', ch.first_mes);
    set('personality_textarea', ch.personality);
    set('scenario_pole', ch.scenario);
    set('mes_example_textarea', ch.mes_example);
    set('creator_notes_textarea', d.creator_notes || ch.creatorcomment);
    set('system_prompt_textarea', d.system_prompt || '');
    set('post_history_instructions_textarea', d.post_history_instructions || '');
    set('depth_prompt_prompt', x.depth_prompt?.prompt ?? '');
    set('depth_prompt_depth', x.depth_prompt?.depth ?? 4);
    set('depth_prompt_role', x.depth_prompt?.role ?? 'system');
    set('character_world', x.world || '');
    set('character_json_data', ch.json_data);
    // token counters and auto-sizing listen for input; SillyTavern's save that follows writes the same values
    for (const id of ['description_textarea', 'firstmessage_textarea', 'personality_textarea', 'scenario_pole', 'mes_example_textarea']) {
        document.getElementById(id)?.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

// ---------- actions ----------
const toast = (msg, kind = 'success') => globalThis.toastr?.[kind]?.(msg, '', { timeOut: 3500 });
export const ask = async (title, html, buttons) => {
    const { Popup, POPUP_TYPE } = ctx();
    const p = new Popup(`<h3>${title}</h3>${html}`, POPUP_TYPE.TEXT, '', { okButton: false, cancelButton: 'Cancel', customButtons: buttons.map((t, i) => ({ text: t, result: 10 + i, classes: i === 0 ? ['lrt-ver-pop-main'] : [] })), wide: false });
    const r = await p.show();
    return typeof r === 'number' && r >= 10 ? r - 10 : -1;
};
const askLabel = async (title, value = '') => {
    const r = await ctx().Popup.show.input(title, 'A short name you\'ll recognise, like "with daughter" or "after the divorce".', value);
    const s = String(r ?? '').trim();
    return s ? s.slice(0, 80) : null;
};

/** Save the card as it is now as a new version (and make it the active one). */
export async function saveAsNew(avatar, label) {
    const ch = await fresh(avatar);
    const v = versionsOf(ch);
    label = label ?? await askLabel(`New version of ${ch.name}`, v.list.length ? '' : 'Original');
    if (!label) return false;
    const item = { id: uid(), label, saved: Date.now(), fields: readFields(ch) };
    v.list.push(item); v.active = item.id;
    await merge(avatar, storePatch(v));
    await after(avatar);
    await rememberForChat(avatar, item.id);
    toast(`Saved "${label}"`);
    return true;
}
/** Overwrite a version with the card as it is now. */
export async function updateVersion(avatar, id) {
    const ch = await fresh(avatar);
    const v = versionsOf(ch), item = v.list.find(x => x.id === id);
    if (!item) return false;
    item.fields = readFields(ch); item.saved = Date.now(); v.active = id;
    await merge(avatar, storePatch(v));
    await after(avatar);
    toast(`Updated "${item.label}"`);
    return true;
}
export async function renameVersion(avatar, id) {
    const ch = await fresh(avatar);
    const v = versionsOf(ch), item = v.list.find(x => x.id === id);
    if (!item) return false;
    const label = await askLabel('Rename version', item.label);
    if (!label || label === item.label) return false;
    item.label = label;
    await merge(avatar, storePatch(v));
    await after(avatar);
    return true;
}
export async function deleteVersion(avatar, id) {
    const ch = await fresh(avatar);
    const v = versionsOf(ch), item = v.list.find(x => x.id === id);
    if (!item) return false;
    const ok = await ctx().Popup.show.confirm(`Delete the version "${esc(item.label)}"?`, 'The card itself stays as it is; only this saved version goes.');
    if (!ok) return false;
    v.list = v.list.filter(x => x.id !== id);
    if (v.active === id) v.active = null;
    await merge(avatar, storePatch(v));
    await after(avatar);
    return true;
}
/** Put the card into a version. If the card has changes nobody saved, ask what to do with them first. */
export async function switchTo(avatar, id, { quiet = false, fromChat = false } = {}) {
    const ch = await fresh(avatar);
    const v = versionsOf(ch), target = v.list.find(x => x.id === id);
    if (!target) return false;
    const now = readFields(ch), cur = v.list.find(x => x.id === v.active);
    if (cur?.id === id && same(now, target.fields)) return true;
    const matches = v.list.find(x => same(x.fields, now));
    if (!matches) {
        if (fromChat) {   // never ask out of the blue while a chat opens
            toast(`${ch.name}'s card has changes that aren't saved to a version, so it stayed as it is. This chat uses "${target.label}"; open Versions to switch.`, 'warning');
            return false;
        }
        const diff = cur ? differences(cur.fields, now).map(d => d.label).join(', ') : '';
        const choice = await ask(`${esc(ch.name)} has unsaved changes`,
            cur ? `<p>The card was changed since "${esc(cur.label)}" was saved (${esc(diff)}). What should happen to those changes?</p>`
                : '<p>The card as it is now isn\'t saved as a version. Keep it?</p>',
            cur ? [`Update "${cur.label}"`, 'Save as a new version', 'Throw them away'] : ['Save as a new version', 'Throw it away']);
        if (choice < 0) return false;
        const act = cur ? ['update', 'new', 'drop'][choice] : ['new', 'drop'][choice];
        if (act === 'update') { cur.fields = now; cur.saved = Date.now(); }
        if (act === 'new') {
            const label = await askLabel(`Save ${ch.name} as a new version`);
            if (!label) return false;
            v.list.push({ id: uid(), label, saved: Date.now(), fields: now });
        }
    }
    v.active = id;
    await merge(avatar, deep(fieldsPatch(target.fields), storePatch(v)));
    await after(avatar);
    if (!fromChat) await rememberForChat(avatar, id);
    if (!quiet) toast(`${ch.name} is now "${target.label}"`);
    return true;
}
/** A chat open with this character takes the version just chosen. */
async function rememberForChat(avatar, id) {
    const c = ctx();
    if (c.groupId || c.characterId === undefined || c.characters[c.characterId]?.avatar !== avatar || !c.getCurrentChatId?.()) return;
    if (c.chatMetadata?.[META] === id) return;
    c.chatMetadata[META] = id;
    await c.saveMetadata?.();
}
/** Alternate Fields' saved descriptions, each turned into a version (the rest of the card as it is now). */
export async function importAlternates(avatar) {
    const ch = await fresh(avatar);
    const alts = ch.data?.extensions?.alternate_fields?.alt_descriptions || [];
    const v = versionsOf(ch), base = readFields(ch);
    let n = 0;
    if (!v.list.length) { v.list.push({ id: uid(), label: 'As it is now', saved: Date.now(), fields: base }); v.active = v.list[0].id; }
    for (const a of alts) {
        const text = typeof a === 'string' ? a : a?.content;
        if (!text || v.list.some(x => x.fields.description === text)) continue;
        v.list.push({ id: uid(), label: String((typeof a === 'object' && a?.title) || `Alternate ${n + 1}`).slice(0, 80), saved: Date.now(), fields: { ...base, description: text } });
        n++;
    }
    await merge(avatar, storePatch(v));
    await after(avatar);
    toast(n ? `Added ${n} version${n > 1 ? 's' : ''} from the alternate descriptions` : 'Nothing new to add from the alternate descriptions', n ? 'success' : 'info');
}

// ---------- the Versions window ----------
export function wordDiff(a, b) {
    const A = a.split(/(\s+)/), B = b.split(/(\s+)/);
    if (A.length * B.length > 4e6) return { a: esc(a), b: esc(b) };
    const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0, oa = '', ob = '';
    while (i < n && j < m) {
        if (A[i] === B[j]) { oa += esc(A[i]); ob += esc(B[j]); i++; j++; }
        else if (L[i + 1][j] >= L[i][j + 1]) { oa += `<del>${esc(A[i++])}</del>`; }
        else { ob += `<ins>${esc(B[j++])}</ins>`; }
    }
    while (i < n) oa += `<del>${esc(A[i++])}</del>`;
    while (j < m) ob += `<ins>${esc(B[j++])}</ins>`;
    return { a: oa, b: ob };
}
async function compare(avatar, id) {
    const ch = await fresh(avatar);
    const item = versionsOf(ch).list.find(x => x.id === id);
    if (!item) return;
    const now = readFields(ch), diffs = differences(item.fields, now);
    const body = diffs.length ? diffs.map(({ key, label }) => {
        const d = wordDiff(fieldText(item.fields, key), fieldText(now, key));
        return `<section class="lrt-ver-cmp"><h4>${esc(label)}</h4><div class="lrt-ver-cmp-cols"><div><small>${esc(item.label)}</small><div class="lrt-ver-cmp-text">${d.a || '<em>empty</em>'}</div></div><div><small>The card now</small><div class="lrt-ver-cmp-text">${d.b || '<em>empty</em>'}</div></div></div></section>`;
    }).join('') : '<p>The card matches this version exactly.</p>';
    await ctx().Popup.show.text(`"${esc(item.label)}" compared with the card`, `<div class="lrt-ver-cmpwrap">${body}</div>`, { wide: true, large: true });
}

/** The window listing a card's versions, with everything you can do to them. */
export async function openVersions(avatar) {
    ensureCss();
    const { Popup, POPUP_TYPE } = ctx();
    const box = document.createElement('div');
    box.className = 'lrt-ver';
    let busy = false;
    const paint = async () => {
        const ch = await fresh(avatar);
        const v = versionsOf(ch), now = readFields(ch);
        const cur = v.list.find(x => x.id === v.active);
        const dirty = cur && !same(cur.fields, now);
        const alts = (ch.data?.extensions?.alternate_fields?.alt_descriptions || []).filter(a => (typeof a === 'string' ? a : a?.content) && !v.list.some(x => x.fields.description === (typeof a === 'string' ? a : a.content)));
        const status = !v.list.length ? 'No versions yet. Save the card as it is now to start; then change it and save again under another name.'
            : !cur ? 'The card isn\'t in any saved version right now.'
            : dirty ? `The card is <b>${esc(cur.label)}</b>, with changes since it was saved (${esc(differences(cur.fields, now).map(d => d.label).join(', '))}).`
            : `The card is <b>${esc(cur.label)}</b>.`;
        box.innerHTML = `
          <h3>Versions of ${esc(ch.name)}</h3>
          <p class="lrt-ver-status${dirty ? ' is-dirty' : ''}">${status}</p>
          <div class="lrt-ver-new"><button type="button" class="menu_button" data-ver="new"><i class="fa-solid fa-plus"></i> Save the card as a new version</button>
            ${dirty ? `<button type="button" class="menu_button" data-ver="update" data-id="${esc(cur.id)}"><i class="fa-solid fa-floppy-disk"></i> Update "${esc(cur.label)}"</button>` : ''}</div>
          <ol class="lrt-ver-list">${v.list.map(x => {
              const isCur = x.id === v.active, diff = differences(x.fields, now);
              return `<li class="lrt-ver-item${isCur ? ' is-active' : ''}">
                <div class="lrt-ver-main">
                  <span class="lrt-ver-name"><b>${esc(x.label)}</b>${isCur ? '<span class="lrt-ver-pill">in use</span>' : ''}</span>
                  <small>saved ${new Date(x.saved).toLocaleString()} · ${diff.length ? `differs from the card in ${esc(diff.map(d => d.label).join(', '))}` : 'same as the card'}</small>
                </div>
                <div class="lrt-ver-tools">
                  ${isCur && !diff.length ? '' : `<button type="button" class="menu_button lrt-ver-use" data-ver="use" data-id="${esc(x.id)}">Use</button>`}
                  <button type="button" class="menu_button" data-ver="cmp" data-id="${esc(x.id)}" title="Compare with the card"${diff.length ? '' : ' disabled'}><i class="fa-solid fa-code-compare"></i></button>
                  <button type="button" class="menu_button" data-ver="ren" data-id="${esc(x.id)}" title="Rename"><i class="fa-solid fa-pen"></i></button>
                  <button type="button" class="menu_button" data-ver="del" data-id="${esc(x.id)}" title="Delete this version"><i class="fa-solid fa-trash-can"></i></button>
                </div></li>`;
          }).join('')}</ol>
          ${alts.length ? `<p class="lrt-ver-alt"><button type="button" class="menu_button" data-ver="alts"><i class="fa-solid fa-file-import"></i> Make versions from ${alts.length} alternate description${alts.length > 1 ? 's' : ''}</button></p>` : ''}
          <p class="lrt-ver-hint">A version holds the description, first message and alternate greetings, personality, scenario, example dialogue, creator's notes, both prompts, the character's note and the linked lorebook. The name, picture and tags stay the card's own.${lib().followChat !== false ? ' Each chat remembers its version and switches the card back when you open it.' : ''}</p>`;
    };
    box.addEventListener('click', async e => {
        const b = e.target.closest('[data-ver]');
        if (!b || busy) return;
        busy = true; box.classList.add('is-busy');
        try {
            const id = b.dataset.id;
            switch (b.dataset.ver) {
                case 'new': await saveAsNew(avatar); break;
                case 'update': await updateVersion(avatar, id); break;
                case 'use': await switchTo(avatar, id); break;
                case 'cmp': await compare(avatar, id); break;
                case 'ren': await renameVersion(avatar, id); break;
                case 'del': await deleteVersion(avatar, id); break;
                case 'alts': await importAlternates(avatar); break;
            }
            await paint();
        } catch (err) { console.error('[Yggdrasil] versions', err); toast(String(err.message || err), 'error'); }
        finally { busy = false; box.classList.remove('is-busy'); }
    });
    await paint();
    await new Popup(box, POPUP_TYPE.TEXT, '', { okButton: 'Close', wider: true, allowVerticalScrolling: true }).show();
}

// ---------- the version bar (library details and the edit screen) ----------
/** A bar showing which version the card is in, with a quick switch. */
export function barHtml(ch) {
    const v = versionsOf(ch), cur = v.list.find(x => x.id === v.active);
    const dirty = cur && !same(cur.fields, readFields(ch));
    const opts = v.list.map(x => `<option value="${esc(x.id)}"${x.id === v.active ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
    return `<div class="lrt-ver-bar${dirty ? ' is-dirty' : ''}" data-av="${esc(ch.avatar)}">
      <i class="fa-solid fa-code-branch" aria-hidden="true"></i>
      ${v.list.length ? `<select class="lrt-ver-pick" aria-label="Version">${cur ? '' : '<option value="" selected>Not a saved version</option>'}${opts}</select>`
        : '<span class="lrt-ver-none">No versions</span>'}
      ${dirty ? '<span class="lrt-ver-flag" title="Changed since this version was saved">edited</span>' : ''}
      <button type="button" class="lrt-ver-open" title="Versions">${v.list.length ? 'Versions' : 'Save a version'}</button>
    </div>`;
}
/** Wires bars inside `root` (event delegation; safe to call once per root). */
export function wireBars(root) {
    if (!root || root.dataset.lrtVerWired) return;
    root.dataset.lrtVerWired = '1';
    root.addEventListener('change', async e => {
        const sel = e.target.closest('.lrt-ver-pick'); if (!sel) return;
        const avatar = sel.closest('.lrt-ver-bar').dataset.av;
        if (!sel.value) return;
        sel.disabled = true;
        try { await switchTo(avatar, sel.value); } catch (err) { toast(String(err.message || err), 'error'); }
        finally { sel.disabled = false; paintBar(); }
    });
    root.addEventListener('click', e => {
        const b = e.target.closest('.lrt-ver-open'); if (!b) return;
        e.preventDefault(); e.stopPropagation();
        openVersions(b.closest('.lrt-ver-bar').dataset.av).then(() => paintBar());
    });
}
/** The bar on SillyTavern's edit screen, under the picture and buttons. */
function paintBar() {
    const c = ctx(), host = document.getElementById('avatar-and-name-block');
    let bar = document.getElementById('lrt-ver-editbar');
    const ch = c.characterId !== undefined && !c.groupId && c.menuType !== 'create' ? c.characters[c.characterId] : null;
    if (!versionsOn() || !host || !ch) { bar?.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'lrt-ver-editbar'; host.after(bar); wireBars(bar); }
    bar.innerHTML = barHtml(ch);
}

// ---------- chats remember their version ----------
async function onChatChanged() {
    paintBar();
    const c = ctx();
    if (!versionsOn() || lib().followChat === false || c.groupId || c.characterId === undefined || !c.getCurrentChatId?.()) return;
    const ch = c.characters[c.characterId]; if (!ch) return;
    const v = versionsOf(ch); if (!v.list.length) return;
    const want = c.chatMetadata?.[META];
    if (!want || !v.list.some(x => x.id === want)) {   // a new chat (or one whose version was deleted) takes the version the card is in
        if (v.active && (c.chat?.length ?? 0) <= 1) { c.chatMetadata[META] = v.active; await c.saveMetadata?.(); }
        return;
    }
    if (want === v.active || !v.list.some(x => x.id === want)) return;
    try { await switchTo(ch.avatar, want, { fromChat: true, quiet: true }); toast(`${ch.name}: using "${v.list.find(x => x.id === want).label}" for this chat`, 'info'); }
    catch (err) { console.warn('[Yggdrasil] chat version', err); }
}

let cssDone = false;
function ensureCss() {
    if (cssDone || document.getElementById('lrt-css-versions')) { cssDone = true; return; }
    const l = document.createElement('link');
    l.id = 'lrt-css-versions'; l.rel = 'stylesheet'; l.href = assetUrl('css/versions.css');
    document.head.append(l); cssDone = true;
}

export function initVersions() {
    const c = ctx(), ev = c.eventTypes;
    ensureCss();
    c.eventSource.on(ev.CHAT_CHANGED, onChatChanged);
    document.getElementById('form_create')?.addEventListener('input', e => { if (e.isTrusted) formPending = true; }, true);
    c.eventSource.on(ev.CHARACTER_EDITED, () => { formPending = false; });
    for (const name of ['CHARACTER_EDITOR_OPENED', 'CHARACTER_EDITED', 'CHARACTER_PAGE_LOADED', 'SETTINGS_UPDATED']) {
        if (ev[name]) c.eventSource.on(ev[name], () => queueMicrotask(paintBar));
    }
    paintBar();
}
export { paintBar as updateVersionBar };
