// Character Workspace 2.2.0: bringing personas over from Persona Library (and Persona Management Extended).
//
// Copied once, at the first start with this version (and again from the settings panel): sections (the text the
// persona has is left exactly as it is), section templates, favourites and the picture galleries. Variants and
// Additional Descriptions aren't turned into anything on their own: they go on a review list, where each one can
// become a version, be added to the persona, or be thrown away. Nothing in Persona Library's own data is changed.

import { ctx, cwSettings } from './host.js';
import {
    esc, uid, toast, LOG, MAIN, exists, personaName, descOf, store, ensure, touch, normSections, compose, snapshot, sectionText,
    applySnap, saveAndCheck, addVersionSnap, setFav, clone,
} from './pdata.js';
import { adoptFolder } from './pgallery.js';
import { doneKey, personaLibrarySource } from './slim.js';

// 2.6.0: while bringing over again after the settings were archived, Persona Library's settings come from the archive
let SRC = null;
const es = () => SRC || ctx().extensionSettings || {};
export const reviewList = () => (cwSettings().personaReview ??= []);
export const reviewCount = () => reviewList().filter(x => exists(x.av)).length;

/** Copy what Persona Library kept. Returns a short report. */
/** The settings panel's "Bring over again": reads the archive when Persona Library's settings were moved out. */
export async function importPersonaLibraryAgain(opts) {
    SRC = await personaLibrarySource();
    try { return importPersonaLibrary(opts); } finally { SRC = null; }
}

export function importPersonaLibrary({ quiet = false } = {}) {
    const E = es(), report = { sections: 0, differs: [], templates: 0, favs: 0, galleries: 0, blocks: 0, incarnations: 0 };
    // sections (only for personas that don't already have sections here)
    for (const [av, raw] of Object.entries(E.personaLibrarySections || {})) {
        if (!exists(av) || !raw || !Array.isArray(raw.sections) || !raw.sections.length) continue;
        const r = ensure(av);
        if (r.sections?.list?.length) continue;
        const sec = normSections({ core: raw.core ?? '', list: raw.sections });
        r.sections = sec;
        report.sections++;
        if (compose(sec) !== String(descOf(av)?.description ?? '')) report.differs.push(personaName(av));
    }
    // templates
    const t = E.personaLibrary?.sectionTemplates;
    if (t && typeof t === 'object') {
        const mine = cwSettings().personaTemplates ??= { custom: [], edited: {}, hidden: [] };
        mine.custom ??= []; mine.edited ??= {}; mine.hidden ??= [];
        for (const c of t.custom || []) if (c?.name && Array.isArray(c.fields) && !mine.custom.some(x => x.name === c.name)) { mine.custom.push({ name: c.name, fields: [...c.fields] }); report.templates++; }
        for (const [k, v] of Object.entries(t.edited || {})) if (Array.isArray(v) && !mine.edited[k]) { mine.edited[k] = [...v]; report.templates++; }
        for (const h of t.hidden || []) if (!mine.hidden.includes(h)) mine.hidden.push(h);
    }
    // favourites
    for (const av of E.personaLibrary?.favorites || []) if (exists(av)) { setFav(av, true); report.favs++; }
    // galleries
    for (const [av, g] of Object.entries(E.personaLibraryGallery || {})) {
        if (!exists(av) || !g?.folder || !Array.isArray(g.images) || !g.images.length) continue;
        if (store()[av]?.gallery?.[MAIN]?.folder) continue;
        const file = im => String(im?.path || '').split('/').pop();
        const order = g.images.map(file).filter(Boolean);
        adoptFolder(av, MAIN, g.folder, { order, current: file(g.images.find(im => im.key === g.currentKey)) || null });
        report.galleries++;
    }
    report.incarnations = Object.values(E.personaLibraryIncarnations || {}).filter(x => (x?.slots?.length || 0) > 1).length;
    report.blocks = collectBlocks();
    cwSettings().plImported = Date.now();
    touch();
    if (!quiet) toast(`Brought over ${report.sections} persona${report.sections === 1 ? '' : 's'} with sections, ${report.galleries} galler${report.galleries === 1 ? 'y' : 'ies'}${report.templates ? ` and ${report.templates} template change${report.templates === 1 ? '' : 's'}` : ''}. ${reviewCount()} alternate description${reviewCount() === 1 ? '' : 's'} to review.`, 'success', 'Persona Library');
    return report;
}

