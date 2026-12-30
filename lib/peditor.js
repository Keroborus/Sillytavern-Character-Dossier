// Character Workspace 2.2.0: the persona editor. Full screen, laid out like the character workspace: the picture
// and the tabs (Details, Edit, Preview, Gallery) on the left, the page on the right.
//
// Edits are a draft until Save (Ctrl+S): Save writes the persona into SillyTavern's settings, saves them at once
// and reads them back from the server to make sure it took. The sections are only for writing: the AI gets the
// main description and each switched-on section joined into plain text ("[Title: Label: value …]").

import { ctx, ensureCss } from './host.js';
import {
    esc, clone, cloneRec, same, uid, toast, LOG, MAIN, META, POSITIONS, ROLES, DEFAULT_DEPTH,
    exists, activeAvatar, personaName, descOf, isActive, sectionsOf, snapshot, compose, sectionText, fieldsText, normSections,
    applySnap, saveAndCheck, setName, templates, saveTemplate, removeTemplate, restoreBuiltins, newSection,
    versionState, versionLabel, currentIdentity, baseName, rec, ensure, store, touch,
    tagsOf, setTags, allTags, isFav, setFav, switchTo, refreshNativeList, updateVersion, editVersion,
} from './pdata.js';
import { saveToLibrary, pickFromLibrary, setPersonaApi as setSecLibPersonaApi, openSectionLibrary } from './seclib.js';
/** 3.0.0: the writing assistant lives in its own extension, Muse (window.Muse). */
const openAssistant = o => (window.Muse?.open ? window.Muse.open(o) : toast('The writing assistant is the Muse extension: turn it on in Extensions to use it.', 'info'));
import {
    avatarUrl, galRec, folderFor, imageUrl, listPictures, cachedPictures, addPictures, usePicture, uploadAndUse,
    deletePicture, movePicture, neighbour,
} from './pgallery.js';
import { barHtml, wireBars, saveAsDialog, askUnsaved, versionLookDialog } from './pversions.js';
import { refresh as refreshLib, openPersonaLibrary, setEditorApi, isOpen as libOpen } from './plib.js';
import { editFocus } from './focus.js';
import { tagStyleAttr } from './tagcolors.js';
import { setUserAvatar, initPersona, getUserAvatars } from '../../../../personas.js';
import { world_names, openWorldInfoEditor } from '../../../../world-info.js';
import { default_user_avatar } from '../../../../../script.js';

const TABS = [
    { id: 'details', label: 'Details', icon: 'fa-id-card', explain: n => `${n} at a glance: what the AI gets, the tags and the versions.` },
    { id: 'edit', label: 'Edit', icon: 'fa-pen', explain: () => 'The main description, then sections. Sections are only for keeping things tidy: the AI gets them as plain text, in this order. Drag a field by its handle to move it within its section. Save keeps the changes in the version you are in.' },
    { id: 'preview', label: 'Preview', icon: 'fa-eye', explain: () => 'Exactly what the AI gets, with your unsaved changes.' },
    { id: 'gallery', label: 'Gallery', icon: 'fa-images', explain: n => `Pictures saved for ${n}. Click one to make it the persona's picture (or, from its ⋯ menu, the picture of the version in use only).` },
];
const icon = (n, extra = '') => `<i class="fa-solid ${n} ${extra}" aria-hidden="true"></i>`;
const S = { open: false, av: '', tab: 'edit', draft: null, saved: null, status: 'saved', savedAt: 0, root: null, galId: MAIN, galBusy: false, find: { term: '', hits: [], at: -1 }, drag: null };
const q = s => S.root?.querySelector(s);
const qa = s => (S.root ? [...S.root.querySelectorAll(s)] : []);

/* ------------------------------------------------------------------ the draft */

function loadDraft() {
    const snap = snapshot(S.av);
    const sec = snap.sections || { core: snap.description, list: [] };
    S.draft = { title: snap.title, position: snap.position, depth: snap.depth, role: snap.role, lorebook: snap.lorebook, sections: clone(sec) };
    S.saved = draftSnap();
    S.status = 'saved';
}
/** The draft as a version state (what Save would write). */
function draftSnap() {
    const d = S.draft, list = d.sections.list || [];
    const sections = list.length ? normSections(d.sections) : null;
    return { description: sections ? compose(sections) : String(d.sections.core ?? ''), position: Number(d.position), depth: Number(d.depth), role: Number(d.role), lorebook: d.lorebook || '', title: d.title || '', sections };
}
const isDirty = () => !!S.draft && !same(draftSnap(), S.saved);
function changed() {
    const was = S.status;
    S.status = isDirty() ? 'dirty' : 'saved';
    if (was !== S.status) renderStatus();
    recount();
    if (S.find.term) runFind(S.find.term);
}

/** Before something that reads what's saved (a version switch, closing): save, throw away, or stop. */
async function settle(what = 'continue') {
    if (!isDirty()) return true;
    const { Popup, POPUP_TYPE } = ctx();
    const p = new Popup(`<h3>Unsaved changes</h3><p>${esc(personaName(S.av))} has changes that aren't saved. Save them before you ${esc(what)}?</p>`, POPUP_TYPE.TEXT, '', {
        okButton: false, cancelButton: 'Cancel', customButtons: [{ text: 'Save', result: 10, classes: ['cwp-pop-main'] }, { text: 'Throw them away', result: 11 }],
    });
    const r = await p.show();
    if (r === 10) return await saveNow();
    if (r === 11) { loadDraft(); renderAll(); return true; }
    return false;
}

/* ------------------------------------------------------------------ open / close */

export async function openPersonaEditor(av, tab) {
    av = av || activeAvatar();
    if (!av || !exists(av)) { toast('Pick a persona first.', 'info'); return; }
    if (S.open && S.av !== av) { if (!await settle('open another persona')) return; closeEditor(true); }
    if (S.open) { if (tab) showTab(tab); return; }
    ensureCss('cwp-css', 'css/personas.css');
    ensureCss('lrt-css-versions', 'css/versions.css');
    S.open = true; S.av = av; S.galId = MAIN;
    loadDraft();
    S.root = document.createElement('div');
    S.root.className = 'cw cwp';
    S.root.dataset.view = 'main';
    S.root.innerHTML = `<div class="cw-shell">${shellHtml()}</div>`;
    document.body.append(S.root);
    document.documentElement.classList.add('cw-open', 'cwp-open');
    wire();
    renderAll();
    showTab(tab || ctx().extensionSettings?.CharacterWorkspace?.personaTab || 'edit');
    if (window.matchMedia('(max-width: 760px)').matches) S.root.dataset.view = tab ? 'main' : 'list';
    loadGallery({ fresh: true });
}

/**
 * 3.0.0: open a persona with sections (and optionally a main description) added to the draft, unsaved, so they can be
 * looked over before Save. The Sections library and the assistant use this.
 */
export async function openPersonaEditorWith(av, { sections = [], core = null, replace = false } = {}) {
    await openPersonaEditor(av, 'edit');
    if (!S.open || S.av !== av) return false;
    // Muse, a reworked or condensed persona: the new text takes the place of what's sent now (switched-off sections stay)
    if (replace) S.draft.sections.list = S.draft.sections.list.filter(s => s.enabled === false);
    for (const sec of sections) {
        const c = normSections({ core: '', list: [sec] }).list[0];
        c.id = uid('s'); (c.fields || []).forEach(f2 => { f2.id = uid('f'); });
        S.draft.sections.list.push(c);
    }
    if (core != null) S.draft.sections.core = String(core);
    renderEdit(); changed(); renderSide();
    toast(`${sections.length ? `Added ${sections.length} section${sections.length > 1 ? 's' : ''}` : 'Changed the description'} in ${personaName(av)}. Look it over, then Save to keep it.`, 'info');
    return true;
}

export function closeEditor(force = false) {
    if (!S.open) return;
    closeMenu();
    S.root?.remove();
    document.documentElement.classList.remove('cwp-open');
    if (!document.querySelector('.cw')) document.documentElement.classList.remove('cw-open');
    Object.assign(S, { open: false, av: '', root: null, draft: null, saved: null, find: { term: '', hits: [], at: -1 } });
    void force;
    refreshLib();
}
async function tryClose() { if (await settle('close the editor')) closeEditor(); }
export const isEditorOpen = () => S.open;

/* ------------------------------------------------------------------ the page */

