// Dossier 3.0.0: the Sections library. Sections saved on their own, outside any persona: written and edited here,
// then copied into a persona when wanted (a copy: editing the saved one later never changes a persona, and the other
// way round). A persona's section can be saved here from its ⋯ menu, and "From the library…" in the persona editor
// copies one in.
//
// Kept in its own file, user/files/cw-sections.json = { list: [{ id, title, fields|null, content, tags, updated }] }
// (fields as in a persona: [{ id, label, value }]; content is the text when fields is null). A file and not the
// settings, so another SillyTavern tab saving its settings can't wipe it.

import { ctx, cwSettings, ensureCss } from './host.js';
import { esc, uid, clone, toast, LOG, fieldsText, sectionText, normSections, templates, newSection, records } from './pdata.js';
import { thumbUrl } from './pgallery.js';

const icon = (n, extra = '') => `<i class="fa-solid ${n} ${extra}" aria-hidden="true"></i>`;
const S = { open: false, root: null, sel: null, q: '' };
let personaApi = null;
/** The persona editor hands in how to open a persona with sections added (no circular import). */
export function setPersonaApi(api) { personaApi = api; }

/* ------------------------------------------------------------------ the store */

const FILE = 'cw-sections.json';
let data = { list: [] }, loaded = null;
/** Read the file once (at start-up, and before anything uses the library). */
export function loadLibrary() {
    loaded ??= (async () => {
        try {
            const r = await fetch(`/user/files/${FILE}`, { cache: 'no-store' });
            if (r.ok) { const j = await r.json(); if (Array.isArray(j?.list)) { const early = data.list.filter(p => !j.list.some(x => x.id === p.id)); data = { ...j, list: [...early, ...j.list] }; } }
        } catch { /* no file yet */ }
        delete cwSettings().sectionLibrary;   // an early test copy in the settings, if any
    })();
    return loaded;
}
function store() { data.list ??= []; return data; }
export const libSections = () => store().list;
const find = id => libSections().find(x => x.id === id);
let saveTimer = 0;
function touch() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
        try {
            await loadLibrary();   // never write the file before it has been read
            const b64 = btoa(unescape(encodeURIComponent(JSON.stringify({ at: Date.now(), list: libSections() }))));
            const r = await fetch('/api/files/upload', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ name: FILE, data: b64 }) });
            if (!r.ok) throw new Error(`upload ${r.status}`);
        } catch (e) { console.warn(LOG, 'Sections library: not saved', e); toast('The Sections library could not be saved. Try again in a moment.', 'warning'); }
    }, 500);
}
function tidy(sec) {
    const n = normSections({ core: '', list: [sec] }).list[0];
    return { id: sec.id || uid('L'), title: n.title, fields: n.fields, content: n.content, tags: [...new Set((sec.tags || []).map(t => String(t).trim()).filter(Boolean))], updated: Date.now() };
}
/** A copy with fresh ids, ready to go into a persona. */
function asPersonaSection(x) {
    const fields = Array.isArray(x.fields) ? x.fields.map(f => ({ id: uid('f'), label: f.label, value: f.value })) : null;
    return { id: uid('s'), title: x.title, enabled: true, collapsed: false, fields, content: fields ? fieldsText(fields) : String(x.content ?? '') };
}
/** Save a copy of a section (a persona's, or one the assistant wrote) into the library. Returns the saved item. */
export function saveToLibrary(sec, { tags = [] } = {}) {
    const x = tidy({ ...clone(sec), id: uid('L'), tags: [...(sec.tags || []), ...tags] });
    (x.fields || []).forEach(f => { f.id = uid('f'); });
    libSections().unshift(x);
    touch();
    if (S.open) { S.sel = x.id; paint(); }
    return x;
}
/** Change a saved section (the assistant uses this to write back). */
export function updateLibrarySection(id, sec) {
    const x = find(id); if (!x) return false;
    const n = tidy({ ...x, title: sec.title ?? x.title, fields: sec.fields !== undefined ? sec.fields : x.fields, content: sec.content ?? x.content, id: x.id });
    Object.assign(x, n);
    touch();
    if (S.open) paint();
    return true;
}
export const librarySection = id => clone(find(id) || null);

