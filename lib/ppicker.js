// Character Workspace 2.4.0: the quick persona picker on the message bar.
//
// A button at the end of the message bar's left icon row (like SillyTavern's Quick Persona and Persona Library's
// switcher), showing the persona in use. It opens a small panel: search, then one row per persona and one per
// incarnation (as on the Personas page), favourites first, then by last used. A row's arrow opens its versions.
// Picking a row uses that persona (and switches to that incarnation); picking a version also switches to it, which
// the open chat then remembers.

import { ctx, cwSettings, ensureCss } from './host.js';
import { esc, records, versionsOf, activeAvatar, personaName, toast, LOG, MAIN, currentIdentity, versionLabel } from './pdata.js';
import { thumbUrl, galRec, imageUrl } from './pgallery.js';
import { switchWithAsk, switchIdentityWithAsk } from './pversions.js';
import { setUserAvatar } from '../../../../personas.js';

const BTN = 'cwp-quick';
const PANEL = 'cwp-quick-panel';
const st = { q: '', open: new Set(), busy: false };
let editorApi = null, libApi = null;
export function setPickerApis(editor, lib) { editorApi = editor; libApi = lib; }

const enabled = () => cwSettings().quickPersona !== false;
const panel = () => document.getElementById(PANEL);
function picOf(r) {
    if (!r.current) { const f = galRec(r.avatar, r.identity).current; if (f) return imageUrl(r.avatar, r.identity, f); }
    return thumbUrl(r.avatar);
}

/* ---------- the button ---------- */
export function mountButton() {
    let b = document.getElementById(BTN);
    if (!enabled()) { b?.remove(); closePanel(); return; }
    const host = document.getElementById('leftSendForm') || document.getElementById('send_form');
    if (!host) return;
    if (!b) {
        b = document.createElement('div');
        b.id = BTN;
        b.className = 'interactable cwp-quick-btn';
        b.tabIndex = 0;
        b.setAttribute('role', 'button');
        b.innerHTML = '<img alt="">';
        b.addEventListener('click', e => { e.stopPropagation(); togglePanel(); });
        b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePanel(); } });
        host.append(b);
    }
    refreshButton();
}
export function refreshButton() {
    const b = document.getElementById(BTN); if (!b) return;
    const av = activeAvatar();
    const img = b.querySelector('img');
    if (av) {
        const src = thumbUrl(av);
        if (img.getAttribute('src') !== src) img.src = src;
        img.hidden = false;
        const vs = versionsOf(av), cur = vs.list.find(x => x.id === vs.active);
        const label = `Persona: ${personaName(av)}${cur ? ` · ${cur.label}` : ''}`;
        b.title = label; b.setAttribute('aria-label', label);
    } else {
        img.hidden = true;
        b.title = 'Pick a persona';
    }
    b.classList.toggle('is-none', !av);
    if (panel()) renderList();
}

/* ---------- the panel ---------- */
function togglePanel() { if (panel()) closePanel(); else openPanel(); }
export function closePanel() { panel()?.remove(); document.getElementById(BTN)?.classList.remove('is-open'); }