function shellHtml() {
    const rows = TABS.map(t => `<button type="button" class="cw-row cw-sec-row" data-tab="${t.id}">${icon(t.icon)}<span class="cw-grow-x">${t.label}</span><span class="cw-hit" hidden></span><small data-count="${t.id}"></small></button>`).join('');
    return `
    <header class="cw-top">
      <button type="button" class="cw-icon-btn" data-act="back" aria-label="Back" title="Back">${icon('fa-arrow-left')}</button>
      <button type="button" class="cw-name" data-act="rename" title="Rename"></button>
      <button type="button" class="cw-icon-btn cw-small cw-fav" data-act="fav" aria-label="Favourite" title="Favourite">${icon('fa-star')}</button>
      <span class="cw-ver cwp-verslot"></span>
      <span class="cw-grow-x"></span>
      <span class="cw-status" aria-live="polite"></span>
      <button type="button" class="cw-btn cw-save" data-act="save" title="Save now (Ctrl+S)">${icon('fa-floppy-disk')}<span>Save</span></button>
      <button type="button" class="cw-btn" data-act="saveas" title="Save as a new version">${icon('fa-code-branch')}<span>Save as…</span></button>
      <button type="button" class="cw-btn cw-muse-btn" data-act="assistant" title="Writing assistant: brainstorm and write with a model">${icon('fa-feather-pointed')}<span>Muse</span></button>
      <label class="cw-find">${icon('fa-magnifying-glass')}<input type="search" placeholder="Find in this persona" aria-label="Find in this persona" autocomplete="off"><small class="cw-find-count"></small></label>
    </header>
    <div class="cw-body">
      <nav class="cw-side" aria-label="Persona">
        <div class="cw-hero">
          <span class="cw-pic-wrap"><button type="button" class="cw-pic" data-act="pictures" aria-label="Gallery" title="Gallery"><img alt="" class="cw-pic-img"><span class="cw-pic-pen">${icon('fa-images')}</span></button>
          <button type="button" class="cw-pic-step cw-pic-prev" data-act="pic-prev" aria-label="Previous picture" title="Previous picture" hidden>${icon('fa-chevron-left')}</button>
          <button type="button" class="cw-pic-step cw-pic-next" data-act="pic-next" aria-label="Next picture" title="Next picture" hidden>${icon('fa-chevron-right')}</button></span>
          <div class="cw-hero-text">
            <small class="cw-card-meta"></small>
            <button type="button" class="cw-btn cw-primary cw-openchat" data-act="use"></button>
          </div>
        </div>
        <h4 class="cw-section">The persona</h4>
        ${rows}
        <h4 class="cw-section">Links</h4>
        <button type="button" class="cw-row" data-act="lore">${icon('fa-book-atlas', 'cw-i2')}<span class="cw-grow-x">Lorebook</span><small data-count="lore"></small></button>
        <button type="button" class="cw-row" data-act="library">${icon('fa-users-rectangle', 'cw-i2')}<span class="cw-grow-x">All personas</span></button>
        <div class="cw-divider"></div>
        <div class="cw-side-actions">
          <button type="button" class="cw-btn" data-act="dupe">${icon('fa-clone')}<span>Duplicate</span></button>
          <button type="button" class="cw-icon-btn" data-act="lore" aria-label="Lorebook" title="Lorebook">${icon('fa-book-atlas')}</button>
          <button type="button" class="cw-icon-btn cwp-danger" data-act="delete" aria-label="Delete persona" title="Delete persona">${icon('fa-trash-can')}</button>
        </div>
      </nav>
      <main class="cw-main">
        <div class="cw-head">
          <div class="cw-head-info">
            <span class="cw-crumb"></span>
            <h2 class="cw-title"></h2>
            <p class="cw-explain"></p>
            <div class="cw-chips"></div>
          </div>
        </div>
        <div class="cw-cols cwp-cols">
          <div class="cw-edit">
            <section class="cw-pane cwp-pane" data-pane="details" hidden></section>
            <section class="cw-pane cwp-pane" data-pane="edit" hidden></section>
            <section class="cw-pane cwp-pane" data-pane="preview" hidden></section>
            <section class="cw-pane cw-gal cwp-pane" data-pane="gallery" hidden>
              <div class="cwp-ids"></div>
              <div class="cw-gal-tools">
                <button type="button" class="cw-btn cw-primary" data-act="gal-add">${icon('fa-plus')}<span>Add pictures</span></button>
                <button type="button" class="cw-btn" data-act="gal-upload">${icon('fa-crop-simple')}<span>Upload and crop</span></button>
                <button type="button" class="cw-btn" data-act="pic-center" title="Mark what the avatar is centered on">${icon('fa-crosshairs')}<span>Avatar center</span></button>
                <input type="file" class="cw-gal-file" accept="image/*" multiple hidden>
                <input type="file" class="cwp-crop-file" accept="image/*" hidden>
                <small class="cw-gal-folder"></small>
              </div>
              <div class="cw-gal-grid" aria-live="polite"></div>
              <p class="cw-hint cw-gal-drop">You can also drop image files here.</p>
            </section>
          </div>
        </div>
      </main>
    </div>`;
}