/* ------------------------------------------------------------------ picking one (persona editor) */

/** A window listing the saved sections; resolves to a fresh copy for a persona, or null. */
export async function pickFromLibrary() {
    await loadLibrary();
    const list = libSections();
    if (!list.length) {
        if (await ctx().Popup.show.confirm('The Sections library is empty', 'Save a section there from its ⋯ menu, or open the library to write one. Open the library now?')) openSectionLibrary();
        return null;
    }
    const { Popup, POPUP_TYPE } = ctx();
    const box = document.createElement('div');
    box.className = 'cwsl-pick';
    let picked = null;
    box.innerHTML = `<h3>Copy a section from the library</h3>
      <input type="search" class="text_pole" placeholder="Find a section…" autocomplete="off">
      <div class="cwsl-pick-list">${list.map(x => `<button type="button" class="cwsl-pick-row" data-id="${esc(x.id)}"><b>${esc(x.title || 'Untitled')}</b>
        <small>${Array.isArray(x.fields) ? `${x.fields.length} field${x.fields.length === 1 ? '' : 's'}` : 'free text'}${x.tags?.length ? ` · ${esc(x.tags.join(', '))}` : ''}</small>
        <span>${esc(sectionText(x).slice(0, 180))}</span></button>`).join('')}</div>`;
    const input = box.querySelector('input');
    input.addEventListener('input', () => {
        const t = input.value.trim().toLowerCase();
        box.querySelectorAll('.cwsl-pick-row').forEach(b => { const x = find(b.dataset.id); b.hidden = !!t && !`${x.title} ${(x.tags || []).join(' ')} ${sectionText(x)}`.toLowerCase().includes(t); });
    });
    const p = new Popup(box, POPUP_TYPE.TEXT, '', { okButton: false, cancelButton: 'Cancel', wide: true, allowVerticalScrolling: true });
    box.addEventListener('click', e => { const b = e.target.closest('.cwsl-pick-row'); if (b) { picked = b.dataset.id; p.complete(1); } });
    setTimeout(() => input.focus(), 50);
    await p.show();
    const x = picked && find(picked);
    return x ? asPersonaSection(x) : null;
}

/** Pick a persona (for "Insert into a persona…" and the assistant). Resolves to its avatar, or null. */
export async function pickPersona(title = 'Which persona?') {
    const { Popup, POPUP_TYPE } = ctx();
    const recs = records().sort((a, b) => (b.active - a.active) || (b.used - a.used) || a.name.localeCompare(b.name));
    const box = document.createElement('div');
    box.className = 'cwsl-pick';
    let picked = null;
    box.innerHTML = `<h3>${esc(title)}</h3><input type="search" class="text_pole" placeholder="Find a persona…" autocomplete="off">
      <div class="cwsl-pick-list cwsl-pick-personas">${recs.map(r => `<button type="button" class="cwsl-pick-row is-persona" data-av="${esc(r.avatar)}"><img src="${esc(thumbUrl(r.avatar))}" alt="" loading="lazy"><b>${esc(r.name)}</b><small>${esc(r.title || '')}${r.active ? ' · in use' : ''}</small></button>`).join('')}</div>`;
    const input = box.querySelector('input');
    input.addEventListener('input', () => {
        const t = input.value.trim().toLowerCase();
        box.querySelectorAll('.cwsl-pick-row').forEach(b => { const r = recs.find(y => y.avatar === b.dataset.av); b.hidden = !!t && !`${r.name} ${r.title}`.toLowerCase().includes(t); });
    });
    const p = new Popup(box, POPUP_TYPE.TEXT, '', { okButton: false, cancelButton: 'Cancel', wide: true, allowVerticalScrolling: true });
    box.addEventListener('click', e => { const b = e.target.closest('.cwsl-pick-row'); if (b) { picked = b.dataset.av; p.complete(1); } });
    setTimeout(() => input.focus(), 50);
    await p.show();
    return picked;
}

