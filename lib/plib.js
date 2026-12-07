// Character Workspace 2.2.0: the Library's Personas side. The same page as the characters' Library (cards, search,
// sorts, tags, favourites, details on the right), for personas. It shows in the Library's place when "Personas" is
// picked there (no chat open), or over everything when opened from the Persona Management button, the wand menu
// or /personas, while a chat is open.

import { ctx, isPhone, libRaw, setLibRaw, favMark, ensureCss } from './host.js';
import {
    esc, records, allTags, setFav, setTags, tagsOf, isActive, versionState, versionLabel, personaName, descOf, toast, LOG,
} from './pdata.js';
import { thumbUrl, avatarUrl, galRec, imageUrl } from './pgallery.js';
import { barHtml, wireBars, switchIdentityWithAsk } from './pversions.js';
import { drawFilterBar } from './filterchips.js';
import { tagStyleAttr, fitAllTags, tagFitWatcher } from './tagcolors.js';
import { setUserAvatar } from '../../../../personas.js';

const ROOT = 'cwp-lib';
const CLIP = 520;
const SORTS = [['used', 'Recently used'], ['name', 'Name (A–Z)'], ['name-desc', 'Name (Z–A)'], ['new', 'Newest'], ['old', 'Oldest'], ['versions', 'Most versions']];
const st = { recs: [], q: '', page: 1, open: null, full: new Set(), overlay: false, filters: false, allTags: false };
const P = () => ({ pSort: 'used', pView: 'all', pTag: '', ...libRaw() });
const setP = patch => setLibRaw(patch);
const root = () => document.getElementById(ROOT);
const recOf = key => st.recs.find(r => r.key === key);
const keyOf = av => st.recs.find(r => r.avatar === av && r.current)?.key || null;
/** The card's picture: the persona's own when the identity is in use, else that identity's picture in its gallery. */
function picOf(r, full = false) {
    if (!r.current) { const f = galRec(r.avatar, r.identity).current; if (f) return imageUrl(r.avatar, r.identity, f); }
    return full ? avatarUrl(r.avatar) : thumbUrl(r.avatar);
}
const sideOn = () => libRaw().sidebar === true;
const perPage = () => { const v = libRaw().perPage; return v && v !== 'auto' ? Number(v) || 50 : (isPhone() ? 20 : 50); };
const stamp = av => Number(String(av).match(/^(\d{10,})/)?.[1] || 0);
let editorApi = null;
/** peditor.js hands itself over here (open the editor, make a new persona). */
export function setEditorApi(api) { editorApi = api; }

function favIcon(on = true) {
    const { symbol: sym, pulse } = favMark();
    if (!sym) return `<i class="fa-${on ? 'solid' : 'regular'} fa-star"></i>`;
    return `<span class="lrt-lib-sym${on ? '' : ' is-off'}${on && pulse ? ' is-pulse' : ''}" aria-hidden="true">${esc(sym)}</span>`;
}
const tagChip = t => `<span class="lrt-lib-tag"${tagStyleAttr({ name: t })}>${esc(t)}</span>`;

/* ------------------------------------------------------------------ what shows */

function landingWanted() {
    const c = ctx();
    if (libRaw().on === false || libRaw().kind !== 'personas') return false;
    let chat = null; try { chat = c.getCurrentChatId?.(); } catch { /* not ready */ }
    return !chat && !c.groupId;
}
function visible() {
    const p = P();
    let list = st.recs;
    if (p.pView === 'fav') list = list.filter(r => r.fav);
    if (p.pView === 'versions') list = list.filter(r => r.verCount);
    if (p.pTag === '__none') list = list.filter(r => !r.tags.length);
    else if (p.pTag) list = list.filter(r => r.tags.includes(p.pTag));
    const words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) list = list.filter(r => words.every(w => r.hay.includes(w)));
    const by = {
        used: (a, b) => b.used - a.used || a.name.localeCompare(b.name), name: (a, b) => a.name.localeCompare(b.name), 'name-desc': (a, b) => b.name.localeCompare(a.name),
        new: (a, b) => stamp(b.avatar) - stamp(a.avatar), old: (a, b) => stamp(a.avatar) - stamp(b.avatar), versions: (a, b) => b.verCount - a.verCount || a.name.localeCompare(b.name),
    }[p.pSort] || ((a, b) => a.name.localeCompare(b.name));
    return [...list].sort(by);
}