function renderAll() {
    if (!S.open) return;
    renderTop(); renderSide(); renderStatus(); renderPane(); renderGallery(); recount();
}
function renderTop() {
    const av = S.av;
    q('.cw-name').textContent = personaName(av) || 'Persona';
    const fav = isFav(av);
    q('.cw-fav').classList.toggle('is-on', fav);
    q('.cw-fav').setAttribute('aria-pressed', String(fav));
    q('.cwp-verslot').innerHTML = barHtml(av);
}
function renderSide() {
    const av = S.av;
    const img = q('.cw-pic-img'), src = avatarUrl(av);
    if (img.dataset.src !== src) { img.dataset.src = src; img.src = src; }
    const use = q('[data-act="use"]');
    const on = isActive(av);
    use.innerHTML = on ? `${icon('fa-check')}<span>In use</span>` : `${icon('fa-user-check')}<span>Use this persona</span>`;
    use.disabled = on;
    q('[data-count="lore"]').textContent = S.draft.lorebook || 'none';
    const n = (S.draft.sections.list || []).length;
    q('[data-count="edit"]').textContent = n ? `${n} section${n > 1 ? 's' : ''}` : '';
}
function renderStatus() {
    const el = q('.cw-status'); if (!el) return;
    const t = S.savedAt ? new Date(S.savedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
    el.textContent = S.status === 'dirty' ? 'Unsaved changes' : S.status === 'saving' ? 'Saving…' : S.status === 'failed' ? 'Not saved: try again' : (t ? `Saved and checked ${t}` : 'All changes saved');
    el.classList.toggle('is-dirty', S.status === 'dirty' || S.status === 'failed');
    q('.cw-save')?.classList.toggle('is-dirty', S.status === 'dirty');
}

function showTab(id) {
    if (!S.open) return;
    const tab = TABS.find(t => t.id === id) || TABS[1];
    S.tab = tab.id;
    const cw = ctx().extensionSettings.CharacterWorkspace;
    if (cw && cw.personaTab !== tab.id) { cw.personaTab = tab.id; ctx().saveSettingsDebounced(); }
    qa('.cwp-pane').forEach(p => { p.hidden = p.dataset.pane !== tab.id; });
    qa('.cw-sec-row').forEach(r => { const on = r.dataset.tab === tab.id; r.classList.toggle('is-current', on); if (on) r.setAttribute('aria-current', 'page'); else r.removeAttribute('aria-current'); });
    q('.cw-crumb').innerHTML = `${esc(personaName(S.av))} ${icon('fa-chevron-right')} ${tab.label}`;
    q('.cw-title').textContent = tab.label;
    q('.cw-explain').textContent = tab.explain(personaName(S.av));
    // 2.7.1: on phones, show the editor side before drawing the tab, so the Edit tab's boxes can measure their text
    if (S.root) S.root.dataset.view = 'main';
    renderPane();
    if (tab.id === 'gallery') loadGallery();
    q('.cw-main').scrollTop = 0;
}
function renderPane() {
    if (S.tab === 'details') renderDetails();
    else if (S.tab === 'edit') renderEdit();
    else if (S.tab === 'preview') renderPreview();
    renderChips();
}
function renderChips() {
    const chips = [];
    const tok = S.tokens;
    if (S.tab === 'gallery') { const n = (cachedPictures(S.av, S.galId) ?? []).length; chips.push(`${n} picture${n === 1 ? '' : 's'}`, 'Not sent'); }
    else {
        if (tok != null) chips.push(`${tok.toLocaleString()} tokens`);
        chips.push(POSITIONS.find(([v]) => v === Number(S.draft.position))?.[1] || 'In the prompt');
        const n = (S.draft.sections.list || []).length;
        if (n) chips.push(`${n} section${n > 1 ? 's' : ''}`);
    }
    q('.cw-chips').innerHTML = chips.map(c => `<span class="cw-chip">${esc(c)}</span>`).join('');
}

/* ---------- Details ---------- */
function fmt(text) {
    let h = esc(String(text || '').trim()).replace(/\{\{user\}\}|<user>/gi, esc(personaName(S.av)));
    h = h.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    return h.split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('') || '<p class="cw-hint">Empty.</p>';
}
function renderDetails() {
    const pane = q('[data-pane="details"]'); if (!pane) return;
    const av = S.av, d = descOf(av) || {}, dsnap = draftSnap(), st = versionState(av);
    const tags = tagsOf(av);
    const conn = (d.connections || []).filter(x => x?.type === 'character');
    const chars = ctx().characters || [];
    const connNames = conn.map(x => chars.find(c => c.avatar === x.id)?.name || x.id);
    const secs = dsnap.sections?.list || [];
    const fact = (k, v) => `<div class="cw-kv"><span>${k}</span><b>${v}</b></div>`;
    pane.innerHTML = `
      <div class="cwp-dgrid">
        <div class="cwp-dmain">
          ${isDirty() ? '<p class="cwp-note">This shows your unsaved changes.</p>' : ''}
          ${dsnap.sections ? `${String(dsnap.sections.core || '').trim() ? `<details class="cwp-dsec" open><summary>Main description</summary><div class="cwp-rich">${fmt(dsnap.sections.core)}</div></details>` : ''}
            ${secs.filter(s => s.enabled !== false).map(s => `<details class="cwp-dsec" open><summary>${esc(s.title || 'Section')}</summary><div class="cwp-rich">${Array.isArray(s.fields)
                ? `<dl class="cwp-dl">${s.fields.filter(f => String(f.value || '').trim()).map(f => `<dt>${esc(f.label)}</dt><dd>${fmt(f.value)}</dd>`).join('')}</dl>` : fmt(s.content)}</div></details>`).join('')}
            ${secs.some(s => s.enabled === false) ? `<p class="cw-hint">Switched off (not sent): ${esc(secs.filter(s => s.enabled === false).map(s => s.title).join(', '))}</p>` : ''}`
            : `<details class="cwp-dsec" open><summary>Description</summary><div class="cwp-rich">${fmt(dsnap.description)}</div></details>`}
        </div>
        <aside class="cw-aside cwp-daside">
          <section class="cw-box"><h4>Persona</h4>
            ${fact('Title', dsnap.title ? esc(dsnap.title) : '—')}
            ${fact('In use', isActive(av) ? 'Yes' : 'No')}
            ${fact('Tokens', `<span data-dtok>${S.tokens != null ? S.tokens.toLocaleString() : '…'}</span>`)}
            ${fact('Position', esc(POSITIONS.find(([v]) => v === dsnap.position)?.[1] || dsnap.position))}
            ${dsnap.position === 4 ? fact('Depth / role', `${dsnap.depth} · ${esc(ROLES.find(([v]) => v === dsnap.role)?.[1] || '')}`) : ''}
            ${fact('Lorebook', dsnap.lorebook ? esc(dsnap.lorebook) : 'None')}
            ${fact('Linked characters', connNames.length ? esc(connNames.join(', ')) : 'None')}
          </section>
          <section class="cw-box"><h4>Tags</h4>
            <div class="cwp-tags">${tags.map(t => `<span class="lrt-lib-tag cwp-tag"${tagStyleAttr({ name: t })}>${esc(t)}<button type="button" data-act="tag-rm" data-tag="${esc(t)}" aria-label="Remove ${esc(t)}">${icon('fa-xmark')}</button></span>`).join('') || '<span class="cw-hint">No tags yet</span>'}</div>
            <div class="cwp-tagadd"><input type="text" class="text_pole" list="cwp-taglist" placeholder="Add a tag…" maxlength="40"><datalist id="cwp-taglist">${allTags().map(t => `<option value="${esc(t.name)}">`).join('')}</datalist>
              <button type="button" class="cw-btn" data-act="tag-add">${icon('fa-plus')}</button></div>
          </section>
          <section class="cw-box"><h4>Versions</h4>
            ${st.list.length ? `<div class="cwp-vgroup">${st.list.map(x => `<div class="cwp-vrow${x.id === st.active ? ' is-on' : ''}"><span>${esc(x.label)}</span>${x.tag ? `<span class="cwp-vtag">${esc(x.tag)}</span>` : ''}${x.name ? `<span class="cwp-vname">as ${esc(x.name)}</span>` : ''}${x.id === st.active ? '<small>in use</small>' : ''}</div>`).join('')}</div>` : '<p class="cw-hint">No versions yet. Save as… starts one.</p>'}
          </section>
        </aside>
      </div>`;
}

/* ---------- Edit ---------- */
const area = (cls, value, attrs = '', rows = 3) => `<textarea class="${cls}" rows="${rows}" ${attrs}>${esc(value)}</textarea>`;
// 2.7.0: every field and free-text section has its own "open in a big editor" button, in the box's top-right corner.
const expandBtn = `<button type="button" class="cw-icon-btn cw-small cwp-fexp" data-act="fexpand" title="Open in a big editor" aria-label="Open in a big editor">${icon('fa-maximize')}</button>`;
function sectionHtml(s, i, n) {
    const isFields = Array.isArray(s.fields);
    const body = isFields
        ? `<ol class="cwp-fields" data-sid="${esc(s.id)}">${s.fields.map(f => `
            <li class="cwp-field" data-fid="${esc(f.id)}" data-sid="${esc(s.id)}">
              <span class="cwp-handle cwp-fhandle" draggable="true" title="Drag to move this field" aria-label="Move field">${icon('fa-grip-vertical')}</span>
              <input type="text" class="cwp-flabel text_pole" value="${esc(f.label)}" data-k="label" placeholder="Label" aria-label="Field label">
              <div class="cwp-fwrap">${area('cwp-fvalue text_pole', f.value, 'data-k="value" placeholder="…" aria-label="Field value"', 1)}${expandBtn}</div>
              <button type="button" class="cw-icon-btn cw-small" data-act="field-rm" title="Remove this field" aria-label="Remove field">${icon('fa-xmark')}</button>
            </li>`).join('')}</ol>
           <button type="button" class="cw-link" data-act="field-add">${icon('fa-plus')} Add field</button>`
        : `<div class="cwp-fwrap">${area('cwp-content text_pole', s.content, 'data-k="content" placeholder="Free text for this section"', 4)}${expandBtn}</div>`;
    return `<section class="cwp-sec${s.enabled === false ? ' is-off' : ''}${s.collapsed ? ' is-collapsed' : ''}" data-sid="${esc(s.id)}">
      <header class="cwp-sec-head">
        <span class="cwp-handle cwp-shandle" draggable="true" title="Drag to move this section" aria-label="Move section">${icon('fa-grip-lines')}</span>
        <button type="button" class="cw-icon-btn cw-small" data-act="sec-fold" title="${s.collapsed ? 'Open' : 'Fold'}" aria-expanded="${!s.collapsed}">${icon(s.collapsed ? 'fa-chevron-right' : 'fa-chevron-down')}</button>
        <input type="text" class="cwp-stitle text_pole" value="${esc(s.title)}" data-k="title" placeholder="Section title" aria-label="Section title">
        <small class="cwp-stok" data-stok="${esc(s.id)}"></small>
        <label class="cwp-on" title="Switched off sections aren't sent"><input type="checkbox" data-k="enabled"${s.enabled === false ? '' : ' checked'}><span>Sent</span></label>
        <button type="button" class="cw-icon-btn cw-small" data-act="sec-menu" title="Section options" aria-label="Section options">${icon('fa-ellipsis')}</button>
      </header>
      <div class="cwp-sec-body">${body}</div>
    </section>`;
    void i; void n;
}
function renderEdit() {
    const pane = q('[data-pane="edit"]'); if (!pane) return;
    const d = S.draft, list = d.sections.list || [];
    const tpls = templates();
    pane.innerHTML = `
      <div class="cwp-settings">
        <label class="cwp-f cwp-grow"><span>Title <small>(shown in lists, not sent)</small></span><input type="text" class="text_pole" data-g="title" value="${esc(d.title)}" maxlength="120"></label>
        <label class="cwp-f"><span>Position</span><select class="text_pole" data-g="position">${POSITIONS.map(([v, l]) => `<option value="${v}"${Number(d.position) === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="cwp-f cwp-depth"${Number(d.position) === 4 ? '' : ' hidden'}><span>Depth</span><input type="number" min="0" max="999" class="text_pole" data-g="depth" value="${esc(d.depth)}"></label>
        <label class="cwp-f cwp-depth"${Number(d.position) === 4 ? '' : ' hidden'}><span>Role</span><select class="text_pole" data-g="role">${ROLES.map(([v, l]) => `<option value="${v}"${Number(d.role) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <div class="cw-field cwp-core">
        <div class="cw-flabel"><label>${list.length ? 'Main description' : 'Description'}</label>${list.length ? '<small>Sent first, before the sections</small>' : ''}
          <span class="cw-ftools"><small class="cw-ftok" data-ctok></small><button type="button" class="cw-icon-btn cw-small" data-act="expand" title="Expand the editor" aria-label="Expand the editor">${icon('fa-maximize')}</button></span></div>
        ${area('cwp-coretext text_pole', d.sections.core, `data-g="core" placeholder="Who ${esc(personaName(S.av))} is."`, list.length ? 6 : 14)}
      </div>
      <div class="cwp-secs">${list.map((s, i) => sectionHtml(s, i, list.length)).join('')}</div>
      <div class="cwp-addsec">
        <select class="text_pole" data-g="tpl" aria-label="Kind of section">
          <option value="">Free text section</option>
          ${tpls.map(t => `<option value="${esc(t.name)}">${esc(t.name)} (${t.fields.length} fields)</option>`).join('')}
        </select>
        <button type="button" class="cw-btn" data-act="sec-add">${icon('fa-plus')}<span>Add section</span></button>
        <button type="button" class="cw-btn" data-act="sec-lib" title="Copy a section from the Sections library">${icon('fa-box-archive')}<span>From the library…</span></button>
        <button type="button" class="cw-link" data-act="tpl-manage">Manage templates…</button>
      </div>`;
    autosizeAll(pane);
    // 2.7.1: and again once the page has settled (phones lay out late; web fonts change line widths)
    requestAnimationFrame(() => { if (S.open) autosizeAll(pane); });
    document.fonts?.ready?.then(() => { if (S.open) autosizeAll(pane); });
    recount();
}
// 2.7.0: every box grows with its text, with no upper limit (it used to stop at 640px and hide the rest), the main
// description too. A hidden box (another tab, a folded section) measures as empty, so it is skipped and sized when it
// shows: renderEdit, and the width watcher below, which also re-fits the boxes when the editor gets wider or narrower.
function autosize(ta) {
    if (!ta?.isConnected || !ta.getClientRects().length) return;
    const sc = S.root?.querySelector('.cw-main'), top = sc?.scrollTop;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + ta.offsetHeight - ta.clientHeight}px`;
    if (sc && sc.scrollTop !== top) sc.scrollTop = top;
}
function autosizeAll(scope) { for (const ta of scope.querySelectorAll('textarea.cwp-fvalue, textarea.cwp-content, textarea.cwp-coretext')) autosize(ta); }
function watchWidth(pane) {
    if (typeof ResizeObserver !== 'function') { addEventListener('resize', () => { if (S.open) autosizeAll(pane); }); return; }
    let w = -1, raf = 0;
    new ResizeObserver(([en]) => {
        const nw = Math.round(en.contentRect.width);
        if (nw === w) return;   // only width: a box growing changes the height, which would loop
        w = nw;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => { if (S.open && nw) autosizeAll(pane); });
    }).observe(pane);
}
const secOf = sid => S.draft.sections.list.find(s => s.id === sid);
function syncContent(s) { if (Array.isArray(s.fields)) s.content = fieldsText(s.fields); }

function onEditInput(e) {
    const t = e.target;
    const g = t.dataset.g;
    if (g === 'title') S.draft.title = t.value;
    else if (g === 'core') S.draft.sections.core = t.value;
    else if (g === 'depth') S.draft.depth = Number(t.value) || 0;
    else if (g === 'position') { S.draft.position = Number(t.value); qa('.cwp-depth').forEach(x => { x.hidden = S.draft.position !== 4; }); }
    else if (g === 'role') S.draft.role = Number(t.value);
    else if (g === 'tpl') return;
    else {
        const secEl = t.closest('.cwp-sec'); if (!secEl) return;
        const s = secOf(secEl.dataset.sid); if (!s) return;
        const k = t.dataset.k;
        if (k === 'title') s.title = t.value;
        else if (k === 'enabled') { s.enabled = t.checked; secEl.classList.toggle('is-off', !t.checked); }
        else if (k === 'content') s.content = t.value;
        else if (k === 'label' || k === 'value') {
            const f = s.fields?.find(x => x.id === t.closest('.cwp-field')?.dataset.fid); if (!f) return;
            f[k] = t.value; syncContent(s);
        }
        if (t.tagName === 'TEXTAREA') autosize(t);
    }
    changed();
}

function sectionMenu(anchor, sid) {
    const list = S.draft.sections.list, i = list.findIndex(s => s.id === sid), s = list[i];
    if (!s) return;
    const items = [];
    if (i > 0) items.push({ label: 'Move up', icon: 'fa-arrow-up', run: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; renderEdit(); changed(); } });
    if (i < list.length - 1) items.push({ label: 'Move down', icon: 'fa-arrow-down', run: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; renderEdit(); changed(); } });
    if (Array.isArray(s.fields)) {
        items.push({ label: 'Save as a template', icon: 'fa-bookmark', run: () => { if (saveTemplate(s.title, s.fields.map(f => f.label))) toast(`Saved the template "${s.title}"`); else toast('Give the section a title and at least one field first.', 'warning'); } });
        items.push({ label: 'Turn into free text', icon: 'fa-align-left', run: () => { s.content = fieldsText(s.fields); s.fields = null; renderEdit(); changed(); } });
    } else {
        items.push({ label: 'Turn into fields ("Label: value" lines)', icon: 'fa-list', run: () => {
            s.fields = String(s.content || '').split('\n').filter(l => l.trim()).map(l => { const m = l.match(/^([^:]{1,60}):\s*(.*)$/); return { id: uid('f'), label: m ? m[1].trim() : 'Note', value: m ? m[2] : l }; });
            syncContent(s); renderEdit(); changed();
        } });
    }
    items.push({ label: 'Save to the Sections library', icon: 'fa-box-archive', run: () => { const x = saveToLibrary(s); toast(`Saved "${x.title || 'Section'}" to the Sections library`); } });
    if (window.Muse) items.push({ label: 'Work on it with Muse', icon: 'fa-wand-magic-sparkles', run: () => openAssistant({ attach: { kind: 'draftSection', title: s.title, get: () => clone(secOf(sid)), put: sec => { const t = secOf(sid); if (!t) return false; Object.assign(t, { title: sec.title || t.title, fields: sec.fields, content: sec.fields ? fieldsText(sec.fields) : sec.content }); renderEdit(); changed(); return true; } } }) });
    items.push({ label: 'Duplicate', icon: 'fa-clone', run: () => { const c = clone(s); c.id = uid('s'); c.title = `${s.title} (copy)`; (c.fields || []).forEach(f => { f.id = uid('f'); }); list.splice(i + 1, 0, c); renderEdit(); changed(); } });
    items.push({ sep: true });
    items.push({ label: 'Delete this section', icon: 'fa-trash-can', danger: true, run: async () => {
        if (sectionText(s).trim() && !await ctx().Popup.show.confirm(`Delete the section "${esc(s.title)}"?`, 'Its text goes too (until you save, Throw away brings it back).')) return;
        list.splice(i, 1); renderEdit(); changed(); renderSide();
    } });
    openMenu(anchor, items);
}

async function manageTemplates() {
    const { Popup, POPUP_TYPE } = ctx();
    const box = document.createElement('div');
    box.className = 'cwp-tpls';
    const paint = () => {
        box.innerHTML = `<h3>Section templates</h3><p class="cw-hint">A template is a section title and its field names. Save one from a section's ⋯ menu.</p>
          <ul>${templates().map(t => `<li><b>${esc(t.name)}</b>${t.builtin ? `<small>built in${t.edited ? ', changed' : ''}</small>` : '<small>yours</small>'}<span>${esc(t.fields.join(', '))}</span>
            <button type="button" class="menu_button" data-rm="${esc(t.name)}" title="Remove">${icon('fa-trash-can')}</button></li>`).join('')}</ul>
          <button type="button" class="menu_button" data-restore="1">Bring back the built-in templates</button>`;
    };
    box.addEventListener('click', e => {
        const rm = e.target.closest('[data-rm]'); if (rm) { removeTemplate(rm.dataset.rm); paint(); return; }
        if (e.target.closest('[data-restore]')) { restoreBuiltins(); paint(); }
    });
    paint();
    await new Popup(box, POPUP_TYPE.TEXT, '', { okButton: 'Close', wide: true, allowVerticalScrolling: true }).show();
    if (S.tab === 'edit') renderEdit();
}

/* drag and drop: a field moves only within its own section; a section moves among the sections */
function wireDrag(pane) {
    pane.addEventListener('dragstart', e => {
        const h = e.target.closest?.('.cwp-handle'); if (!h) return;
        const field = h.classList.contains('cwp-fhandle') ? h.closest('.cwp-field') : null;
        const sec = h.closest('.cwp-sec');
        S.drag = field ? { kind: 'field', sid: field.dataset.sid, fid: field.dataset.fid } : { kind: 'sec', sid: sec.dataset.sid };
        (field || sec).classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'cwp');
        try { e.dataTransfer.setDragImage(field || sec, 20, 20); } catch { /* old browser */ }
    });
    pane.addEventListener('dragover', e => {
        const d = S.drag; if (!d) return;
        const target = d.kind === 'field' ? e.target.closest?.(`.cwp-field[data-sid="${CSS.escape(d.sid)}"]`) : e.target.closest?.('.cwp-sec');
        qa('.is-drop-before, .is-drop-after').forEach(x => x.classList.remove('is-drop-before', 'is-drop-after'));
        if (!target) return;
        e.preventDefault();
        const r = target.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        target.classList.add(after ? 'is-drop-after' : 'is-drop-before');
    });
    pane.addEventListener('drop', e => {
        const d = S.drag; if (!d) return;
        e.preventDefault();
        const target = d.kind === 'field' ? e.target.closest?.(`.cwp-field[data-sid="${CSS.escape(d.sid)}"]`) : e.target.closest?.('.cwp-sec');
        const after = target?.classList.contains('is-drop-after');
        if (target) {
            if (d.kind === 'field') {
                const s = secOf(d.sid), arr = s.fields, from = arr.findIndex(f => f.id === d.fid);
                const [moved] = arr.splice(from, 1);
                let to = arr.findIndex(f => f.id === target.dataset.fid); if (after) to++;
                arr.splice(to, 0, moved); syncContent(s);
            } else {
                const arr = S.draft.sections.list, from = arr.findIndex(s => s.id === d.sid);
                if (target.dataset.sid !== d.sid) {
                    const [moved] = arr.splice(from, 1);
                    let to = arr.findIndex(s => s.id === target.dataset.sid); if (after) to++;
                    arr.splice(to, 0, moved);
                }
            }
            renderEdit(); changed();
        }
        endDrag();
    });
    pane.addEventListener('dragend', endDrag);
}
function endDrag() { S.drag = null; qa('.is-dragging, .is-drop-before, .is-drop-after').forEach(x => x.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after')); }

/* ---------- Preview ---------- */
function renderPreview() {
    const pane = q('[data-pane="preview"]'); if (!pane) return;
    const snap = draftSnap();
    pane.innerHTML = `${isDirty() ? '<p class="cwp-note">This includes your unsaved changes.</p>' : ''}
      <div class="cwp-preview-head"><small data-ptok>${S.tokens != null ? `${S.tokens.toLocaleString()} tokens` : ''}</small>
        <button type="button" class="cw-btn" data-act="copy">${icon('fa-copy')}<span>Copy</span></button></div>
      <pre class="cwp-preview">${esc(snap.description) || '<span class="cw-hint">Empty: the AI gets no description.</span>'}</pre>`;
}

/* ---------- tokens ---------- */
let countTimer = 0;
function recount() { clearTimeout(countTimer); countTimer = setTimeout(doCount, 400); }
async function countText(t) { if (!t) return 0; try { return await ctx().getTokenCountAsync(t); } catch { return Math.ceil(t.length / 4); } }
async function doCount() {
    if (!S.open) return;
    const snap = draftSnap();
    S.tokens = await countText(snap.description);
    if (!S.open) return;
    const meta = q('.cw-card-meta');
    if (meta) meta.innerHTML = `<span>${S.tokens.toLocaleString()} tokens</span>${isActive(S.av) ? '<span>In use</span>' : ''}`;
    const c = q('[data-ctok]'); if (c) c.textContent = `${(await countText(S.draft.sections.core)).toLocaleString()} tokens`;
    for (const s of S.draft.sections.list || []) { const el = q(`[data-stok="${CSS.escape(s.id)}"]`); if (el) el.textContent = s.enabled === false ? 'not sent' : `${(await countText(sectionText(s))).toLocaleString()} tokens`; }
    const p = q('[data-ptok]'); if (p) p.textContent = `${S.tokens.toLocaleString()} tokens`;
    const dt = q('[data-dtok]'); if (dt) dt.textContent = S.tokens.toLocaleString();
    renderChips();
}

/* ------------------------------------------------------------------ find */
function runFind(term) {
    const hits = [], needle = term.toLowerCase();
    const scan = (where, text) => { const hay = String(text || '').toLowerCase(); let i = hay.indexOf(needle); while (needle && i !== -1) { hits.push({ ...where, i }); i = hay.indexOf(needle, i + needle.length); } };
    if (term) {
        scan({ k: 'core' }, S.draft.sections.core);
        for (const s of S.draft.sections.list) {
            scan({ k: 'title', sid: s.id }, s.title);
            if (Array.isArray(s.fields)) for (const f of s.fields) { scan({ k: 'label', sid: s.id, fid: f.id }, f.label); scan({ k: 'value', sid: s.id, fid: f.id }, f.value); }
            else scan({ k: 'content', sid: s.id }, s.content);
        }
    }
    S.find = { term, hits, at: -1 };
    const b = q('[data-tab="edit"] .cw-hit'); if (b) { b.hidden = !hits.length; b.textContent = String(hits.length); }
    q('.cw-find-count').textContent = term ? (hits.length ? String(hits.length) : 'none') : '';
}
function findNext(back) {
    const f = S.find; if (!f.hits.length) return;
    f.at = (f.at + (back ? -1 : 1) + f.hits.length) % f.hits.length;
    const h = f.hits[f.at];
    if (S.tab !== 'edit') showTab('edit');
    if (h.sid) { const s = secOf(h.sid); if (s?.collapsed) { s.collapsed = false; renderEdit(); } }
    let el;
    if (h.k === 'core') el = q('.cwp-coretext');
    else if (h.k === 'title') el = q(`.cwp-sec[data-sid="${CSS.escape(h.sid)}"] .cwp-stitle`);
    else if (h.k === 'content') el = q(`.cwp-sec[data-sid="${CSS.escape(h.sid)}"] .cwp-content`);
    else el = q(`.cwp-field[data-fid="${CSS.escape(h.fid)}"] [data-k="${h.k}"]`);
    if (!el) return;
    el.focus(); el.setSelectionRange?.(h.i, h.i + f.term.length);
    el.scrollIntoView?.({ block: 'center' });
    q('.cw-find-count').textContent = `${f.at + 1} of ${f.hits.length}`;
}

/* ------------------------------------------------------------------ menus */
let menuEl = null;
function closeMenu() { menuEl?.remove(); menuEl = null; }
function openMenu(anchor, items) {
    closeMenu();
    menuEl = document.createElement('div');
    menuEl.className = 'cw-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML = items.map((it, i) => it.sep ? '<div class="cw-menu-sep"></div>' : `<button type="button" role="menuitem" class="cw-menu-item${it.danger ? ' cw-danger' : ''}" data-i="${i}">${icon(it.icon || 'fa-circle')}<span>${esc(it.label)}</span></button>`).join('');
    S.root.append(menuEl);
    const r = anchor.getBoundingClientRect(), w = Math.min(300, innerWidth - 16);
    menuEl.style.width = `${w}px`;
    menuEl.style.left = `${Math.min(Math.max(8, r.right - w), innerWidth - w - 8)}px`;
    const h = menuEl.offsetHeight;
    menuEl.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - 6 - h) : r.bottom + 6}px`;
    menuEl.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; const it = items[Number(b.dataset.i)]; closeMenu(); Promise.resolve(it.run?.()).catch(err => console.error(LOG, err)); });
    menuEl.querySelector('button')?.focus();
}

async function expandEditor(ta, title) {
    if (!ta) return;
    const c = ctx();
    const big = document.createElement('textarea');
    big.className = 'cw-expand-text text_pole';
    big.value = ta.value;
    big.addEventListener('input', () => { ta.value = big.value; ta.dispatchEvent(new Event('input', { bubbles: true })); });
    const wrap = document.createElement('div');
    wrap.className = 'cw-expand';
    wrap.innerHTML = `<h3>${esc(title)}</h3>`;
    wrap.append(big);
    const p = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: 'Done', allowVerticalScrolling: false });
    const done = p.show();
    setTimeout(() => big.focus(), 50);
    await done;
}