/* ------------------------------------------------------------------ the page */

export async function openSectionLibrary({ select } = {}) {
    ensureCss('cwp-css', 'css/personas.css');
    await loadLibrary();
    if (S.open) { if (select) { S.sel = select; paint(); } return; }
    S.open = true;
    S.sel = select || libSections()[0]?.id || null;
    S.root = document.createElement('div');
    S.root.className = 'cw cwp cwsl';
    S.root.innerHTML = `<div class="cw-shell">
      <header class="cw-top">
        <button type="button" class="cw-icon-btn" data-sl="close" aria-label="Close" title="Close">${icon('fa-arrow-left')}</button>
        <span class="cw-name cwsl-title">Sections library</span>
        <span class="cw-grow-x"></span>
        <small class="cwsl-saved" aria-live="polite"></small>
        <button type="button" class="cw-btn cw-muse-btn" data-sl="assistant" title="Muse, the writing assistant">${icon('fa-feather-pointed')}<span>Muse</span></button>
      </header>
      <div class="cw-body">
        <nav class="cw-side cwsl-side" aria-label="Saved sections">
          <div class="cwsl-new">
            <select class="text_pole" data-sl-k="tpl" aria-label="Kind of section"><option value="">Free text</option>${templates().map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('')}</select>
            <button type="button" class="cw-btn cw-primary" data-sl="new">${icon('fa-plus')}<span>New</span></button>
          </div>
          <label class="cwsl-search">${icon('fa-magnifying-glass')}<input type="search" placeholder="Find a section…" autocomplete="off" data-sl-k="q"></label>
          <div class="cwsl-list"></div>
        </nav>
        <main class="cw-main cwsl-main"></main>
      </div></div>`;
    document.body.append(S.root);
    document.documentElement.classList.add('cw-open');
    wire();
    paint();
}
export function closeSectionLibrary() {
    if (!S.open) return;
    S.root?.remove();
    Object.assign(S, { open: false, root: null });
    if (!document.querySelector('.cw')) document.documentElement.classList.remove('cw-open');
}
export const isLibraryOpen = () => S.open;

function paint() {
    if (!S.open) return;
    const list = libSections(), t = S.q.toLowerCase();
    const shown = list.filter(x => !t || `${x.title} ${(x.tags || []).join(' ')} ${sectionText(x)}`.toLowerCase().includes(t));
    S.root.querySelector('.cwsl-list').innerHTML = shown.map(x => `<button type="button" class="cw-row cwsl-row${x.id === S.sel ? ' is-on' : ''}" data-sel="${esc(x.id)}">
        ${icon(Array.isArray(x.fields) ? 'fa-list' : 'fa-align-left', 'cw-i2')}<span class="cw-grow-x cw-ellipsis">${esc(x.title || 'Untitled')}</span>
        <small>${Array.isArray(x.fields) ? x.fields.length : ''}</small></button>`).join('')
        || `<p class="cw-hint cwsl-empty">${list.length ? 'Nothing matches.' : 'Nothing saved yet. Make a new one here, or save a persona\'s section from its ⋯ menu.'}</p>`;
    paintEditor();
}