/* ------------------------------------------------------------------ rendering */

function shell() {
    const side = sideOn();
    return `${side ? '<nav class="lrt-lib-side" aria-label="Persona filters"></nav>' : ''}
    <div class="lrt-lib-main">
      <div class="lrt-lib-bar">
        <label class="lrt-lib-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" class="text_pole" data-pl="q" placeholder="Search names, tags, descriptions, sections, versions…" autocomplete="off"></label>
        ${st.overlay ? '' : '<div class="lrt-lib-views cwp-kind" role="tablist" aria-label="Library"><button type="button" data-kind="chars">Characters</button><button type="button" data-kind="personas" class="is-on">Personas</button></div>'}
        <select class="text_pole" data-pl="sort" title="Order">${SORTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        ${side ? '<button type="button" class="lrt-lib-btn lrt-lib-filters" data-pact="filters"><i class="fa-solid fa-filter"></i> <span>Filters</span></button>' : `<select class="text_pole" data-pl="tag" title="Tag"></select>
        <div class="lrt-lib-views" role="tablist">
          <button type="button" data-pview="all">All</button>
          <button type="button" data-pview="fav"><span class="lrt-lib-favicon"></span> Favourites</button>
          <button type="button" data-pview="versions"><i class="fa-solid fa-code-branch"></i> With versions</button>
        </div>`}
        <span class="lrt-lib-count" aria-live="polite"></span>
        <span class="lrt-lib-make${side ? ' cwp-bar-make' : ''}">
          <button type="button" class="lrt-lib-btn lrt-lib-primary" data-pact="new" title="Make a new persona"><i class="fa-solid fa-user-plus"></i> <span>New persona</span></button>
          ${st.overlay ? '<button type="button" class="lrt-lib-btn lrt-lib-x" data-pact="shut" title="Close (Esc)" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>' : ''}
        </span>
      </div>
      <div class="cw-fbar" hidden aria-label="Filters in use"></div>
      <div class="lrt-lib-body" tabindex="-1"></div>
      <div class="lrt-lib-pager">
        <button type="button" class="lrt-lib-btn" data-pact="prev" aria-label="Previous page"><i class="fa-solid fa-chevron-left"></i></button>
        <span class="lrt-lib-pageinfo"></span>
        <button type="button" class="lrt-lib-btn" data-pact="next" aria-label="Next page"><i class="fa-solid fa-chevron-right"></i></button>
      </div>
    </div>
    <aside class="lrt-lib-detail${libRaw().details === 'wide' ? '' : ' is-side'}" hidden></aside>`;
}

function card(r) {
    return `<button type="button" class="lrt-lib-card cwp-card${st.open === r.key ? ' is-open' : ''}${r.active ? ' is-active' : ''}${r.isInc ? ' is-inc' : ''}${r.current ? '' : ' is-away'}" data-pkey="${esc(r.key)}" data-pav="${esc(r.avatar)}" title="${esc(r.name)}${r.isInc ? ` (an incarnation of ${esc(r.mainName)})` : ''}">
      <span class="lrt-lib-img"><img src="${esc(picOf(r))}" alt="" loading="lazy" decoding="async"></span>
      ${r.isInc || r.fav ? `<span class="cwp-tr">${r.isInc ? `<span class="cwp-incpill" title="An incarnation of ${esc(r.mainName)}">Incarnation</span>` : ''}${r.fav ? `<span class="lrt-lib-star" title="Favourite">${favIcon()}</span>` : ''}</span>` : ''}
      ${r.active ? '<span class="cwp-inuse" title="The persona in use">In use</span>' : ''}
      <span class="lrt-lib-text"><b>${esc(r.name)}</b>${r.isInc ? `<small class="cwp-of">of ${esc(r.mainName)}</small>` : ''}${r.verCount ? `<span class="lrt-lib-ver" title="${r.verCount} version${r.verCount > 1 ? 's' : ''}${r.current ? '' : ' · not in use'}"><i class="fa-solid ${r.incCount ? 'fa-masks-theater' : 'fa-code-branch'}"></i> ${esc(r.verLabel || 'not a saved version')}</span>` : ''}${r.title ? `<small>${esc(r.title)}</small>` : ''}<span class="lrt-lib-tags">${r.tags.map(tagChip).join('')}</span></span>
    </button>`;
}