/* ------------------------------------------------------------------ gallery */
async function loadGallery({ fresh = false } = {}) {
    if (!S.open) return;
    try { await listPictures(S.av, S.galId, { fresh }); } catch (e) { console.warn(LOG, e); }
    renderGallery();
}
function renderGallery() {
    if (!S.open) return;
    const av = S.av, id = S.galId, files = cachedPictures(av, id) ?? [], g = galRec(av, id);
    const vs = versionState(av), vcur = vs.cur;
    q('.cwp-ids').innerHTML = vcur?.picture ? `<p class="cw-hint cwp-galnote">${icon('fa-id-badge')} The version in use, "${esc(vcur.label)}", wears a picture of its own: clicking a picture changes that version's picture. <button type="button" class="cw-link" data-act="ver-pic-clear">Go back to the usual picture</button></p>` : '';
    q('[data-count="gallery"]').textContent = files.length ? String(files.length) : '';
    qa('.cw-pic-step').forEach(b => { b.hidden = id !== currentIdentity(av) || files.length < 2; });
    q('.cw-gal-folder').textContent = `Folder: user/images/${folderFor(av, id)}`;
    const grid = q('.cw-gal-grid');
    grid.classList.toggle('is-busy', S.galBusy);
    grid.innerHTML = files.length ? files.map((f, i) => {
        const isCur = g.current === f, isOrig = g.original === f;
        return `<div class="cw-tile${isCur ? ' is-current' : ''}" data-file="${esc(f)}">
          <button type="button" class="cw-tile-img" data-act="gal-use" data-file="${esc(f)}" title="${isCur ? 'In use' : 'Use as the picture'}" aria-label="Use picture ${i + 1}"><img src="${esc(imageUrl(av, id, f))}" alt="" loading="lazy" decoding="async"></button>
          <span class="cw-badges">${isCur ? '<span class="cw-badge cw-badge-on">In use</span>' : ''}${isOrig ? '<span class="cw-badge">Original</span>' : ''}${g.base === f && !isCur ? '<span class="cw-badge">Usual</span>' : ''}${vs.list.filter(x => x.picture === f).map(x => `<span class="cw-badge" title="Worn by this version">${esc(x.label)}</span>`).join('')}</span>
          <span class="cw-tile-tools">
            <button type="button" class="cw-tile-btn" data-act="gal-view" data-file="${esc(f)}" title="View larger" aria-label="View larger">${icon('fa-magnifying-glass-plus')}</button>
            <button type="button" class="cw-tile-btn" data-act="gal-menu" data-file="${esc(f)}" title="Picture options" aria-label="Picture options">${icon('fa-ellipsis')}</button>
          </span></div>`;
    }).join('') : `<div class="cw-gal-empty">${icon('fa-images')}<p>No pictures yet. Add some and click one to make it ${esc(baseName(av))}'s picture. The picture the persona has now is kept here as "Original" the first time you change it.</p></div>`;
    if (S.tab === 'gallery') renderChips();
}
async function galleryJob(label, fn) {
    if (S.galBusy) return;
    S.galBusy = true; renderGallery();
    const el = q('.cw-status'); if (el) { el.textContent = label; el.classList.remove('is-dirty'); }
    try { await fn(); } catch (e) { console.error(LOG, e); toast(String(e?.message || e), 'error', 'Pictures'); }
    finally { S.galBusy = false; await loadGallery({ fresh: true }); renderStatus(); renderSide(); }
}
const usePic = (file, crop = false) => galleryJob('Changing picture…', async () => { await usePicture(S.av, S.galId, file, { crop }); q('.cw-pic-img').dataset.src = ''; });
/** 2.9.0: mark what the avatar is centered on (the picture in use). */
const markCenter = async () => { if (await editFocus('p', S.av, { file: galRec(S.av, MAIN).current })) toast('Avatar center saved', 'success'); };
function galleryMenu(anchor, file) {
    const av = S.av, id = S.galId, order = cachedPictures(av, id) ?? [], i = order.indexOf(file), g = galRec(av, id);
    const items = [];
    if (g.current !== file) items.push({ label: 'Use as the picture', icon: 'fa-check', run: () => usePic(file) });
    items.push({ label: 'Crop and use…', icon: 'fa-crop-simple', run: () => usePic(file, true) });
    if (g.current === file) items.push({ label: 'Avatar center…', icon: 'fa-crosshairs', run: () => markCenter() });
    // 3.0.0: a picture for the version in use only
    const vcur = versionState(av).cur;
    if (vcur && vcur.picture !== file) items.push({ label: `Use only in "${vcur.label}"`, icon: 'fa-id-badge', run: () => galleryJob('Changing picture…', async () => { await editVersion(av, vcur.id, { picture: file }); q('.cw-pic-img').dataset.src = ''; }) });
    if (vcur?.picture) items.push({ label: `"${vcur.label}": back to the usual picture`, icon: 'fa-rotate-left', run: () => act('ver-pic-clear') });
    items.push({ label: 'View larger', icon: 'fa-magnifying-glass-plus', run: () => viewPicture(file) });
    if (i > 0) items.push({ label: 'Move earlier', icon: 'fa-arrow-left', run: () => { movePicture(av, id, file, -1); renderGallery(); } });
    if (i >= 0 && i < order.length - 1) items.push({ label: 'Move later', icon: 'fa-arrow-right', run: () => { movePicture(av, id, file, 1); renderGallery(); } });
    items.push({ sep: true });
    items.push({ label: 'Delete from the gallery', icon: 'fa-trash-can', danger: true, run: async () => {
        if (await ctx().Popup.show.confirm('Delete this picture?', 'It is removed from the gallery folder. The persona\'s picture stays as it is.')) await galleryJob('Deleting…', () => deletePicture(av, id, file));
    } });
    openMenu(anchor, items);
}
async function viewPicture(file) {
    const c = ctx(), av = S.av, id = S.galId, order = cachedPictures(av, id) ?? [];
    let i = Math.max(0, order.indexOf(file));
    const wrap = document.createElement('div');
    wrap.className = 'cw-viewer';
    wrap.innerHTML = `<div class="cw-viewer-stage"><button type="button" class="cw-viewer-step" data-v="-1" aria-label="Previous">${icon('fa-chevron-left')}</button><img alt=""><button type="button" class="cw-viewer-step" data-v="1" aria-label="Next">${icon('fa-chevron-right')}</button></div>
      <div class="cw-viewer-bar"><small class="cw-viewer-n"></small><span class="cw-viewer-tag"></span><button type="button" class="menu_button cw-viewer-use">Use this picture</button></div>`;
    const img = wrap.querySelector('img');
    let popup;
    const show = () => {
        const f = order[i], g = galRec(av, id);
        img.src = imageUrl(av, id, f);
        wrap.querySelector('.cw-viewer-n').textContent = `${i + 1} of ${order.length}`;
        wrap.querySelector('.cw-viewer-tag').textContent = g.current === f ? 'In use' : g.original === f ? 'Original' : '';
        wrap.querySelector('.cw-viewer-use').disabled = g.current === f;
        wrap.querySelectorAll('.cw-viewer-step').forEach(b => { b.hidden = order.length < 2; });
    };
    wrap.addEventListener('click', e => {
        const s = e.target.closest('[data-v]');
        if (s) { i = (i + Number(s.dataset.v) + order.length) % order.length; show(); return; }
        if (e.target.closest('.cw-viewer-use')) { const f = order[i]; popup?.complete(c.POPUP_RESULT.AFFIRMATIVE); usePic(f); }
    });
    show();
    popup = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: 'Close', allowVerticalScrolling: false });
    await popup.show();
}