function paintEditor() {
    const main = S.root.querySelector('.cwsl-main');
    const x = find(S.sel);
    if (!x) {
        main.innerHTML = `<div class="cwsl-blank">${icon('fa-box-archive')}<h3>Sections you can reuse</h3><p>Write a section once (a magic system, a family tree, a set of habits) and copy it into any persona. Copies are separate: editing a saved section never changes a persona that already has it.</p></div>`;
        return;
    }
    const isFields = Array.isArray(x.fields);
    main.innerHTML = `<div class="cwsl-edit" data-id="${esc(x.id)}">
      <div class="cwsl-head">
        <input type="text" class="text_pole cwsl-titlebox" data-f="title" value="${esc(x.title)}" placeholder="Section title" aria-label="Section title">
        <div class="cw-pills" role="radiogroup" aria-label="Kind">
          <button type="button" class="cw-pill${isFields ? ' is-on' : ''}" data-sl="as-fields">${icon('fa-list')} Fields</button>
          <button type="button" class="cw-pill${isFields ? '' : ' is-on'}" data-sl="as-text">${icon('fa-align-left')} Free text</button>
        </div>
      </div>
      <label class="cwp-f"><span>Tags <small>(only for finding it here)</small></span><input type="text" class="text_pole" data-f="tags" value="${esc((x.tags || []).join(', '))}" placeholder="Like: magic, Asgard"></label>
      <section class="cwp-sec"><div class="cwp-sec-body">
      ${isFields ? `<ol class="cwp-fields">${x.fields.map((f, i) => `
          <li class="cwp-field cwsl-field" data-fid="${esc(f.id)}">
            <span class="cwsl-move"><button type="button" class="cw-icon-btn cw-small" data-sl="f-up" title="Move up"${i ? '' : ' disabled'}>${icon('fa-chevron-up')}</button><button type="button" class="cw-icon-btn cw-small" data-sl="f-down" title="Move down"${i < x.fields.length - 1 ? '' : ' disabled'}>${icon('fa-chevron-down')}</button></span>
            <input type="text" class="cwp-flabel text_pole" value="${esc(f.label)}" data-f="label" placeholder="Label" aria-label="Field label">
            <div class="cwp-fwrap"><textarea class="cwp-fvalue text_pole" rows="1" data-f="value" placeholder="…" aria-label="Field value">${esc(f.value)}</textarea></div>
            <button type="button" class="cw-icon-btn cw-small" data-sl="f-rm" title="Remove this field" aria-label="Remove field">${icon('fa-xmark')}</button>
          </li>`).join('')}</ol>
          <button type="button" class="cw-link" data-sl="f-add">${icon('fa-plus')} Add field</button>`
        : `<div class="cwp-fwrap"><textarea class="cwp-content text_pole" rows="10" data-f="content" placeholder="Free text for this section">${esc(x.content)}</textarea></div>`}
      </div></section>
      <p class="cw-hint">The AI gets it as <code>[${esc(x.title || 'Title')}: …]</code> once it is in a persona. Changes here save as you type.</p>
      <div class="cwsl-actions">
        <button type="button" class="cw-btn cw-primary" data-sl="insert">${icon('fa-user-plus')}<span>Copy into a persona…</span></button>
        <button type="button" class="cw-btn cw-muse-btn" data-sl="ask">${icon('fa-wand-magic-sparkles')}<span>Work on it with Muse</span></button>
        <button type="button" class="cw-btn" data-sl="dupe">${icon('fa-clone')}<span>Duplicate</span></button>
        <span class="cw-grow-x"></span>
        <button type="button" class="cw-btn cwp-danger" data-sl="delete">${icon('fa-trash-can')}<span>Delete</span></button>
      </div></div>`;
    main.querySelectorAll('textarea').forEach(grow);
}
function grow(ta) { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; }
function saved() { const el = S.root?.querySelector('.cwsl-saved'); if (el) { el.textContent = 'Saved'; clearTimeout(el._t); el._t = setTimeout(() => { el.textContent = ''; }, 1500); } }

function onInput(e) {
    const t = e.target, x = find(S.sel);
    if (t.dataset.slK === 'q') { S.q = t.value.trim(); paint(); return; }
    if (!x || !t.dataset.f) return;
    const f = t.dataset.f;
    if (f === 'title') x.title = t.value;
    else if (f === 'tags') x.tags = t.value.split(',').map(s => s.trim()).filter(Boolean);
    else if (f === 'content') x.content = t.value;
    else if (f === 'label' || f === 'value') {
        const fld = x.fields?.find(y => y.id === t.closest('[data-fid]')?.dataset.fid); if (!fld) return;
        fld[f] = t.value; x.content = fieldsText(x.fields);
    }
    if (t.tagName === 'TEXTAREA') grow(t);
    x.updated = Date.now();
    touch(); saved();
    if (f === 'title') { const row = S.root.querySelector(`.cwsl-row[data-sel="${CSS.escape(x.id)}"] .cw-ellipsis`); if (row) row.textContent = x.title || 'Untitled'; }
}