function renderBody() {
    const el = root(); if (!el) return;
    const p = P(), body = el.querySelector('.lrt-lib-body');
    el.querySelectorAll('[data-pview]').forEach(b => b.classList.toggle('is-on', b.dataset.pview === p.pView));
    renderSide(); renderTagSelect();
    // 2.8.0: the filters in use, as chips above the cards
    const view = { fav: ['Favourites', 'fa-solid fa-star'], versions: ['With versions', 'fa-solid fa-code-branch'] }[p.pView];
    drawFilterBar(el.querySelector('.cw-fbar'), [
        ...(view ? [{ key: 'view', label: view[0], icon: view[1] }] : []),
        ...(p.pTag ? [{ key: 'tag', label: p.pTag === '__none' ? 'No tags' : p.pTag, icon: 'fa-solid fa-tag' }] : []),
    ]);
    const list = visible(), n = perPage(), pages = Math.max(1, Math.ceil(list.length / n));
    st.page = Math.min(Math.max(1, st.page), pages);
    const items = list.slice((st.page - 1) * n, st.page * n);
    el.querySelector('.lrt-lib-count').textContent = `${list.length} of ${st.recs.length}`;
    body.innerHTML = items.length ? `<div class="lrt-lib-grid">${items.map(card).join('')}</div>`
        : `<p class="lrt-lib-empty">${st.q ? 'Nothing matches.' : p.pView === 'fav' ? 'No favourite personas yet: tap the star in a persona\'s details.' : p.pView === 'versions' ? 'No persona has versions yet.' : 'No personas here.'}</p>`;
    fitAllTags(body);   // 2.3.1: one row of tags per card, the rest behind "+N", as on the Characters page
    const pager = el.querySelector('.lrt-lib-pager');
    pager.hidden = pages < 2;
    el.querySelector('.lrt-lib-pageinfo').textContent = `Page ${st.page} of ${pages}`;
    el.querySelector('[data-pact="prev"]').disabled = st.page <= 1;
    el.querySelector('[data-pact="next"]').disabled = st.page >= pages;
}
function renderTagSelect() {
    const sel = root()?.querySelector('[data-pl="tag"]'); if (!sel) return;
    const p = P(), tags = allTags(), none = st.recs.filter(r => !r.tags.length).length;
    sel.innerHTML = '<option value="">Every tag</option>' + tags.map(t => `<option value="${esc(t.name)}">${esc(t.name)} (${t.count})</option>`).join('') + (none && tags.length ? `<option value="__none">No tags (${none})</option>` : '');
    sel.value = tags.some(t => t.name === p.pTag) || p.pTag === '__none' ? p.pTag : '';
}
function renderSide() {
    const nav = root()?.querySelector('.lrt-lib-side'); if (!nav) return;
    const p = P(), tags = allTags();
    const row = (attrs, icon, label, n, on) => `<button type="button" class="lrt-lib-srow${on ? ' is-on' : ''}" ${attrs}><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(label)}</span>${n == null ? '' : `<small>${n}</small>`}</button>`;
    const shown = st.allTags ? [...tags] : tags.slice(0, 14);
    const cur = tags.find(t => t.name === p.pTag);   // 2.8.0: the tag in use comes first, with an ×
    if (cur) { const i = shown.indexOf(cur); if (i >= 0) shown.splice(i, 1); shown.unshift(cur); }
    nav.innerHTML = `<div class="cwp-side-head">
        ${st.overlay ? '<button type="button" class="lrt-lib-btn cwp-back" data-pact="shut" title="Close (Esc)" aria-label="Close"><i class="fa-solid fa-arrow-left"></i></button>' : ''}
        <h2 class="cwp-side-title">Personas</h2>
      </div>
      <button type="button" class="lrt-lib-btn lrt-lib-primary cwp-side-new" data-pact="new"><i class="fa-solid fa-user-plus"></i> New persona</button>
      <h4>Show</h4>
      ${[['all', 'fa-users', 'All personas', st.recs.length], ['fav', 'fa-star', 'Favourites', st.recs.filter(r => r.fav).length], ['versions', 'fa-code-branch', 'With versions', st.recs.filter(r => r.verCount).length]]
          .map(([v, i, l, n]) => row(`data-psview="${v}"`, i, l, n, p.pView === v && !p.pTag)).join('')}
      ${tags.length ? `<h4>Tags</h4><div class="lrt-lib-schips">${shown.map(t => `<button type="button" class="lrt-lib-schip${p.pTag === t.name ? ' is-on' : ''}" data-ptag="${esc(t.name)}"${tagStyleAttr({ name: t.name })}>${esc(t.name)}<small>${t.count}</small>${p.pTag === t.name ? '<i class="fa-solid fa-xmark cw-fx" aria-hidden="true"></i>' : ''}</button>`).join('')}
        ${tags.length > 14 ? `<button type="button" class="lrt-lib-schip lrt-lib-smore" data-pact="alltags">${st.allTags ? 'Fewer tags' : `All ${tags.length} tags…`}</button>` : ''}</div>` : ''}`;
    root().classList.toggle('is-filtering', st.filters);
}