/* ------------------------------------------------------------------ actions */

async function saveNow() {
    if (!S.open) return false;
    S.status = 'saving'; renderStatus();
    try {
        const snap = draftSnap();
        applySnap(S.av, snap);
        // the version the persona is in keeps what was just saved
        const vs = versionState(S.av);
        if (vs.cur) updateVersion(S.av, vs.cur.id);
        const chk = await saveAndCheck(S.av);
        if (!chk.ok) throw new Error(`It didn't take: ${chk.why}. Reload SillyTavern (and close any other tab with it) and try again.`);
        S.saved = draftSnap();
        S.status = 'saved'; S.savedAt = Date.now();
        renderTop(); renderSide(); renderStatus();
        if (S.tab !== 'edit') renderPane();
        refreshLib();
        return true;
    } catch (e) {
        console.error(LOG, e);
        S.status = 'failed'; renderStatus();
        toast(String(e?.message || e), 'error', 'Not saved');
        return false;
    }
}

async function pickLorebook() {
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
    const names = [...(world_names || [])].sort((a, b) => a.localeCompare(b));
    const box = document.createElement('div');
    box.className = 'cwp-lore';
    box.innerHTML = `<h3>${esc(personaName(S.av))}'s lorebook</h3>
      <p class="cw-hint">The lorebook is part of the persona (and of each version). Save to keep the change.</p>
      <input type="search" class="text_pole" placeholder="Find a lorebook…" data-k="q" autocomplete="off">
      <select class="text_pole" size="10" data-k="book"><option value="">None</option>${names.map(n => `<option value="${esc(n)}"${n === S.draft.lorebook ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
      ${S.draft.lorebook ? `<button type="button" class="menu_button" data-open="1">${icon('fa-book-open')} Open ${esc(S.draft.lorebook)}</button>` : ''}`;
    const sel = box.querySelector('[data-k="book"]');
    box.querySelector('[data-k="q"]').addEventListener('input', e => { const t = e.target.value.toLowerCase(); for (const o of sel.options) o.hidden = !!t && !o.textContent.toLowerCase().includes(t); });
    let openIt = false;
    box.addEventListener('click', e => { if (e.target.closest('[data-open]')) { openIt = true; popup.complete(POPUP_RESULT.CANCELLED); } });
    const popup = new Popup(box, POPUP_TYPE.CONFIRM, '', { okButton: 'Link', cancelButton: 'Cancel' });
    const r = await popup.show();
    if (openIt) return openBook(S.draft.lorebook);
    if (r !== POPUP_RESULT.AFFIRMATIVE) return;
    if (sel.value === S.draft.lorebook) return;
    S.draft.lorebook = sel.value;
    changed(); renderSide();
    if (S.tab === 'details') renderDetails();
    toast(sel.value ? `Linked ${sel.value}. Save to keep it.` : 'Unlinked. Save to keep it.', 'info');
}
function openBook(name) {
    if (!name) return;
    if (window.Lorekeeper?.openWorkspace) window.Lorekeeper.openWorkspace(name); else openWorldInfoEditor(name);
}
async function loreAction(anchor) {
    if (!S.draft.lorebook) return pickLorebook();
    openMenu(anchor, [
        { label: `Open ${S.draft.lorebook}`, icon: 'fa-book-open', run: () => openBook(S.draft.lorebook) },
        { label: 'Change the lorebook…', icon: 'fa-link', run: () => pickLorebook() },
        { label: 'Unlink', icon: 'fa-link-slash', run: () => { S.draft.lorebook = ''; changed(); renderSide(); toast('Unlinked. Save to keep it.', 'info'); } },
    ]);
}

async function rename() {
    const cur = versionState(S.av).cur;
    const name = await ctx().Popup.show.input('Rename', cur?.name ? `The version in use, "${esc(cur.label)}", has a name of its own: this renames it in that version only. The usual name (${esc(baseName(S.av))}) is changed in Versions.` : 'The persona\'s name, as the AI sees it.', personaName(S.av));
    if (!name || name === personaName(S.av)) return;
    setName(S.av, name);
    await saveAndCheck(S.av);
    renderTop(); showTab(S.tab);
}

async function duplicate() {
    if (!await settle('duplicate it')) return;
    const av = S.av;
    const r = await ctx().executeSlashCommandsWithOptions(`/persona-duplicate persona="${av}"`, { handleParserErrors: true, handleExecutionErrors: true });
    const fresh = String(r?.pipe || '').trim();
    if (!fresh || !exists(fresh)) { toast('The persona could not be duplicated.', 'error'); return; }
    const mine = rec(av);
    if (mine) { const copy = cloneRec(mine); delete copy.gallery; copy.fav = false; store()[fresh] = copy; }
    setName(fresh, `${personaName(av)} (copy)`);
    touch();
    await saveAndCheck(fresh);
    closeEditor(true);
    await openPersonaEditor(fresh, S.tab);
    toast(`Made a copy: ${personaName(fresh)}`);
}

async function remove() {
    const av = S.av, name = personaName(av);
    const ok = await ctx().Popup.show.confirm(`Delete ${esc(name)}?`, `The persona, its description${(versionState(av).list.length ? ', its versions' : '')} go. Its pictures stay in user/images. This can't be undone.`);
    if (!ok) return;
    closeEditor(true);
    const r = await ctx().executeSlashCommandsWithOptions(`/persona-delete persona="${av}" silent=true`, { handleParserErrors: true, handleExecutionErrors: true });
    if (String(r?.pipe) !== 'true' && exists(av)) { toast(`${name} could not be deleted.`, 'error'); return; }
    delete store()[av];
    touch();
    refreshLib();
    toast(`Deleted ${name}`);
}

/** A new persona: SillyTavern's own (with its default picture), then opened here. */
export async function createPersona() {
    const name = String(await ctx().Popup.show.input('New persona', 'A name for the persona.', '') || '').trim();
    if (!name) return;
    return createPersonaFrom({ name });
}
/**
 * 3.0.0: make a persona from parts (Muse uses this): name, title, main description, sections. Opens it in the editor.
 * Resolves to its avatar, or null.
 */
export async function createPersonaFrom({ name, title = '', core = '', sections = [] } = {}) {
    name = String(name || '').trim();
    if (!name) return null;
    const av = `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '') || 'persona'}.png`;
    try {
        await initPersona(av, name, '', '');
        const blob = await (await fetch(default_user_avatar)).blob();
        const form = new FormData();
        form.append('avatar', new File([blob], 'avatar.png', { type: 'image/png' }));
        form.append('overwrite_name', av);
        const h = { ...ctx().getRequestHeaders() }; delete h['Content-Type']; delete h['content-type'];
        await fetch('/api/avatars/upload', { method: 'POST', headers: h, body: form, cache: 'no-cache' });
        const list = (sections || []).filter(Boolean);
        if (list.length || core || title) {
            const sec = list.length ? normSections({ core: String(core || ''), list }) : null;
            applySnap(av, { description: sec ? '' : String(core || ''), position: 0, depth: DEFAULT_DEPTH, role: 0, lorebook: '', title: String(title || ''), sections: sec });
        }
        try { await getUserAvatars(true, av); } catch { /* panel not ready */ }
        await saveAndCheck(av);
    } catch (e) { console.error(LOG, e); toast(`The persona could not be made: ${e.message || e}`, 'error'); return null; }
    refreshLib();
    await openPersonaEditor(av, 'edit');
    return av;
}

/** 2.8.1: copy text. Browsers offer navigator.clipboard only on https or localhost; over plain http (SillyTavern on the
    home network) the older way is used: select the text in a hidden box and copy that. */
async function copyOut(text) {
    if (window.isSecureContext && navigator.clipboard) {
        try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed: the older way */ }
    }
    const was = document.activeElement, box = document.createElement('textarea');
    box.value = text; box.readOnly = true;
    box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;';
    (document.querySelector('dialog[open]:last-of-type') ?? document.body).append(box);
    let ok = false;
    try { box.focus({ preventScroll: true }); box.select(); box.setSelectionRange(0, text.length); ok = document.execCommand('copy'); } catch { /* ok stays false */ }
    box.remove(); was?.focus?.({ preventScroll: true });
    return ok;
}

