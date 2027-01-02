// 3.3.0: Quick edit: change a character's card without opening it, so the chat you're in stays put.
// It saves straight to the card file (SillyTavern's /api/characters/merge-attributes), then refreshes
// SillyTavern's character list. The character whose chat is open is edited in the full editor instead,
// because SillyTavern's own form holds that one and would write its copy back over ours.

import { ctx, assetUrl } from './host.js';
import { addTag, removeTag } from './libactions.js';
import { ALT_FIELDS, AltRow, readAlternates, alternatesPatch, openAlternates } from './altfields.js';

const ID = 'cw-quick';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const toast = (m, t = 'info') => toastr[t](m, 'Quick edit');

const TEXT = [
    ['description', 'Description', 'Who they are: looks, personality, history. Always sent.', 10],
    ['personality', 'Personality summary', 'A short summary (optional).', 3],
    ['scenario', 'Scenario', 'Where and how the story starts (optional).', 3],
    ['mes_example', 'Example dialogue', 'Starts each example with <START>.', 6],
    ['system_prompt', 'Main prompt override', 'Replaces the main prompt for this character (optional).', 3],
    ['post_history_instructions', 'Post-history instructions', 'Sent after the chat history (optional).', 3],
    ['creator_notes', "Creator's notes", 'For you; not sent to the AI.', 3],
];

const st = { av: '', ch: null, draft: null, rows: {}, saved: '', greet: 0, busy: false };
const isOpen = () => !!document.getElementById(ID);
const isCurrent = av => { const c = ctx(); let chat = null; try { chat = c.getCurrentChatId?.(); } catch { /* none */ } return !!chat && !c.groupId && c.characters[c.characterId]?.avatar === av; };

/** Open a character for quick editing (or, if it's the one whose chat is open, Dossier's full editor). */
export async function openQuickEdit(avatar) {
    if (isCurrent(avatar) && window.CharacterWorkspace?.open) { await window.CharacterWorkspace.open(); return; }
    if (isOpen() && !(await leave())) return;
    const c = ctx();
    let index = c.characters.findIndex(x => x.avatar === avatar);
    if (index < 0) { toast('That character is gone.', 'warning'); return; }
    if (c.characters[index].shallow && c.unshallowCharacter) { await c.unshallowCharacter(index); index = ctx().characters.findIndex(x => x.avatar === avatar); }
    const ch = ctx().characters[index];
    const d = ch.data || {};
    const dp = d.extensions?.depth_prompt || {};
    st.av = avatar; st.ch = ch; st.greet = 0;
    st.draft = {
        description: d.description ?? ch.description ?? '', personality: d.personality ?? ch.personality ?? '', scenario: d.scenario ?? ch.scenario ?? '',
        first_mes: d.first_mes ?? ch.first_mes ?? '', mes_example: d.mes_example ?? ch.mes_example ?? '',
        system_prompt: d.system_prompt ?? '', post_history_instructions: d.post_history_instructions ?? '',
        creator_notes: d.creator_notes ?? ch.creatorcomment ?? '', creator: d.creator ?? '', character_version: d.character_version ?? '',
        alternate_greetings: Array.isArray(d.alternate_greetings) ? [...d.alternate_greetings] : [],
        alts: Object.fromEntries(Object.keys(ALT_FIELDS).map(k => [k, readAlternates(avatar, k)])),
        depth: { prompt: dp.prompt ?? '', depth: Number.isFinite(Number(dp.depth)) ? Number(dp.depth) : 4, role: dp.role || 'system' },
    };
    st.saved = JSON.stringify(st.draft);
    build();
}
export const isQuickEditOpen = isOpen;

const dirty = () => st.draft && JSON.stringify(st.draft) !== st.saved;