async function act(name, btn) {
    const x = find(S.sel);
    switch (name) {
        case 'close': return closeSectionLibrary();
        case 'assistant': return window.Muse?.open?.(x ? { attach: libAttach(x.id) } : {});
        case 'new': {
            const tpl = S.root.querySelector('[data-sl-k="tpl"]').value;
            const s = newSection(tpl);
            const item = tidy({ ...s, id: uid('L'), title: tpl ? s.title : 'New section' });
            libSections().unshift(item); touch();
            S.sel = item.id; S.q = ''; S.root.querySelector('[data-sl-k="q"]').value = '';
            paint();
            S.root.querySelector('.cwsl-titlebox')?.select();
            return;
        }
        case 'as-fields': if (x && !Array.isArray(x.fields)) {
            x.fields = String(x.content || '').split('\n').filter(l => l.trim()).map(l => { const m = l.match(/^([^:]{1,60}):\s*(.*)$/); return { id: uid('f'), label: m ? m[1].trim() : 'Note', value: m ? m[2] : l }; });
            if (!x.fields.length) x.fields.push({ id: uid('f'), label: '', value: '' });
            x.content = fieldsText(x.fields); touch(); paintEditor();
        } return;
        case 'as-text': if (x && Array.isArray(x.fields)) { x.content = fieldsText(x.fields); x.fields = null; touch(); paintEditor(); } return;
        case 'f-add': if (x?.fields) { const f = { id: uid('f'), label: '', value: '' }; x.fields.push(f); touch(); paintEditor(); S.root.querySelector(`[data-fid="${CSS.escape(f.id)}"] .cwp-flabel`)?.focus(); } return;
        case 'f-rm': case 'f-up': case 'f-down': {
            if (!x?.fields) return;
            const id = btn.closest('[data-fid]')?.dataset.fid, i = x.fields.findIndex(f => f.id === id);
            if (i < 0) return;
            if (name === 'f-rm') x.fields.splice(i, 1);
            else { const j = i + (name === 'f-up' ? -1 : 1); if (j < 0 || j >= x.fields.length) return; [x.fields[i], x.fields[j]] = [x.fields[j], x.fields[i]]; }
            x.content = fieldsText(x.fields); touch(); paintEditor();
            return;
        }
        case 'dupe': if (x) { const c = saveToLibrary({ ...x, title: `${x.title} (copy)` }); S.sel = c.id; paint(); } return;
        case 'delete': if (x && await ctx().Popup.show.confirm(`Delete "${esc(x.title || 'Untitled')}" from the library?`, 'Personas that already have a copy keep theirs.')) {
            store().list = libSections().filter(y => y.id !== x.id); touch();
            S.sel = libSections()[0]?.id || null; paint();
        } return;
        case 'insert': {
            if (!x) return;
            const av = await pickPersona(`Copy "${x.title || 'Untitled'}" into which persona?`);
            if (!av) return;
            if (!personaApi?.openWith) { toast('The persona editor isn\'t ready yet.', 'warning'); return; }
            closeSectionLibrary();
            await personaApi.openWith(av, { sections: [asPersonaSection(x)] });
            return;
        }
        case 'ask': if (x) return window.Muse?.open?.({ attach: libAttach(x.id) }); return;
    }
}
/** What the assistant gets to work on a saved section (and write it back). */
export function libAttach(id) {
    return { kind: 'libSection', id, title: find(id)?.title || 'Section', get: () => librarySection(id), put: sec => updateLibrarySection(id, sec) };
}

function wire() {
    const r = S.root;
    r.addEventListener('click', e => {
        const sel = e.target.closest('[data-sel]'); if (sel) { S.sel = sel.dataset.sel; paint(); return; }
        const b = e.target.closest('[data-sl]'); if (!b || b.disabled) return;
        Promise.resolve(act(b.dataset.sl, b)).catch(err => { console.error(LOG, err); toast(String(err.message || err), 'error'); });
    });
    r.addEventListener('input', onInput);
    r.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.stopPropagation(); closeSectionLibrary(); }
    });
}