async function act(name, btn) {
    switch (name) {
        case 'back':
            if (window.matchMedia('(max-width: 760px)').matches && S.root.dataset.view === 'main') { S.root.dataset.view = 'list'; return; }
            return tryClose();
        case 'save': return saveNow();
        case 'saveas': {
            if (!await settle('save it as a new version')) return;
            const item = await saveAsDialog(S.av);
            if (item) { loadDraft(); S.galId = MAIN; renderAll(); showTab(S.tab); loadGallery({ fresh: true }); }
            return;
        }
        case 'rename': return rename();
        case 'fav': setFav(S.av, !isFav(S.av)); renderTop(); refreshLib(); return;
        case 'use': await setUserAvatar(S.av); toast(`Now using ${personaName(S.av)}`); renderSide(); refreshLib(); return;
        case 'pictures': return showTab('gallery');
        case 'pic-prev': case 'pic-next': { const f = neighbour(S.av, S.galId, name === 'pic-next' ? 1 : -1); if (f) usePic(f); return; }
        case 'lore': return loreAction(btn);
        case 'library': if (!await settle('leave')) return; closeEditor(true); if (!libOpen()) openPersonaLibrary(); return;
        case 'dupe': return duplicate();
        case 'delete': return remove();
        case 'expand': return expandEditor(q('.cwp-coretext'), S.draft.sections.list.length ? 'Main description' : 'Description');
        case 'fexpand': {
            const ta = btn.closest('.cwp-fwrap')?.querySelector('textarea'); if (!ta) return;
            const sec = secOf(btn.closest('.cwp-sec')?.dataset.sid);
            const label = btn.closest('.cwp-field')?.querySelector('.cwp-flabel')?.value.trim();
            await expandEditor(ta, [sec?.title?.trim() || 'Section', label].filter(Boolean).join(' · '));
            autosize(ta);
            return;
        }
        case 'sec-add': {
            const tpl = q('[data-g="tpl"]')?.value || '';
            const s = newSection(tpl);
            S.draft.sections.list.push(s);
            renderEdit(); changed(); renderSide();
            q(`.cwp-sec[data-sid="${CSS.escape(s.id)}"] .cwp-stitle`)?.focus();
            q(`.cwp-sec[data-sid="${CSS.escape(s.id)}"]`)?.scrollIntoView({ block: 'nearest' });
            return;
        }
        case 'sec-fold': { const s = secOf(btn.closest('.cwp-sec').dataset.sid); if (s) { s.collapsed = !s.collapsed; renderEdit(); changed(); } return; }
        case 'sec-menu': return sectionMenu(btn, btn.closest('.cwp-sec').dataset.sid);
        case 'field-add': {
            const s = secOf(btn.closest('.cwp-sec').dataset.sid); if (!s) return;
            const f = { id: uid('f'), label: '', value: '' };
            s.fields.push(f); renderEdit(); changed();
            q(`.cwp-field[data-fid="${CSS.escape(f.id)}"] .cwp-flabel`)?.focus();
            return;
        }
        case 'field-rm': {
            const li = btn.closest('.cwp-field'), s = secOf(li.dataset.sid); if (!s) return;
            s.fields = s.fields.filter(f => f.id !== li.dataset.fid); syncContent(s);
            renderEdit(); changed();
            return;
        }
        case 'tpl-manage': return manageTemplates();
        case 'sec-lib': {
            const sec = await pickFromLibrary();
            if (!sec) return;
            S.draft.sections.list.push(sec);
            renderEdit(); changed(); renderSide();
            q(`.cwp-sec[data-sid="${CSS.escape(sec.id)}"]`)?.scrollIntoView({ block: 'nearest' });
            toast(`Added "${sec.title || 'Section'}". Save to keep it.`, 'info');
            return;
        }
        case 'assistant': return openAssistant({ attach: { kind: 'persona', av: S.av, draft: () => draftSnap() } });
        case 'ver-pic-clear': { const vcur = versionState(S.av).cur; if (vcur?.picture) await galleryJob('Changing picture…', async () => { await editVersion(S.av, vcur.id, { picture: '' }); q('.cw-pic-img').dataset.src = ''; }); return; }
        case 'ver-look': { const vcur = versionState(S.av).cur; if (vcur && await versionLookDialog(S.av, vcur.id)) { q('.cw-pic-img').dataset.src = ''; renderTop(); renderSide(); loadGallery({ fresh: true }); } return; }
        case 'tag-add': { const inp = q('.cwp-tagadd input'); const v = inp?.value.trim(); if (v) { setTags(S.av, [...tagsOf(S.av), v]); renderDetails(); refreshLib(); q('.cwp-tagadd input')?.focus(); } return; }
        case 'tag-rm': setTags(S.av, tagsOf(S.av).filter(t => t !== btn.dataset.tag)); renderDetails(); refreshLib(); return;
        case 'copy': { const ok = await copyOut(draftSnap().description); toast(ok ? 'Copied' : 'Could not copy', ok ? undefined : 'warning'); return; }
        case 'gal-add': q('.cw-gal-file')?.click(); return;
        case 'pic-center': return markCenter();
        case 'gal-upload': q('.cwp-crop-file')?.click(); return;
        case 'gal-use': if (galRec(S.av, S.galId).current !== btn.dataset.file) usePic(btn.dataset.file); return;
        case 'gal-view': return viewPicture(btn.dataset.file);
        case 'gal-menu': return galleryMenu(btn, btn.dataset.file);
    }
}