function ensureCss() {
    if (document.getElementById('cw-quick-css')) return;
    const l = document.createElement('link'); l.id = 'cw-quick-css'; l.rel = 'stylesheet'; l.href = assetUrl('css/quickedit.css');
    document.head.append(l);
}
function build() {
    ensureCss();
    document.getElementById(ID)?.remove();
    const c = ctx(), ch = st.ch;
    const el = document.createElement('div');
    el.id = ID; el.className = 'cwq'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', `Quick edit: ${ch.name}`);
    el.innerHTML = `
      <header class="cwq-head">
        <button type="button" class="cwq-btn" data-q="close" title="Close (Esc)"><i class="fa-solid fa-arrow-left"></i></button>
        <img class="cwq-av" src="${esc(c.getThumbnailUrl('avatar', st.av))}" alt="">
        <div class="cwq-title"><h2>${esc(ch.name)}</h2><small>Quick edit · your chat stays open · <span class="cwq-tok"></span></small></div>
        <span class="cwq-status" aria-live="polite"></span>
        <button type="button" class="cwq-btn cwq-full" data-q="full" title="Open ${esc(ch.name)} in Dossier's full editor (this opens their chat)"><i class="fa-solid fa-up-right-and-down-left-from-center"></i><span> Full editor</span></button>
        <button type="button" class="menu_button cwq-save" data-q="save" title="Save (Ctrl+S)"><i class="fa-solid fa-floppy-disk"></i> Save</button>
      </header>
      <div class="cwq-body">
        <p class="cwq-note">Name, picture, versions and lorebook links are in the full editor. Tags below save right away; everything else when you press Save.</p>
        <section class="cwq-sec"><h3>Tags</h3><div class="cwq-tags"></div></section>
        ${field(TEXT[0])}
        <section class="cwq-sec cwq-greets"><h3>Greetings</h3><div class="cwq-gtabs"></div>
          <textarea class="text_pole cwq-ta" data-g="1" rows="8"></textarea>
          <div class="cwq-row"><button type="button" class="cwq-btn" data-q="g-add"><i class="fa-solid fa-plus"></i> Add a greeting</button><button type="button" class="cwq-btn" data-q="g-del"><i class="fa-solid fa-trash-can"></i> Delete this one</button></div></section>
        ${TEXT.slice(1, 4).map(field).join('')}
        <section class="cwq-sec"><h3>Character's note</h3><p class="cwq-hint">Put into the chat at a set depth (optional).</p>
          <textarea class="text_pole cwq-ta" data-d="prompt" rows="3">${esc(st.draft.depth.prompt)}</textarea>
          <div class="cwq-row"><label>Depth <input type="number" class="text_pole" data-d="depth" min="0" max="999" value="${esc(st.draft.depth.depth)}"></label>
            <label>As <select class="text_pole" data-d="role">${['system', 'user', 'assistant'].map(r => `<option value="${r}"${st.draft.depth.role === r ? ' selected' : ''}>${r}</option>`).join('')}</select></label></div></section>
        ${TEXT.slice(4).map(field).join('')}
        <section class="cwq-sec cwq-two"><label><span>Creator</span><input type="text" class="text_pole" data-f="creator" value="${esc(st.draft.creator)}"></label>
          <label><span>Card version</span><input type="text" class="text_pole" data-f="character_version" value="${esc(st.draft.character_version)}"></label></section>
      </div>`;
    document.body.append(el);
    document.documentElement.classList.add('cwq-open');
    wire(el);
    paintGreets(); paintTags(); altRows(el); status();
    el.querySelectorAll('textarea').forEach(fit);
    countTokens();
    setTimeout(() => el.querySelector('[data-f="description"]')?.focus(), 50);
}
function field([k, label, hint, rows]) {
    return `<section class="cwq-sec"><h3>${esc(label)}</h3><p class="cwq-hint">${esc(hint)}</p>${ALT_FIELDS[k] ? `<div class="cwq-altrow" data-alts="${k}"></div>` : ''}<textarea class="text_pole cwq-ta" data-f="${k}" rows="${rows}">${esc(st.draft[k])}</textarea></section>`;
}
/** 3.5.0: each field's alternates as tabs, part of the draft: they're saved with the card. */
function altRows(el) {
    st.rows = {};
    el.querySelectorAll('.cwq-altrow').forEach(host => {
        const key = host.dataset.alts, ta = el.querySelector(`[data-f="${key}"]`);
        const getText = () => ta.value;
        const setText = v => { ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); };
        const copy = v => JSON.parse(JSON.stringify(v));
        const load = () => copy(st.draft.alts[key]);
        const save = v => { st.draft.alts[key] = copy(v); status(); };
        st.rows[key] = new AltRow({
            key, host, getText, setText, load, save,
            css: { pill: 'cwq-gtab', on: 'is-on', add: 'cwq-gtab-add', tool: 'cwq-btn cwq-tool' },
            focus: () => ta.focus({ preventScroll: true }),
            window: row => openAlternates({ key, avatar: st.av, name: st.ch.name, getText, setText, io: { load: async () => load(), store: async v => save(v) }, onChange: () => row.reload() }),
        });
    });
}
const fit = ta => { ta.style.height = 'auto'; ta.style.height = `${Math.min(window.innerHeight * 0.7, ta.scrollHeight + 4)}px`; };