function fmt(text, name) {
    const user = name || 'You';
    let h = esc(String(text || '').trim()).replace(/\{\{user\}\}|<user>/gi, esc(user)).replace(/\{\{char\}\}|<char>/gi, 'the character');
    h = h.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    return h.split(/\n{2,}/).map(x => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('');
}
function clipped(key, text, name) {
    const t = String(text || '').trim();
    if (!t) return '<p class="lrt-lib-meta">No description.</p>';
    if (st.full.has(key) || t.length <= CLIP + 80) return fmt(t, name);
    return fmt(t.slice(0, CLIP).replace(/\s+\S*$/, '') + '…', name) + `<button type="button" class="lrt-lib-more" data-pact="more" data-k="${key}">Show all <i class="fa-solid fa-chevron-down"></i></button>`;
}
const whenTxt = t => {
    if (!t) return 'Never';
    const d = new Date(t);
    return new Date().toDateString() === d.toDateString() ? 'today, ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

let tokenCache = new Map();
async function tokens(av, text) {
    const k = `${av}|${text.length}|${text.slice(0, 40)}`;
    if (tokenCache.has(k)) return tokenCache.get(k);
    let n; try { n = await ctx().getTokenCountAsync(text); } catch { n = Math.ceil(text.length / 4); }
    tokenCache.set(k, n);
    return n;
}

function renderDetail() {
    const el = root(); if (!el) return;
    const aside = el.querySelector('.lrt-lib-detail');
    const picked = st.open && recOf(st.open);
    const r = picked || (!isPhone() && libRaw().details !== 'wide' ? (st.recs.find(x => x.active) || st.recs[0]) : null);
    st.shown = r?.key || null;
    el.classList.toggle('has-detail', !!r);
    el.querySelectorAll('.lrt-lib-card.is-open').forEach(c => c.classList.remove('is-open'));
    if (!r) { aside.hidden = true; aside.innerHTML = ''; return; }
    if (picked) el.querySelector(`.lrt-lib-card[data-pkey="${CSS.escape(r.key)}"]`)?.classList.add('is-open');
    const d = r.current ? (descOf(r.avatar) || {}) : { description: r.description };
    const conn = r.connections;
    const fact = (k, v) => `<div class="lrt-lib-fact"><span>${k}</span><b>${v}</b></div>`;
    const tools = `<button type="button" class="lrt-lib-btn" data-pact="edit" title="Edit" aria-label="Edit"><i class="fa-solid fa-pen"></i><span class="lrt-lib-blabel">Edit</span></button>
      <button type="button" class="lrt-lib-btn" data-pact="fav" title="${r.fav ? 'Unfavourite' : 'Favourite'}" aria-label="${r.fav ? 'Unfavourite' : 'Favourite'}">${favIcon(r.fav)}<span class="lrt-lib-blabel">${r.fav ? 'Unfavourite' : 'Favourite'}</span></button>
      ${picked ? '<button type="button" class="lrt-lib-btn lrt-lib-x" data-pact="close" title="Close" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>' : ''}`;
    aside.hidden = false;
    aside.innerHTML = `
      <div class="lrt-lib-hero">
        <img class="lrt-lib-heroimg" src="${esc(picOf(r, true))}" alt="" decoding="async" onerror="this.src='${esc(thumbUrl(r.avatar))}'">
        <div class="lrt-lib-herotools">${tools}</div>
        <div class="lrt-lib-herotext">
          <h2>${esc(r.name)}${r.fav ? ` <span class="lrt-lib-favmark">${favIcon()}</span>` : ''}</h2>
          ${r.isInc ? `<p class="cwp-htitle"><span class="cwp-incpill">Incarnation</span> of ${esc(r.mainName)}</p>` : ''}
          ${r.title ? `<p class="cwp-htitle">${esc(r.title)}</p>` : ''}
          <div class="lrt-lib-tags">${r.tags.map(tagChip).join('')}<button type="button" class="lrt-lib-tag cwp-tagadd" data-pact="tags" title="Tags">${r.tags.length ? '<i class="fa-solid fa-pen"></i>' : '+ tag'}</button></div>
        </div>
      </div>
      <div class="lrt-lib-dscroll">
        ${r.current ? barHtml(r.avatar) : `<p class="cwp-away">${esc(r.name)} isn't the identity in use right now: ${esc(personaName(r.avatar))} is. This shows ${esc(r.name)} as last used${r.verLabel ? ` ("${esc(r.verLabel)}")` : ''}.</p>`}
        <div class="lrt-lib-factlist">
          ${fact('In use', r.active ? 'Yes' : r.current ? 'No' : `No: ${esc(personaName(r.avatar))} is`)}
          ${fact('Last used', esc(whenTxt(r.used)))}
          ${fact('Tokens', '<span data-ptok>…</span>')}
          ${fact('Lorebook', r.lorebook ? esc(r.lorebook) : 'None')}
          ${fact('Linked characters', conn || 'None')}
        </div>
        <details class="lrt-lib-sec" open><summary><span>Description</span><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></summary><div class="lrt-lib-rich">${clipped(`d:${r.key}`, d.description, r.name)}</div></details>
      </div>
      <div class="lrt-lib-dfoot">
        ${r.current ? `<button type="button" class="lrt-lib-btn lrt-lib-primary lrt-lib-chat" data-pact="use"${r.active ? ' disabled' : ''}><i class="fa-solid ${r.active ? 'fa-check' : 'fa-user-check'}"></i> ${r.active ? 'In use' : 'Use this persona'}</button>`
            : `<button type="button" class="lrt-lib-btn lrt-lib-primary lrt-lib-chat" data-pact="become"><i class="fa-solid fa-masks-theater"></i> Switch to ${esc(r.name)}</button>`}
        <button type="button" class="lrt-lib-btn" data-pact="edit"><i class="fa-solid fa-pen-ruler"></i> ${r.current ? 'Open in the persona editor' : `Switch to ${esc(r.name)} and edit`}</button>
      </div>`;
    wireBars(aside, { onChange: () => refresh() });
    tokens(r.key, String(d.description || '')).then(n => { const t = aside.querySelector('[data-ptok]'); if (t && st.shown === r.key) t.textContent = n.toLocaleString(); });
}

function renderAll() {
    const el = root(); if (!el) return;
    el.querySelector('[data-pl="sort"]').value = P().pSort;
    el.querySelectorAll('.lrt-lib-favicon').forEach(x => { x.innerHTML = favIcon(true); });
    renderBody(); renderDetail();
}

/* ------------------------------------------------------------------ behaviour */

async function editTags(av) {
    const now = tagsOf(av).join(', ');
    const known = allTags().map(t => t.name);
    const v = await ctx().Popup.show.input(`Tags for ${esc(personaName(av))}`, `Separate tags with commas.${known.length ? ` In use: ${esc(known.join(', '))}` : ''}`, now);
    if (v == null) return;
    setTags(av, String(v).split(','));
}

async function act(name, btn) {
    const r = st.shown ? recOf(st.shown) : null, av = r?.avatar;
    switch (name) {
        case 'new': await editorApi?.create?.(); break;
        case 'shut': close(); break;
        case 'prev': st.page--; renderBody(); break;
        case 'next': st.page++; renderBody(); break;
        case 'close': st.open = null; renderDetail(); break;
        case 'more': st.full.add(btn.dataset.k); renderDetail(); break;
        case 'filters': st.filters = !st.filters; renderSide(); break;
        case 'alltags': st.allTags = !st.allTags; renderSide(); break;
        case 'fav': if (av) { setFav(av, !r.fav); refresh(); } break;
        case 'tags': if (av) { await editTags(av); refresh(); } break;
        case 'use': if (av) { btn.disabled = true; await setUserAvatar(av); toast(`Now using ${personaName(av)}`); refresh(); } break;
        case 'become': if (av) { btn.disabled = true; if (await switchIdentityWithAsk(av, r.identity)) st.open = keyOf(av); refresh(); } break;
        case 'edit': if (av) {
            // an incarnation not in use is edited by switching to it first
            if (!r.current && !await switchIdentityWithAsk(av, r.identity)) break;
            await editorApi?.open?.(av);
        } break;
    }
}

function wire(el) {
    el.addEventListener('click', e => {
        const k = e.target.closest('[data-kind]');
        if (k) { if (k.dataset.kind === 'chars') { setP({ kind: 'chars' }); unmount(); window.CharacterWorkspace?.updateLibrary?.({ rebuild: true }); } return; }
        const b = e.target.closest('[data-pact]');
        if (b && el.contains(b)) { act(b.dataset.pact, b).catch(err => { console.error(LOG, err); toast(String(err.message || err), 'error'); }); return; }
        const uf = e.target.closest('[data-unf]');   // 2.8.0: the × on a filter chip
        if (uf) { const f = uf.dataset.unf; setP({ ...(f !== 'view' && { pTag: '' }), ...(f !== 'tag' && { pView: 'all' }) }); st.page = 1; renderBody(); return; }
        const v = e.target.closest('[data-pview]');
        if (v) { setP({ pView: v.dataset.pview }); st.page = 1; renderBody(); return; }
        const sv = e.target.closest('[data-psview]');
        if (sv) { setP({ pView: sv.dataset.psview, pTag: '' }); st.page = 1; st.filters = false; renderBody(); return; }
        const tg = e.target.closest('[data-ptag]');
        if (tg) { setP({ pTag: P().pTag === tg.dataset.ptag ? '' : tg.dataset.ptag }); st.page = 1; st.filters = false; renderBody(); return; }
        if (st.filters && !e.target.closest('.lrt-lib-side')) { st.filters = false; renderSide(); }
        const c = e.target.closest('.lrt-lib-card');
        if (!c) return;
        if (st.open === c.dataset.pkey) { st.open = null; renderDetail(); return; }
        st.open = c.dataset.pkey; st.full.clear(); renderDetail();
        el.querySelector('.lrt-lib-dscroll')?.scrollTo(0, 0);
    });
    el.addEventListener('dblclick', e => { const c = e.target.closest('.lrt-lib-card'); if (!c) return; st.open = c.dataset.pkey; st.shown = c.dataset.pkey; act('edit'); });
    let t = 0;
    el.querySelector('[data-pl="q"]').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; st.page = 1; renderBody(); }, 150); });
    el.addEventListener('change', e => {
        const k = e.target.dataset.pl; if (!k) return;
        if (k === 'sort') { setP({ pSort: e.target.value }); st.page = 1; renderBody(); }
        if (k === 'tag') { setP({ pTag: e.target.value }); st.page = 1; renderBody(); }
    });
    el.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (st.filters) { st.filters = false; renderSide(); }
        else if (st.open) { st.open = null; renderDetail(); }
        else if (st.overlay) close();
        e.stopPropagation();
    });
}

const tagResize = tagFitWatcher(() => root()?.querySelector('.lrt-lib-body'));
function mount(overlay) {
    unmount();
    ensureCss('lrt-css-library', 'css/library.css');
    ensureCss('cwp-css', 'css/personas.css');
    st.overlay = !!overlay;
    const el = document.createElement('div');
    el.id = ROOT;
    el.className = `lrt-lib cwp-lib${overlay ? ' is-overlay' : ''}`;
    el.innerHTML = shell();
    document.body.appendChild(el);
    document.documentElement.classList.add(overlay ? 'cwp-over-open' : 'cwp-lib-open');
    wire(el);
    st.recs = records();
    renderAll();
    const body = el.querySelector('.lrt-lib-body'); if (body) tagResize.observe(body);
    if (overlay) el.querySelector('[data-pl="q"]')?.focus();
}
function unmount() {
    tagResize.disconnect();
    root()?.remove();
    document.documentElement.classList.remove('cwp-lib-open', 'cwp-over-open');
    st.open = null; st.filters = false;
}
export const isOpen = () => !!root();
export function close() { unmount(); updatePersonaLibrary(); }

/** Open the Personas page over everything (from a chat). */
export function openPersonaLibrary(focus) {
    if (root() && !st.overlay) { if (focus && keyOf(focus)) { st.open = keyOf(focus); renderDetail(); } return; }
    mount(true);
    if (focus && keyOf(focus)) { st.open = keyOf(focus); renderDetail(); }
}

/** Re-read the personas and redraw (after an edit anywhere). */
export function refresh() {
    if (!root()) return;
    const sc = root().querySelector('.lrt-lib-body')?.scrollTop || 0;
    st.recs = records();
    if (st.open && !recOf(st.open)) st.open = null;
    renderAll();
    const b = root().querySelector('.lrt-lib-body'); if (b) b.scrollTop = sc;
}

let raf = 0;
/** The landing page: shown in the Library's place when "Personas" is picked and no chat is open. */
export function updatePersonaLibrary() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
        if (st.overlay && root()) { refresh(); return; }
        if (!landingWanted()) { if (root() && !st.overlay) unmount(); return; }
        if (!root()) mount(false); else refresh();
    });
}

export function initPersonaLibrary() {
    const { eventSource, eventTypes: E } = ctx();
    for (const ev of [E.APP_READY, E.CHAT_CHANGED, E.SETTINGS_LOADED]) if (ev) eventSource.on(ev, () => { if (st.overlay && root() && ev === E.CHAT_CHANGED) refresh(); else updatePersonaLibrary(); });
    for (const ev of [E.PERSONA_CHANGED, E.PERSONA_UPDATED, E.PERSONA_DELETED, E.PERSONA_RENAMED, E.PERSONA_CREATED]) if (ev) eventSource.on(ev, () => setTimeout(refresh, 30));
    document.addEventListener('cw-persona-picture', () => refresh());
    document.addEventListener('cw-lib-kind', () => updatePersonaLibrary());
    updatePersonaLibrary();
}