function wire() {
    const root = S.root;
    root.addEventListener('click', e => {
        const t = e.target instanceof Element ? e.target : null; if (!t) return;
        const tab = t.closest('[data-tab]'); if (tab) { showTab(tab.dataset.tab); return; }
        const b = t.closest('[data-act]');
        if (b && root.contains(b) && !b.closest('.cw-menu')) { e.preventDefault(); Promise.resolve(act(b.dataset.act, b)).catch(err => { console.error(LOG, err); toast(String(err.message || err), 'error'); }); }
    });
    const edit = q('[data-pane="edit"]');
    edit.addEventListener('input', onEditInput);
    edit.addEventListener('change', e => { if (e.target.matches('select, input[type="checkbox"]')) onEditInput(e); });
    edit.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('cwp-tagadd')) e.preventDefault(); });
    wireDrag(edit);
    watchWidth(edit);
    edit.addEventListener('focusin', e => { if (e.target.tagName === 'TEXTAREA') autosize(e.target); });
    q('[data-pane="details"]').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('.cwp-tagadd')) { e.preventDefault(); act('tag-add'); } });
    wireBars(q('.cwp-verslot'), {
        before: async () => settle('switch versions'),
        onChange: () => { loadDraft(); S.galId = MAIN; renderAll(); showTab(S.tab); loadGallery({ fresh: true }); refreshLib(); },
    });
    const find = q('.cw-find input');
    find.addEventListener('input', () => runFind(find.value.trim()));
    find.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); findNext(e.shiftKey); } if (e.key === 'Escape') { e.stopPropagation(); find.value = ''; runFind(''); } });
    q('.cw-gal-file').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) galleryJob(`Adding ${files.length} picture${files.length > 1 ? 's' : ''}…`, () => addPictures(S.av, S.galId, files)); });
    q('.cwp-crop-file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) galleryJob('Adding the picture…', () => uploadAndUse(S.av, S.galId, f)); });
    const gal = q('.cw-gal');
    gal.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); gal.classList.add('is-drop'); } });
    gal.addEventListener('dragleave', e => { if (!gal.contains(e.relatedTarget)) gal.classList.remove('is-drop'); });
    gal.addEventListener('drop', e => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); gal.classList.remove('is-drop'); const files = [...e.dataTransfer.files].filter(f => (f.type || '').startsWith('image/')); if (files.length) galleryJob('Adding pictures…', () => addPictures(S.av, S.galId, files)); });
}