function paintGreets() {
    const el = document.getElementById(ID); if (!el) return;
    const n = st.draft.alternate_greetings.length;
    if (st.greet > n) st.greet = n;
    el.querySelector('.cwq-gtabs').innerHTML = [`<button type="button" class="cwq-gtab${st.greet === 0 ? ' is-on' : ''}" data-q="g" data-i="0">First message</button>`,
        ...st.draft.alternate_greetings.map((_, i) => `<button type="button" class="cwq-gtab${st.greet === i + 1 ? ' is-on' : ''}" data-q="g" data-i="${i + 1}">Alternate ${i + 1}</button>`)].join('');
    const ta = el.querySelector('[data-g]');
    ta.value = st.greet === 0 ? st.draft.first_mes : st.draft.alternate_greetings[st.greet - 1] ?? '';
    fit(ta);
    el.querySelector('[data-q="g-del"]').hidden = st.greet === 0;
}
function paintTags() {
    const el = document.getElementById(ID); if (!el) return;
    const c = ctx(), ids = c.tagMap?.[st.av] || [], all = c.tags || [];
    const mine = ids.map(id => all.find(t => t.id === id)).filter(Boolean);
    el.querySelector('.cwq-tags').innerHTML = `${mine.map(t => `<span class="cwq-tag">${esc(t.name)}<button type="button" data-q="untag" data-id="${esc(t.id)}" aria-label="Remove ${esc(t.name)}"><i class="fa-solid fa-xmark"></i></button></span>`).join('')}
      <input type="text" class="text_pole cwq-tagin" list="cwq-taglist" placeholder="Add a tag…" autocomplete="off"><datalist id="cwq-taglist">${all.filter(t => !ids.includes(t.id)).map(t => `<option value="${esc(t.name)}">`).join('')}</datalist>`;
}
function status(text) {
    const s = document.getElementById(ID)?.querySelector('.cwq-status'); if (!s) return;
    s.textContent = text ?? (dirty() ? 'Unsaved changes' : 'Saved');
    s.classList.toggle('is-dirty', !text && dirty());
}
let tokT = 0;
function countTokens() {
    clearTimeout(tokT);
    tokT = setTimeout(async () => {
        const d = st.draft; if (!d) return;
        const text = [d.description, d.personality, d.scenario, d.mes_example, d.system_prompt, d.post_history_instructions].filter(Boolean).join('\n');
        try { const n = await ctx().getTokenCountAsync(text); const t = document.getElementById(ID)?.querySelector('.cwq-tok'); if (t) t.textContent = `${n.toLocaleString()} permanent tokens`; } catch { /* no tokenizer */ }
    }, 600);
}