function openPanel() {
    ensureCss('cwp-css', 'css/personas.css');
    const btn = document.getElementById(BTN); if (!btn) return;
    st.q = ''; st.open.clear();
    const p = document.createElement('div');
    p.id = PANEL;
    p.className = 'cwp-quick-panel';
    p.setAttribute('role', 'dialog');
    p.setAttribute('aria-label', 'Pick a persona');
    p.innerHTML = `
      <div class="cwp-q-head"><label class="cwp-q-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" placeholder="Find a persona, incarnation or version…" autocomplete="off" aria-label="Find"></label></div>
      <div class="cwp-q-list" role="listbox"></div>
      <div class="cwp-q-foot">
        <button type="button" class="cwp-q-fbtn" data-q="edit"><i class="fa-solid fa-pen"></i> Edit this persona</button>
        <button type="button" class="cwp-q-fbtn" data-q="all"><i class="fa-solid fa-users-rectangle"></i> All personas</button>
      </div>`;
    document.body.append(p);
    btn.classList.add('is-open');
    place();
    wire(p);
    renderList();
    const cur = p.querySelector('.cwp-q-row.is-active'); cur?.scrollIntoView({ block: 'nearest' });
    if (!window.matchMedia('(pointer: coarse)').matches) p.querySelector('input').focus();
}
function place() {
    const p = panel(), b = document.getElementById(BTN); if (!p || !b) return;
    const form = document.getElementById('send_form')?.getBoundingClientRect() || b.getBoundingClientRect();
    const r = b.getBoundingClientRect();
    const phone = innerWidth <= 760;
    const w = phone ? innerWidth - 16 : Math.min(380, innerWidth - 16);
    p.style.width = `${w}px`;
    p.style.left = `${phone ? 8 : Math.min(Math.max(8, r.left - 8), innerWidth - w - 8)}px`;
    const floor = Math.min(form.top, innerHeight) - 8;   // the panel's bottom edge: just above the message bar
    p.style.maxHeight = `${Math.max(160, Math.min(floor - 16, innerHeight * 0.7))}px`;
    // 2.8.2: placed from the top, never with "bottom": on phones SillyTavern puts a transform on <html>, which is 0px tall
    // there, so "bottom" counted from the top of the screen and the panel opened out of sight above it. The translate
    // keeps the bottom edge in place as the list grows and shrinks; then it is nudged by whatever <html> is off by.
    p.style.bottom = 'auto'; p.style.transform = 'translateY(-100%)'; p.style.top = `${floor}px`;
    const at = p.getBoundingClientRect(), off = floor - at.bottom, offX = parseFloat(p.style.left) - at.left;
    if (Math.abs(off) > 1) p.style.top = `${floor + off}px`;
    if (Math.abs(offX) > 1) p.style.left = `${parseFloat(p.style.left) + offX}px`;
}

function rowsFor() {
    const words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
    let recs = records();
    const versionsHit = new Map();   // key -> ids of the versions whose name or tag matches
    if (words.length) {
        recs = recs.filter(r => {
            const hits = versionsOf(r.avatar).list.filter(x => (x.identity || MAIN) === r.identity && words.every(w => `${x.label} ${x.tag || ''}`.toLowerCase().includes(w)));
            if (hits.length) versionsHit.set(r.key, new Set(hits.map(x => x.id)));
            return hits.length || words.every(w => r.hay.includes(w));
        });
    }
    // a version's name found: its persona first; otherwise the one in use, favourites, then by last used
    recs.sort((a, b) => (versionsHit.has(b.key) - versionsHit.has(a.key)) || (b.active - a.active) || (b.fav - a.fav) || (b.used - a.used) || a.name.localeCompare(b.name) || (a.isInc - b.isInc));
    return { recs, versionsHit };
}

function renderList() {
    const p = panel(); if (!p) return;
    const list = p.querySelector('.cwp-q-list');
    const { recs, versionsHit } = rowsFor();
    const av = activeAvatar();
    if (!recs.length) { list.innerHTML = '<p class="cwp-q-empty">Nothing matches.</p>'; return; }
    list.innerHTML = recs.map(r => {
        const vs = versionsOf(r.avatar), mine = vs.list.filter(x => (x.identity || MAIN) === r.identity);
        const open = st.open.has(r.key) || versionsHit.has(r.key);
        const activeRow = r.avatar === av && r.current;
        const curVer = r.current ? vs.list.find(x => x.id === vs.active) : null;
        return `<div class="cwp-q-item${open ? ' is-open' : ''}" data-key="${esc(r.key)}">
          <div class="cwp-q-row${activeRow ? ' is-active' : ''}" role="option" aria-selected="${activeRow}" tabindex="-1" data-pick="${esc(r.key)}">
            <img src="${esc(picOf(r))}" alt="" loading="lazy">
            <span class="cwp-q-text"><b>${esc(r.name)}</b>
              <small>${r.isInc ? `<span class="cwp-incpill">Incarnation</span> of ${esc(r.mainName)}` : esc(r.title || '')}${mine.length ? `${r.isInc || r.title ? ' · ' : ''}${esc((r.current ? curVer?.label : r.verLabel) || 'not a saved version')}` : ''}</small></span>
            ${r.fav ? '<i class="fa-solid fa-star cwp-q-fav" title="Favourite"></i>' : ''}
            ${activeRow ? '<i class="fa-solid fa-check cwp-q-check" title="In use"></i>' : ''}
            ${mine.length > 1 || (mine.length && !r.current) ? `<button type="button" class="cwp-q-more" data-more="${esc(r.key)}" title="${open ? 'Hide versions' : `${mine.length} version${mine.length > 1 ? 's' : ''}`}" aria-expanded="${open}"><span>${mine.length}</span><i class="fa-solid fa-chevron-${open ? 'up' : 'down'}"></i></button>` : ''}
          </div>
          ${open ? `<div class="cwp-q-vers">${mine.filter(x => !versionsHit.has(r.key) || st.open.has(r.key) || versionsHit.get(r.key).has(x.id)).map(x => {
              const on = r.avatar === av && x.id === vs.active && r.current;
              return `<button type="button" class="cwp-q-ver${on ? ' is-active' : ''}" data-ver="${esc(x.id)}" data-av="${esc(r.avatar)}"><i class="fa-solid fa-code-branch"></i><span>${esc(x.label)}</span>${x.tag ? `<span class="cwp-vtag">${esc(x.tag)}</span>` : ''}${on ? '<i class="fa-solid fa-check cwp-q-check"></i>' : ''}</button>`;
          }).join('')}</div>` : ''}
        </div>`;
    }).join('');
}