/* ------------------------------------------------------------------ chats follow their persona version */

async function followChat() {
    const c = ctx();
    if (c.extensionSettings?.CharacterWorkspace?.library?.followChat === false) return;
    let chat = ''; try { chat = c.getCurrentChatId?.() || ''; } catch { /* not ready */ }
    const av = activeAvatar();
    if (!chat || !av || !rec(av)) return;
    const st = versionState(av);
    if (!st.list.length) return;
    c.chatMetadata[META] ??= {};
    const want = c.chatMetadata[META][av];
    if (!want || !st.list.some(x => x.id === want)) {
        if (st.active && (c.chat?.length ?? 0) <= 1) { c.chatMetadata[META][av] = st.active; await c.saveMetadata?.(); }
        return;
    }
    if (want === st.active && !st.dirty) return;
    if (S.open && S.av === av && isDirty()) { toast(`This chat uses ${versionLabel(av, st.list.find(x => x.id === want))}, but the editor has unsaved changes, so ${personaName(av)} stayed as it is.`, 'warning'); return; }
    if (await switchTo(av, want, { fromChat: true, quiet: true })) {
        toast(`${personaName(av)}: using "${versionLabel(av, st.list.find(x => x.id === want))}" for this chat`, 'info');
        if (S.open && S.av === av) { loadDraft(); renderAll(); showTab(S.tab); loadGallery({ fresh: true }); }
        refreshLib();
    }
}

function onPersonaEvent() {
    if (!S.open) return;
    if (!exists(S.av)) { closeEditor(true); return; }
    renderTop(); renderSide();
    if (!isDirty()) { loadDraft(); if (S.tab !== 'gallery') renderPane(); }
}

export function initPersonaEditor() {
    setEditorApi({ open: openPersonaEditor, create: createPersona });
    setSecLibPersonaApi({ openWith: openPersonaEditorWith });
    const { eventSource, eventTypes: E } = ctx();
    if (E.CHAT_CHANGED) eventSource.on(E.CHAT_CHANGED, () => { followChat().catch(e => console.warn(LOG, e)); });
    if (E.PERSONA_CHANGED) eventSource.on(E.PERSONA_CHANGED, () => { onPersonaEvent(); followChat().catch(e => console.warn(LOG, e)); });
    for (const ev of [E.PERSONA_UPDATED, E.PERSONA_RENAMED, E.PERSONA_DELETED]) if (ev) eventSource.on(ev, () => setTimeout(onPersonaEvent, 20));
    document.addEventListener('cw-persona-picture', () => { if (S.open) { q('.cw-pic-img').dataset.src = ''; renderSide(); } });
    document.addEventListener('keydown', ev => {
        if (!S.open) return;
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); ev.stopImmediatePropagation(); saveNow(); return; }
        if (ev.key === 'Escape') {
            if (menuEl) { closeMenu(); ev.stopPropagation(); return; }
            if (document.querySelector('dialog[open]')) return;
            if (document.querySelector('.cw.cwsl') || ev.target.closest?.('.muse-panel')) return;   // the Sections library or Muse is on top
            ev.stopPropagation(); tryClose();
        }
    }, true);
    document.addEventListener('pointerdown', ev => { if (menuEl && !menuEl.contains(ev.target) && !ev.target.closest?.('[data-act="sec-menu"],[data-act="gal-menu"],[data-act="lore"]')) closeMenu(); }, true);
    window.addEventListener('beforeunload', e => { if (S.open && isDirty()) { e.preventDefault(); e.returnValue = ''; } });
}
export { askUnsaved };
void ensure; void DEFAULT_DEPTH; void refreshNativeList;