async function save() {
    if (st.busy || !st.draft) return false;
    st.busy = true; status('Saving…');
    const d = st.draft, was = JSON.parse(st.saved).alts;
    const alts = Object.fromEntries(Object.entries(d.alts).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])));
    const data = {
        description: d.description, personality: d.personality, scenario: d.scenario, first_mes: d.first_mes, mes_example: d.mes_example,
        system_prompt: d.system_prompt, post_history_instructions: d.post_history_instructions, creator_notes: d.creator_notes,
        creator: d.creator, character_version: d.character_version, alternate_greetings: d.alternate_greetings.filter(g => String(g).trim()),
        extensions: { depth_prompt: { prompt: d.depth.prompt, depth: Number(d.depth.depth) || 0, role: d.depth.role }, ...alternatesPatch(st.av, alts) },
    };
    try {
        const r = await fetch('/api/characters/merge-attributes', {
            method: 'POST', headers: ctx().getRequestHeaders(),
            body: JSON.stringify({ avatar: st.av, description: d.description, personality: d.personality, scenario: d.scenario, first_mes: d.first_mes, mes_example: d.mes_example, creatorcomment: d.creator_notes, data }),
        });
        if (!r.ok) { let m = ''; try { m = (await r.json()).message || ''; } catch { /* none */ } throw new Error(m || `SillyTavern answered ${r.status}`); }
        d.alternate_greetings = data.alternate_greetings;
        st.saved = JSON.stringify(d);
        await ctx().getCharacters?.();
        window.CharacterWorkspace?.updateLibrary?.({ rebuild: true });
        status(); paintGreets();
        return true;
    } catch (e) {
        status('Not saved'); toast(`Couldn't save: ${e.message || e}`, 'error');
        return false;
    } finally { st.busy = false; }
}
/** Ask about unsaved changes; true when it's fine to go. */
async function leave() {
    if (!dirty()) return true;
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
    const r = await new Popup(`<h3>Save your changes to ${esc(st.ch?.name)}?</h3>`, POPUP_TYPE.CONFIRM, '', {
        okButton: 'Save', cancelButton: 'Keep editing', customButtons: [{ text: "Don't save", result: 2, classes: ['red_button'] }],
    }).show();
    if (r === POPUP_RESULT.AFFIRMATIVE) return save();
    return r === 2;
}
export async function closeQuickEdit({ force = false } = {}) {
    if (!isOpen()) return true;
    if (!force && !(await leave())) return false;
    document.getElementById(ID)?.remove();
    document.documentElement.classList.remove('cwq-open');
    st.draft = null;
    return true;
}

function addChosenTag(name) {
    const n = String(name || '').trim(); if (!n) return;
    addTag({ avatar: st.av }, n); ctx().saveSettingsDebounced();
    paintTags(); window.CharacterWorkspace?.updateLibrary?.({ rebuild: true });
}
function wire(el) {
    el.addEventListener('input', e => {
        const t = e.target;
        if (t.dataset.f) { st.draft[t.dataset.f] = t.value; st.rows[t.dataset.f]?.input(e.isTrusted); }
        else if (t.dataset.g) { if (st.greet === 0) st.draft.first_mes = t.value; else st.draft.alternate_greetings[st.greet - 1] = t.value; }
        else if (t.dataset.d) st.draft.depth[t.dataset.d] = t.dataset.d === 'depth' ? Number(t.value) : t.value;
        else return;
        if (t.tagName === 'TEXTAREA') fit(t);
        status(); countTokens();
    });
    el.addEventListener('change', e => { if (e.target.classList.contains('cwq-tagin') && e.target.value.trim()) addChosenTag(e.target.value); });
    el.addEventListener('click', async e => {
        const b = e.target.closest('[data-q]'); if (!b) return;
        switch (b.dataset.q) {
            case 'close': closeQuickEdit(); break;
            case 'save': if (await save()) toast(`${st.ch.name} saved.`, 'success'); break;
            case 'g': st.greet = Number(b.dataset.i); paintGreets(); break;
            case 'g-add': st.draft.alternate_greetings.push(''); st.greet = st.draft.alternate_greetings.length; paintGreets(); status(); el.querySelector('[data-g]').focus(); break;
            case 'g-del': if (st.greet > 0) { st.draft.alternate_greetings.splice(st.greet - 1, 1); st.greet--; paintGreets(); status(); } break;
            case 'untag': { const t = (ctx().tags || []).find(x => x.id === b.dataset.id); if (t) { removeTag({ avatar: st.av }, t); ctx().saveSettingsDebounced(); paintTags(); window.CharacterWorkspace?.updateLibrary?.({ rebuild: true }); } break; }
            case 'full': {
                const av = st.av;
                if (!(await closeQuickEdit())) return;
                const c = ctx(), i = c.characters.findIndex(x => x.avatar === av);
                if (i >= 0) { window.CharacterWorkspace?.closeLibrary?.(); await c.selectCharacterById(i); await window.CharacterWorkspace?.open?.(); }
                break;
            }
        }
    });
    el.addEventListener('keydown', e => {
        if (e.target.classList?.contains('cwq-tagin') && e.key === 'Enter') { e.preventDefault(); addChosenTag(e.target.value); return; }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); save().then(ok => ok && toast(`${st.ch.name} saved.`, 'success')); return; }
        if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.stopPropagation(); closeQuickEdit(); }
    });
}