/** Variants (Persona Library) and Additional Descriptions (PME), onto the review list. Returns how many were added. */
function collectBlocks() {
    const E = es(), list = reviewList();
    const seen = new Set(list.map(x => doneKey(x.av, x.text)));
    for (const x of cwSettings().personaReviewDone || []) seen.add(x);
    let n = 0;
    const add = (av, title, text, on, source) => {
        text = String(text || '').trim();
        if (!text || !exists(av)) return;
        const k = doneKey(av, text);
        if (seen.has(k)) return;
        seen.add(k);
        list.push({ id: uid('r'), av, title: String(title || 'Untitled').trim(), text, on: !!on, source, choice: '' });
        n++;
    };
    const fromVariants = new Set();
    for (const [av, v] of Object.entries(E.personaLibraryVariants || {})) {
        for (const node of v?.nodes || []) {
            if (node.kind === 'group') for (const c of node.children || []) add(av, `${node.title} › ${c.title}`, c.content, node.enabled !== false && c.enabled, 'Persona Library');
            else add(av, node.title, node.content, node.enabled, 'Persona Library');
            fromVariants.add(av);
        }
    }
    for (const [av, d] of Object.entries(ctx().powerUserSettings?.persona_descriptions || {})) {
        if (fromVariants.has(av)) continue;
        for (const b of d?.pme?.blocks || []) {
            if (b.type === 'group') for (const it of b.items || []) add(av, `${b.title} › ${it.title}`, it.text, b.enabled !== false && it.enabled !== false, 'PME');
            else add(av, b.title, b.text, b.enabled !== false, 'PME');
        }
    }
    return n;
}