async function pickRow(key) {
    const r = records().find(x => x.key === key); if (!r) return;
    if (r.avatar === activeAvatar() && r.current) return;   // already in use
    if (r.avatar !== activeAvatar()) await setUserAvatar(r.avatar);
    if (!r.current) await switchIdentityWithAsk(r.avatar, r.identity);
    toast(`Now using ${personaName(r.avatar)}`, 'success');
}
async function pickVersion(av, id) {
    if (av !== activeAvatar()) await setUserAvatar(av);
    await switchWithAsk(av, id);
}

function wire(p) {
    const input = p.querySelector('input');
    input.addEventListener('input', () => { st.q = input.value; renderList(); });
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); const first = p.querySelector('.cwp-q-row'); if (first) run(() => pickRow(first.dataset.pick)); }
        if (e.key === 'ArrowDown') { e.preventDefault(); p.querySelector('.cwp-q-row')?.focus(); }
    });
    p.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); closePanel(); document.getElementById(BTN)?.focus(); return; }
        if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.target === input) return;
        const all = [...p.querySelectorAll('.cwp-q-row, .cwp-q-ver')], i = all.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        const next = all[i + (e.key === 'ArrowDown' ? 1 : -1)];
        if (next) next.focus(); else if (e.key === 'ArrowUp') input.focus();
    });
    p.addEventListener('click', e => {
        const more = e.target.closest('[data-more]');
        if (more) { const k = more.dataset.more; st.open.has(k) ? st.open.delete(k) : st.open.add(k); renderList(); p.querySelector(`[data-key="${CSS.escape(k)}"] .cwp-q-more`)?.focus(); return; }
        const v = e.target.closest('[data-ver]');
        if (v) { run(() => pickVersion(v.dataset.av, v.dataset.ver)); return; }
        const row = e.target.closest('[data-pick]');
        if (row) { run(() => pickRow(row.dataset.pick)); return; }
        const f = e.target.closest('[data-q]');
        if (f?.dataset.q === 'edit') { closePanel(); editorApi?.(activeAvatar()); }
        if (f?.dataset.q === 'all') { closePanel(); libApi?.(); }
    });
    p.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.cwp-q-row')) { e.preventDefault(); run(() => pickRow(e.target.dataset.pick)); } });
}
async function run(fn) {
    if (st.busy) return;
    st.busy = true; panel()?.classList.add('is-busy');
    try { await fn(); closePanel(); } catch (e) { console.error(LOG, e); toast(String(e?.message || e), 'error'); }
    finally { st.busy = false; panel()?.classList.remove('is-busy'); refreshButton(); }
}

export function initPicker() {
    mountButton();
    const { eventSource, eventTypes: E } = ctx();
    for (const ev of [E.PERSONA_CHANGED, E.PERSONA_UPDATED, E.PERSONA_RENAMED, E.PERSONA_DELETED, E.SETTINGS_UPDATED, E.CHAT_CHANGED]) if (ev) eventSource.on(ev, () => setTimeout(refreshButton, 30));
    if (E.APP_READY) eventSource.on(E.APP_READY, mountButton);
    document.addEventListener('cw-persona-picture', () => { const img = document.querySelector(`#${BTN} img`); if (img) img.removeAttribute('src'); refreshButton(); });
    document.addEventListener('pointerdown', e => { if (panel() && !e.target.closest(`#${PANEL}, #${BTN}, dialog, .popup, #toast-container`)) closePanel(); }, true);
    window.addEventListener('resize', () => place());
    void currentIdentity;
}