/** Looks like a whole character sheet rather than an add-on. */
function looksFull(text) {
    const heads = (text.match(/^[A-Z][A-Z &/'-]{3,}$/gm) || []).length;
    return text.length > 1500 || heads >= 3;
}

const CHOICES = [
    ['', 'Decide later'],
    ['replace', 'Make a version: this replaces the description'],
    ['addon', 'Make a version: the description plus this'],
    ['section', 'Add to the persona now, as a section'],
    ['drop', 'Throw it away'],
];

/** The review window: every block, by persona, with what to do with it. */
export async function openReview() {
    const { Popup, POPUP_TYPE } = ctx();
    const box = document.createElement('div');
    box.className = 'cwp-review';
    const open = new Set();
    const paint = () => {
        const items = reviewList().filter(x => exists(x.av));
        const by = new Map();
        for (const x of items) { if (!by.has(x.av)) by.set(x.av, []); by.get(x.av).push(x); }
        const groups = [...by.entries()].sort((a, b) => personaName(a[0]).localeCompare(personaName(b[0])));
        const decided = items.filter(x => x.choice).length;
        box.innerHTML = `
          <h3>Alternate descriptions to review</h3>
          <p class="cw-hint">These came from Persona Library's Variants (or Persona Management Extended's Additional Descriptions). Nothing is sent to the AI from here. Choose what each becomes, then Apply. Anything left on "Decide later" stays on this list.</p>
          <div class="cwp-rev-bar">
            <input type="search" class="text_pole" data-r="q" placeholder="Find…" autocomplete="off">
            <select class="text_pole" data-r="bulk"><option value="">Set every undecided full description to…</option><option value="replace">a version (replaces the description)</option><option value="addon">a version (description plus this)</option></select>
            <span class="cw-grow-x"></span><b>${items.length} left · ${decided} decided</b>
            <button type="button" class="menu_button cwp-pop-main" data-r="apply"${decided ? '' : ' disabled'}><i class="fa-solid fa-check"></i> Apply ${decided || ''}</button>
          </div>
          ${groups.length ? groups.map(([av, xs]) => `
            <section class="cwp-rev-p" data-av="${esc(av)}">
              <h4><img src="${esc(ctx().getThumbnailUrl('persona', av))}" alt=""><span>${esc(personaName(av))}</span><small>${xs.length} block${xs.length > 1 ? 's' : ''}</small></h4>
              ${xs.map(x => `<article class="cwp-rev-item${x.choice ? ' is-decided' : ''}" data-rid="${esc(x.id)}" data-hay="${esc(`${personaName(av)} ${x.title} ${x.text}`.toLowerCase())}">
                <div class="cwp-rev-top"><b>${esc(x.title)}</b>
                  <small>${x.text.length.toLocaleString()} characters · ${x.on ? 'was on' : 'was off'} · ${esc(x.source)}${looksFull(x.text) ? ' · looks like a whole description' : ''}</small>
                  <select class="text_pole" data-r="choice">${CHOICES.map(([v, l]) => `<option value="${v}"${x.choice === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
                <div class="cwp-rev-text${open.has(x.id) ? ' is-open' : ''}">${esc(open.has(x.id) ? x.text : x.text.slice(0, 360))}${x.text.length > 360 && !open.has(x.id) ? '…' : ''}</div>
                ${x.text.length > 360 ? `<button type="button" class="cw-link" data-r="more">${open.has(x.id) ? 'Show less' : 'Show all'}</button>` : ''}
              </article>`).join('')}
            </section>`).join('') : '<p class="lrt-lib-empty">Nothing left to review.</p>'}`;
        filter();
    };
    const filter = () => {
        const t = (box.querySelector('[data-r="q"]')?.value || '').trim().toLowerCase();
        box.querySelectorAll('.cwp-rev-item').forEach(a => { a.hidden = !!t && !a.dataset.hay.includes(t); });
        box.querySelectorAll('.cwp-rev-p').forEach(s => { s.hidden = ![...s.querySelectorAll('.cwp-rev-item')].some(a => !a.hidden); });
    };
    box.addEventListener('input', e => { if (e.target.dataset.r === 'q') filter(); });
    box.addEventListener('change', e => {
        const r = e.target.dataset.r;
        if (r === 'choice') { const x = reviewList().find(y => y.id === e.target.closest('[data-rid]').dataset.rid); if (x) { x.choice = e.target.value; touch(); } const q = box.querySelector('[data-r="q"]').value; paint(); box.querySelector('[data-r="q"]').value = q; filter(); }
        if (r === 'bulk' && e.target.value) { for (const x of reviewList()) if (!x.choice && looksFull(x.text)) x.choice = e.target.value; touch(); paint(); }
    });
    box.addEventListener('click', async e => {
        const b = e.target.closest('[data-r]'); if (!b) return;
        if (b.dataset.r === 'more') { const id = b.closest('[data-rid]').dataset.rid; open.has(id) ? open.delete(id) : open.add(id); const sc = box.parentElement?.scrollTop; paint(); if (box.parentElement && sc != null) box.parentElement.scrollTop = sc; }
        if (b.dataset.r === 'apply') { b.disabled = true; await applyReview(); paint(); }
    });
    paint();
    await new Popup(box, POPUP_TYPE.TEXT, '', { okButton: 'Close', wide: true, large: true, allowVerticalScrolling: true }).show();
}

/** Carry out every decision on the review list. */
export async function applyReview() {
    const list = reviewList(), done = cwSettings().personaReviewDone ??= [];
    const touched = new Set();
    let n = 0;
    for (const x of [...list]) {
        if (!x.choice || !exists(x.av)) continue;
        try {
            const now = snapshot(x.av);
            if (x.choice === 'replace') addVersionSnap(x.av, { label: x.title, snap: { ...now, description: x.text, sections: null } });
            else if (x.choice === 'addon') {
                const snap = clone(now);
                if (snap.sections) { snap.sections.list.push({ id: uid('s'), title: x.title, enabled: true, collapsed: false, fields: null, content: x.text }); snap.description = compose(normSections(snap.sections)); }
                else snap.description = [now.description.trim(), x.text].filter(Boolean).join('\n\n');
                addVersionSnap(x.av, { label: x.title, snap });
            } else if (x.choice === 'section') {
                const snap = clone(now);
                snap.sections = snap.sections ? normSections(snap.sections) : { core: now.description, list: [] };
                snap.sections.list.push({ id: uid('s'), title: x.title, enabled: true, collapsed: false, fields: null, content: x.text });
                applySnap(x.av, snap);
            }
            if (x.choice !== '') { list.splice(list.indexOf(x), 1); done.push(doneKey(x.av, x.text)); touched.add(x.av); n++; }
        } catch (e) { console.error(LOG, e); toast(`${personaName(x.av)} · ${x.title}: ${e.message || e}`, 'error'); }
    }
    touch();
    let ok = true;
    for (const av of touched) { const c = await saveAndCheck(av); if (!c.ok) ok = false; }
    toast(ok ? `Done: ${n} block${n === 1 ? '' : 's'}. ${reviewCount()} left to review.` : 'Some changes may not have saved. Reload SillyTavern and check.', ok ? 'success' : 'warning');
    window.CharacterWorkspace?.refreshPersonas?.();
    return n;
}

/** First start: bring things over once (silently when there's nothing). */
export function autoImport() {
    const s = cwSettings();
    if (s.plImported) return null;
    const E = es();
    const has = Object.keys(E.personaLibrarySections || {}).length || Object.keys(E.personaLibraryVariants || {}).length || Object.keys(E.personaLibraryGallery || {}).length
        || Object.values(ctx().powerUserSettings?.persona_descriptions || {}).some(d => d?.pme?.blocks?.length);
    if (!has) { s.plImported = Date.now(); return null; }
    return importPersonaLibrary({ quiet: true });
}
void sectionText;
