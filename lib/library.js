// 3.27: the Library (with libdata.js and libactions.js), Yggdrasil's own landing page. When no chat is open it shows every character as a
// card (search, sorts, tag folders, favourites, duplicates, picking several at once); tapping a card
// opens its details on the right. The page exists only while it is showing, holds one page of cards,
// and uses SillyTavern's thumbnails, so it costs nothing while you chat.

import { ctx, isPhone, assetUrl, libRaw, setLibRaw, favMark, cwSettings } from './host.js';
import { SORTS, buildRecords, countTokens, findDuplicates, reshuffle, search, sort, tagData, tokenEstimate, tokensOf, DUPE_KINDS, DUPE_ORDER, dupeSummary, markDiff, pairKey } from './libdata.js';
import { addTag, adoptOldFavourites, openChat, openEditor, remove, removeTag, setFavourite } from './libactions.js';
import { barHtml, versionsOn, wireBars } from './versions.js';
import { drawFilterBar } from './filterchips.js';
import { openFind } from './cardsearch.js';
import { openQuickEdit } from './quickedit.js';
import { tagStyleAttr, fitAllTags, tagFitWatcher } from './tagcolors.js';

const ROOT = 'lrt-lib';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DEFAULTS = { on: true, sort: 'chatted', view: 'all', tag: '', perPage: 'auto', drawerCards: true, panelCards: true, details: 'side', sidebar: false };
const RECENT_DAYS = 30;   // 3.35: Recently chatted = a chat in the last 30 days
const CLIP = 520;         // 3.35: first message and description show this many characters until opened in full
export const libSettings = () => ({ ...DEFAULTS, ...libRaw() });
function setLib(patch) { setLibRaw(patch); }

const st = { overlay: false, records: [], q: '', page: 1, open: null, selecting: false, picked: new Set(), counting: null, dupes: null, dupeKind: '', full: new Set(), chats: new Map(), chatPick: '', allTags: false, filters: false };
const sideOn = () => libSettings().sidebar === true;
const layoutSig = () => `${libSettings().sidebar === true}|${libSettings().details}`;
const PER_PAGE = [10, 20, 50, 100];   // 3.36.1 (was 12, 24, 48, 96: an old choice takes the nearest)
const perChoice = () => { const v = libSettings().perPage; if (v === 'auto') return 'auto'; const n = Number(v) || 50; return String(PER_PAGE.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a))); };
const perPage = () => { const v = perChoice(); return v === 'auto' ? (isPhone() ? 20 : 50) : Number(v); };
const root = () => document.getElementById(ROOT);
const recOf = avatar => st.records.find(r => r.avatar === avatar);
/** 3.28: the favourite mark from Interface → Favourite mark (e.g. ♥), or a star when none is set. */
function favIcon(on = true) {
    const { symbol: sym, pulse } = favMark();
    if (!sym) return `<i class="fa-${on ? 'solid' : 'regular'} fa-star"></i>`;
    return `<span class="lrt-lib-sym${on ? '' : ' is-off'}${on && pulse ? ' is-pulse' : ''}" aria-hidden="true">${esc(sym)}</span>`;
}

/** Another library extension already drawing a landing page: leave the page to it. */
function otherLibraryOn() {
    const c = ctx(), off = c.extensionSettings?.disabledExtensions || [];
    const acl = c.extensionSettings?.['another-character-library'];
    return !!(acl?.enabled && !off.some(x => /Another-Character-Library/i.test(x)) && document.getElementById('another-character-library-root'));
}

function shouldShow() {
    const c = ctx();
    if (!libSettings().on) return false;
    let chat = null; try { chat = c.getCurrentChatId?.(); } catch { /* not ready */ }
    return !chat && !c.groupId && libSettings().kind !== 'personas' && (c.characters || []).length > 0 && !otherLibraryOn();
}

function ensureSheet() {
    if (document.getElementById('lrt-css-library')) return;
    const l = document.createElement('link');
    l.id = 'lrt-css-library'; l.rel = 'stylesheet'; l.href = assetUrl('css/library.css');
    document.head.appendChild(l);
}

// ------------------------------------------------------------------ rendering
function shell() {
    const sorts = SORTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    const side = sideOn();
    return `${side ? '<nav class="lrt-lib-side" aria-label="Library filters"></nav>' : ''}
    <div class="lrt-lib-main">
      <div class="lrt-lib-bar">
        ${st.overlay ? '<button type="button" class="lrt-lib-btn lrt-lib-x lrt-lib-close" data-act="close-lib" title="Back to your chat (Esc)" aria-label="Back to your chat"><i class="fa-solid fa-arrow-left"></i></button>' : ''}
        <label class="lrt-lib-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" class="text_pole" data-lib="q" placeholder="Search names, tags, notes, descriptions…" autocomplete="off"></label>
        <div class="lrt-lib-views cwp-kind" role="tablist" aria-label="Library"><button type="button" data-kind="chars" class="is-on">Characters</button><button type="button" data-kind="personas">Personas</button></div>
        <select class="text_pole" data-lib="sort" title="Order">${sorts}</select>
        ${side ? '<button type="button" class="lrt-lib-btn lrt-lib-filters" data-act="filters"><i class="fa-solid fa-filter"></i> <span>Filters</span></button>' : `<select class="text_pole" data-lib="tag" title="Folder (a tag)"></select>
        <div class="lrt-lib-views" role="tablist">
          <button type="button" data-view="all">All</button>
          <button type="button" data-view="fav"><span class="lrt-lib-favicon"></span> Favourites</button>
          <button type="button" data-view="dupes"><i class="fa-solid fa-clone"></i> Duplicates</button>
        </div>`}
        <button type="button" class="lrt-lib-btn" data-act="select" title="Pick several characters"><i class="fa-solid fa-square-check"></i> <span>Select</span></button>
        <span class="lrt-lib-count" aria-live="polite"></span>
        <span class="lrt-lib-make">
          <button type="button" class="lrt-lib-btn lrt-lib-primary" data-act="new" title="Make a new character"><i class="fa-solid fa-user-plus"></i> <span>New</span></button>
          <button type="button" class="lrt-lib-btn" data-act="import" title="Import cards from files (PNG, JSON, CHARX, YAML, BYAF)"><i class="fa-solid fa-file-import"></i> <span>Import</span></button>
          <button type="button" class="lrt-lib-btn" data-act="import-url" title="Find characters: search card sites, or paste links (Alt+click: SillyTavern's own link box)" aria-label="Find characters"><i class="fa-solid fa-cloud-arrow-down"></i></button>
          <button type="button" class="lrt-lib-btn" data-act="group" title="Make a new group chat"><i class="fa-solid fa-users-gear"></i> <span>Group</span></button>
        </span>
      </div>
      <div class="lrt-lib-selbar" hidden>
        <b class="lrt-lib-selcount"></b>
        <select class="text_pole" data-lib="addtag" title="Add a tag to the picked characters"></select>
        <select class="text_pole" data-lib="rmtag" title="Remove a tag from the picked characters"></select>
        <button type="button" class="lrt-lib-btn" data-act="fav-on"><span class="lrt-lib-favicon"></span> Favourite</button>
        <button type="button" class="lrt-lib-btn" data-act="fav-off"><span class="lrt-lib-favicon is-off"></span> Unfavourite</button>
        <button type="button" class="lrt-lib-btn lrt-lib-danger" data-act="del-picked"><i class="fa-solid fa-trash-can"></i> Delete</button>
        <button type="button" class="lrt-lib-btn" data-act="pick-page">Pick this page</button>
        <button type="button" class="lrt-lib-btn" data-act="pick-none">Clear</button>
        <button type="button" class="lrt-lib-btn" data-act="select">Done</button>
      </div>
      <div class="cw-fbar" hidden aria-label="Filters in use"></div>
      <div class="lrt-lib-body" tabindex="-1"></div>
      <div class="lrt-lib-pager">
        <button type="button" class="lrt-lib-btn" data-act="prev" aria-label="Previous page"><i class="fa-solid fa-chevron-left"></i></button>
        <span class="lrt-lib-pageinfo"></span>
        <button type="button" class="lrt-lib-btn" data-act="next" aria-label="Next page"><i class="fa-solid fa-chevron-right"></i></button>
        <select class="text_pole" data-lib="per" title="Cards per page">
          <option value="auto">Auto per page</option><option value="10">10</option><option value="20">20</option><option value="50">50</option><option value="100">100</option>
        </select>
      </div>
    </div>
    <aside class="lrt-lib-detail${libSettings().details === 'wide' ? '' : ' is-side'}" hidden></aside>`;
}

function card(r, extra = '') {
    const c = ctx(), lib = libSettings();
    const picked = st.picked.has(r.avatar);
    // 2.1.0: every tag, on one row; fitTags() hides the ones that don't fit behind a "+N"
    const tags = r.tags.map(t => `<span class="lrt-lib-tag"${tagStyleAttr(t)}>${esc(t.name)}</span>`).join('');
    const tok = lib.sort.startsWith('tokens') ? `<span class="lrt-lib-meta">${(tokensOf(r) ?? tokenEstimate(r)).toLocaleString()} tokens${tokensOf(r) == null ? ' (about)' : ''}</span>` : '';
    return `<button type="button" class="lrt-lib-card${picked ? ' is-picked' : ''}${st.open === r.avatar ? ' is-open' : ''}" data-av="${esc(r.avatar)}" title="${esc(r.name)}">
      <span class="lrt-lib-img"><img src="${esc(c.getThumbnailUrl('avatar', r.avatar))}" alt="" loading="lazy" decoding="async"></span>
      ${r.fav ? `<span class="lrt-lib-star" title="Favourite">${favIcon()}</span>` : ''}
      ${st.selecting ? `<span class="lrt-lib-check" aria-hidden="true"><i class="fa-solid fa-check"></i></span>` : ''}
      <span class="lrt-lib-text"><b>${esc(r.name)}</b>${r.verCount && versionsOn() ? `<span class="lrt-lib-ver" title="${r.verCount} version${r.verCount > 1 ? 's' : ''}"><i class="fa-solid fa-code-branch"></i> ${esc(r.verLabel)}</span>` : ''}${r.notes ? `<small>${esc(r.notes.slice(0, 160))}</small>` : ''}${tok}${extra}<span class="lrt-lib-tags">${tags}</span></span>
    </button>`;
}

const FX = '<i class="fa-solid fa-xmark cw-fx" aria-hidden="true"></i>';
const isRecent = r => r.chatted && Date.now() - r.chatted < RECENT_DAYS * 864e5;
function visible() {
    const lib = libSettings();
    let list = st.records;
    if (lib.view === 'fav') list = list.filter(r => r.fav);
    if (lib.view === 'recent') list = list.filter(isRecent);
    if (lib.tag === '__none') list = list.filter(r => !r.tags.length);
    else if (lib.tag) list = list.filter(r => r.tagIds.has(lib.tag));
    return sort(search(list, st.q), lib.sort);
}

/** 2.8.0: the filters in use, for the chips above the cards (Duplicates looks at every card, so a tag doesn't count there). */
function activeFilters() {
    const lib = libSettings(), out = [];
    const view = { fav: ['Favourites', 'fa-solid fa-star'], recent: ['Recently chatted', 'fa-solid fa-clock-rotate-left'], dupes: ['Duplicates', 'fa-solid fa-clone'] }[lib.view];
    if (view) out.push({ key: 'view', label: view[0], icon: view[1] });
    if (lib.tag && lib.view !== 'dupes') out.push({ key: 'tag', label: lib.tag === '__none' ? 'No tags' : tagData().byId.get(lib.tag)?.name || 'A deleted tag', icon: 'fa-solid fa-tag' });
    return out;
}

function renderBody() {
    const el = root(); if (!el) return;
    const lib = libSettings(), body = el.querySelector('.lrt-lib-body');
    el.classList.toggle('is-selecting', st.selecting);
    el.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('is-on', b.dataset.view === lib.view));
    renderSide();
    drawFilterBar(el.querySelector('.cw-fbar'), activeFilters());
    el.querySelector('[data-act="select"] span').textContent = st.selecting ? 'Selecting' : 'Select';
    const pager = el.querySelector('.lrt-lib-pager');

    if (lib.view === 'dupes') { renderDupes(el, body, pager); return; }

    const list = visible(), n = perPage(), pages = Math.max(1, Math.ceil(list.length / n));
    st.page = Math.min(Math.max(1, st.page), pages);
    const items = list.slice((st.page - 1) * n, st.page * n);
    const counting = st.counting ? ` · counting tokens ${st.counting}` : '';
    el.querySelector('.lrt-lib-count').textContent = `${list.length} of ${st.records.length}${counting}`;
    body.innerHTML = items.length ? `<div class="lrt-lib-grid">${items.map(r => card(r)).join('')}</div>` : `<p class="lrt-lib-empty">${st.q ? 'Nothing matches.' : lib.view === 'fav' ? 'No favourites yet: tap the star on a card\'s details.' : lib.view === 'recent' ? `No chats in the last ${RECENT_DAYS} days.` : 'No characters here.'}</p>`;
    pager.hidden = pages < 2 && n >= list.length && libSettings().perPage === 'auto';
    el.querySelector('.lrt-lib-pageinfo').textContent = `Page ${st.page} of ${pages}`;
    el.querySelector('[data-act="prev"]').disabled = st.page <= 1;
    el.querySelector('[data-act="next"]').disabled = st.page >= pages;
    fitAllTags(body);
    renderSelbar();
}

// ---- 3.1.0: Duplicates, by kind (exact copies, edited copies, same character / new opening, same opening / new character)
const ignored = () => new Set(Array.isArray(libSettings().dupeIgnore) ? libSettings().dupeIgnore : []);
const kb = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const tok = r => tokensOf(r) ?? tokenEstimate(r);
function dupeFacts(r, g) {
    const badges = [];
    if (r === g.records[0] && r.chatted) badges.push('<span class="cw-dbadge is-used">Chatted most recently</span>');
    const newest = g.records.reduce((m, x) => (x.created > m.created ? x : m), g.records[0]);
    if (r === newest && g.records.some(x => x.created !== r.created)) badges.push('<span class="cw-dbadge">Newest card</span>');
    const bits = [
        `Made ${r.created ? when(r.created) : '?'}`,
        r.chatted ? `last chat ${when(r.chatted)}` : 'no chats',
        r.chatted && r.chatSize ? `chats ${kb(r.chatSize)}` : '',
        `${tok(r).toLocaleString()} tokens${tokensOf(r) == null ? ' (about)' : ''}`,
        r.alts ? `${r.alts} extra greeting${r.alts > 1 ? 's' : ''}` : '',
        r.book ? `lorebook: ${esc(r.book)}` : '',
    ].filter(Boolean);
    return `${badges.length ? `<span class="cw-dbadges">${badges.join('')}</span>` : ''}<span class="lrt-lib-meta">${bits.map(esc).join(' · ').replace(/&lt;|&gt;/g, '')}</span>`;
}
function renderDupes(el, body, pager) {
    if (!st.dupes) st.dupes = findDuplicates(search(st.records, st.q), ignored());
    const all = st.dupes, hidden = all.hidden || 0, nIgnored = ignored().size;
    const counts = Object.fromEntries(DUPE_ORDER.map(k => [k, all.filter(g => g.kind === k).length]));
    if (st.dupeKind && !counts[st.dupeKind]) st.dupeKind = '';
    const groups = st.dupeKind ? all.filter(g => g.kind === st.dupeKind) : all;
    el.querySelector('.lrt-lib-count').textContent = all.length ? `${all.length} group${all.length > 1 ? 's' : ''} of look-alike cards` : '';
    const chips = all.length ? `<div class="cw-dkinds" role="tablist" aria-label="Kind of look-alike">
        <button type="button" class="cw-dkind${st.dupeKind ? '' : ' is-on'}" data-act="dupe-kind" data-k="">Everything <b>${all.length}</b></button>
        ${DUPE_ORDER.filter(k => counts[k]).map(k => `<button type="button" class="cw-dkind${st.dupeKind === k ? ' is-on' : ''}" data-act="dupe-kind" data-k="${k}"><i class="fa-solid ${DUPE_KINDS[k].icon}"></i> ${esc(DUPE_KINDS[k].label)} <b>${counts[k]}</b></button>`).join('')}
      </div>` : '';
    const hiddenNote = nIgnored ? `<p class="cw-dhidden">${nIgnored} pair${nIgnored > 1 ? 's' : ''} marked "not duplicates"${hidden && hidden !== nIgnored ? ` (${hidden} in these cards)` : ''}. <button type="button" class="lrt-lib-more" data-act="dupe-unignore">Show them again</button></p>` : '';
    let html = chips;
    let gi = 0;
    for (const kind of DUPE_ORDER) {
        const mine = groups.filter(g => g.kind === kind); if (!mine.length) continue;
        html += `<section class="cw-dsec"><h3><i class="fa-solid ${DUPE_KINDS[kind].icon}"></i> ${esc(DUPE_KINDS[kind].label)} <span>${mine.length}</span></h3><p class="cw-dabout">${esc(DUPE_KINDS[kind].about)}</p>`;
        for (const g of mine) {
            const n = all.indexOf(g); gi++;
            html += `<div class="lrt-lib-dupe" data-g="${n}">
              <div class="cw-dhead"><span class="cw-dsum">${esc(dupeSummary(g))}</span>
                <span class="cw-dtools">
                  <button type="button" class="lrt-lib-btn" data-act="dupe-compare" data-g="${n}"><i class="fa-solid fa-table-columns"></i> Compare</button>
                  <button type="button" class="lrt-lib-btn" data-act="dupe-keep" data-g="${n}"><i class="fa-solid fa-check"></i> Keep one…</button>
                  <button type="button" class="lrt-lib-btn" data-act="dupe-ignore" data-g="${n}" title="Stop showing these together"><i class="fa-solid fa-eye-slash"></i> Not duplicates</button>
                </span></div>
              <div class="lrt-lib-grid">${g.records.map(r => card(r, dupeFacts(r, g))).join('')}</div>
            </div>`;
        }
        html += '</section>';
    }
    body.innerHTML = all.length ? html + hiddenNote
        : `<p class="lrt-lib-empty">No look-alike cards${st.q ? ' among these' : ''}. Cards are compared by their description and first message, so a renamed copy is still found.</p>${hiddenNote}`;
    pager.hidden = true;
    fitAllTags(body);
    renderSelbar();
}
const groupAt = btn => st.dupes?.[Number(btn.dataset.g)];
function ignorePairs(keys) {
    const set = ignored(); keys.forEach(k => set.add(k));
    setLib({ dupeIgnore: [...set] }); st.dupes = null; renderBody();
}
/** Keep one card of a group: pick it, then the others are deleted (SillyTavern asks once more). Their tags can move to the one kept. */
async function keepOne(g, preselect = null) {
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx(), c = ctx();
    const box = document.createElement('div');
    box.className = 'cw-dkeep';
    let keep = preselect || g.records[0].avatar;
    box.innerHTML = `<h3>Which card do you keep?</h3>
      <p class="cw-dabout">The others are deleted with their chats. ${esc(DUPE_KINDS[g.kind].label)}: ${esc(dupeSummary(g))}.</p>
      <div class="cw-dkeep-list">${g.records.map(r => `<label class="cw-dkeep-row"><input type="radio" name="cw-keep" value="${esc(r.avatar)}"${r.avatar === keep ? ' checked' : ''}>
        <img src="${esc(c.getThumbnailUrl('avatar', r.avatar))}" alt="" loading="lazy"><span><b>${esc(r.name)}</b>${dupeFacts(r, g)}</span></label>`).join('')}</div>
      <label class="checkbox_label cw-dkeep-tags"><input type="checkbox" checked> Give the kept card the others' tags</label>`;
    box.addEventListener('change', e => { if (e.target.name === 'cw-keep') keep = e.target.value; });
    const ok = await new Popup(box, POPUP_TYPE.CONFIRM, '', { okButton: 'Delete the others', cancelButton: 'Cancel', wide: true, allowVerticalScrolling: true }).show();
    if (ok !== POPUP_RESULT.AFFIRMATIVE) return;
    const kept = g.records.find(r => r.avatar === keep), others = g.records.filter(r => r !== kept);
    const moveTags = box.querySelector('.cw-dkeep-tags input').checked;
    const toMove = moveTags ? [...new Map(others.flatMap(r => r.tags).filter(t => !kept.tagIds.has(t.id)).map(t => [t.id, t])).values()] : [];
    if (!(await remove(others))) return;
    for (const t of toMove) addTag(kept, t);
    if (toMove.length) ctx().saveSettingsDebounced?.();
    refreshRecords(); renderBody();
    toastr.success(`Kept ${kept.name}${toMove.length ? ` (with ${toMove.length} more tag${toMove.length > 1 ? 's' : ''})` : ''}.`, 'Library');
}
/** Two cards side by side, with the words only one of them has marked. */
async function compare(g) {
    const { Popup, POPUP_TYPE } = ctx(), c = ctx();
    let a = g.records[0], b = g.records[1];
    const box = document.createElement('div');
    box.className = 'cw-dcmp';
    const diff = (x, y) => markDiff(x, y).map(([w, d]) => (d ? `<mark>${esc(w)}</mark>` : esc(w))).join('').replace(/\n/g, '<br>');
    const pick = (side, cur) => g.records.length > 2
        ? `<select class="text_pole" data-side="${side}">${g.records.map(r => `<option value="${esc(r.avatar)}"${r === cur ? ' selected' : ''}>${esc(r.name)}${r.created ? ` (made ${esc(when(r.created))})` : ''}</option>`).join('')}</select>` : '';
    const row = (label, x, y, isText) => {
        if (!String(x || '').trim() && !String(y || '').trim()) return '';
        const same = String(x || '').trim() === String(y || '').trim();
        return `<div class="cw-drow${isText ? ' is-text' : ''}"><h4>${esc(label)}${same ? ' <small>same</small>' : ''}</h4>
          <div class="cw-dcell" data-n="${esc(a.name)}">${isText ? (same ? esc(x).replace(/\n/g, '<br>') : diff(x, y)) || '<i>empty</i>' : x || '—'}</div>
          <div class="cw-dcell" data-n="${esc(b.name)}">${isText ? (same ? esc(y).replace(/\n/g, '<br>') : diff(y, x)) || '<i>empty</i>' : y || '—'}</div></div>`;
    };
    const facts = r => esc([`made ${r.created ? when(r.created) : '?'}`, r.chatted ? `last chat ${when(r.chatted)}` : 'no chats', r.chatted && r.chatSize ? `chats ${kb(r.chatSize)}` : '', `${tok(r).toLocaleString()} tokens`].filter(Boolean).join(' · '));
    const draw = () => {
        const raw = r => c.characters[r.index]?.data || {};
        const A = raw(a), B = raw(b);
        box.innerHTML = `<h3>Compare</h3>
          <p class="cw-dabout">Marked words are only in that card. ${a === b ? '<b>Pick two different cards.</b>' : ''}</p>
          <div class="cw-dtop">${[[a, 'a'], [b, 'b']].map(([r, side]) => `<div class="cw-dcard"><img src="${esc(c.getThumbnailUrl('avatar', r.avatar))}" alt=""><div>${pick(side, r)}<b>${esc(r.name)}</b><small>${facts(r)}</small></div></div>`).join('')}</div>
          ${row('Creator', esc(a.creator), esc(b.creator))}
          ${row('Tags', a.tags.map(t => esc(t.name)).join(', '), b.tags.map(t => esc(t.name)).join(', '))}
          ${row('Extra greetings', a.alts ? String(a.alts) : '', b.alts ? String(b.alts) : '')}
          ${row('Lorebook', esc(a.book), esc(b.book))}
          ${row('Description', A.description ?? a.description, B.description ?? b.description, true)}
          ${row('First message', A.first_mes ?? a.firstMes, B.first_mes ?? b.firstMes, true)}
          ${row('Personality', A.personality, B.personality, true)}
          ${row('Scenario', A.scenario, B.scenario, true)}
          ${row('Example dialogue', A.mes_example, B.mes_example, true)}
          ${row("Creator's notes", A.creator_notes, B.creator_notes, true)}
          <div class="cw-dfoot">
            <button type="button" class="menu_button" data-k="keep-a"${a === b ? ' disabled' : ''} title="Keep ${esc(a.name)}, delete ${esc(b.name)}"><i class="fa-solid fa-arrow-left"></i> Keep the left one…</button>
            <button type="button" class="menu_button" data-k="keep-b"${a === b ? ' disabled' : ''} title="Keep ${esc(b.name)}, delete ${esc(a.name)}">Keep the right one… <i class="fa-solid fa-arrow-right"></i></button>
            <button type="button" class="menu_button" data-k="ignore"${a === b ? ' disabled' : ''}>Not duplicates</button>
          </div>`;
    };
    draw();
    const p = new Popup(box, POPUP_TYPE.TEXT, '', { okButton: 'Close', wide: true, large: true, allowVerticalScrolling: true });
    let then = null;
    box.addEventListener('change', e => { const s = e.target.dataset.side; if (!s) return; const r = g.records.find(x => x.avatar === e.target.value); if (s === 'a') a = r; else b = r; draw(); });
    box.addEventListener('click', e => {
        const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
        then = k; p.complete(1);
    });
    await p.show();
    const pair = { ...g, records: [a, b] };
    if (then === 'keep-a') await keepOne(pair, a.avatar);
    if (then === 'keep-b') await keepOne(pair, b.avatar);
    if (then === 'ignore') ignorePairs([pairKey(a.avatar, b.avatar)]);
}

// 2.1.0: one row of tags per card, the rest behind "+N" (2.3.1: the code lives in tagcolors.js, shared with Personas)
const tagResize = tagFitWatcher(() => root());

function renderTagSelect() {
    const el = root(); if (!el) return;
    const lib = libSettings(), { list } = tagData();
    const count = new Map(); let none = 0;
    for (const r of st.records) { if (!r.tags.length) none++; for (const t of r.tags) count.set(t.id, (count.get(t.id) || 0) + 1); }
    const used = list.filter(t => count.get(t.id)).sort((a, b) => a.name.localeCompare(b.name));
    const sel = el.querySelector('[data-lib="tag"]'); if (!sel) return;
    sel.innerHTML = `<option value="">Every tag</option>`
        + used.map(t => `<option value="${esc(t.id)}">${esc(t.name)} (${count.get(t.id)})</option>`).join('')
        + (none ? `<option value="__none">No tags (${none})</option>` : '');
    sel.value = used.some(t => t.id === lib.tag) || lib.tag === '__none' ? lib.tag : '';
}

/** 3.35: the filter sidebar: the library's views, SillyTavern's folder tags and the other tags, each with a count. */
function renderSide() {
    const el = root(), nav = el?.querySelector('.lrt-lib-side'); if (!nav) return;
    const lib = libSettings(), { list } = tagData();
    const count = new Map(); let none = 0;
    for (const r of st.records) { if (!r.tags.length) none++; for (const t of r.tags) count.set(t.id, (count.get(t.id) || 0) + 1); }
    const row = (attrs, icon, label, n, on) => `<button type="button" class="lrt-lib-srow${on ? ' is-on' : ''}" ${attrs}><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(label)}</span>${n == null ? '' : `<small>${n}</small>`}</button>`;
    const tagOn = id => lib.view !== 'dupes' && lib.tag === id;
    const views = [['all', 'fa-users', 'All characters', st.records.length], ['fav', 'fa-star', 'Favourites', st.records.filter(r => r.fav).length],
        ['recent', 'fa-clock-rotate-left', 'Recently chatted', st.records.filter(isRecent).length], ['dupes', 'fa-clone', 'Duplicates', null]];
    const used = list.filter(t => count.get(t.id));
    const folders = used.filter(t => t.folder_type && t.folder_type !== 'NONE').sort((a, b) => a.name.localeCompare(b.name));
    const tags = used.filter(t => !folders.includes(t)).sort((a, b) => count.get(b.id) - count.get(a.id) || a.name.localeCompare(b.name));
    const shown = st.allTags ? [...tags] : tags.slice(0, 10);
    // 2.8.0: the tag in use comes first, with an ×
    const cur = tags.find(t => tagOn(t.id));
    if (cur) { const i = shown.indexOf(cur); if (i >= 0) shown.splice(i, 1); shown.unshift(cur); }
    const noneChip = none ? `<button type="button" class="lrt-lib-schip${tagOn('__none') ? ' is-on' : ''}" data-stag="__none">No tags<small>${none}</small>${tagOn('__none') ? FX : ''}</button>` : '';
    nav.innerHTML = `
      <h4>Library</h4>
      ${views.map(([v, icon, label, n]) => row(`data-sview="${v}"`, icon, label, n, lib.view === v && (v === 'dupes' || !lib.tag))).join('')}
      ${folders.length ? `<h4>Folders</h4>${folders.map(t => row(`data-stag="${esc(t.id)}"`, 'fa-folder', t.name, count.get(t.id), tagOn(t.id))).join('')}` : ''}
      <h4>Tags</h4>
      <div class="lrt-lib-schips">${tagOn('__none') ? noneChip : ''}${shown.map(t => `<button type="button" class="lrt-lib-schip${tagOn(t.id) ? ' is-on' : ''}" data-stag="${esc(t.id)}"${tagStyleAttr(t)}>${esc(t.name)}<small>${count.get(t.id)}</small>${tagOn(t.id) ? FX : ''}</button>`).join('')}
        ${tagOn('__none') ? '' : noneChip}
        ${tags.length > 10 ? `<button type="button" class="lrt-lib-schip lrt-lib-smore" data-act="alltags">${st.allTags ? 'Fewer tags' : `All ${tags.length} tags…`}</button>` : ''}</div>`;
    el.classList.toggle('is-filtering', st.filters);
}

function renderSelbar() {
    const el = root(); if (!el) return;
    const bar = el.querySelector('.lrt-lib-selbar');
    bar.hidden = !st.selecting;
    if (!st.selecting) return;
    const picked = [...st.picked].map(recOf).filter(Boolean);
    bar.querySelector('.lrt-lib-selcount').textContent = `${picked.length} picked`;
    const { list } = tagData();
    const on = new Map(); for (const r of picked) for (const t of r.tags) on.set(t.id, t);
    bar.querySelector('[data-lib="addtag"]').innerHTML = `<option value="">Add tag…</option><option value="__new">New tag…</option>`
        + [...list].sort((a, b) => a.name.localeCompare(b.name)).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    bar.querySelector('[data-lib="rmtag"]').innerHTML = `<option value="">Remove tag…</option>` + [...on.values()].map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    bar.querySelectorAll('select, [data-act^="fav"], [data-act="del-picked"]').forEach(x => { x.disabled = !picked.length; });
}

/** Card text for reading: {{char}} and {{user}} filled in, *actions* in italics, "speech" picked out. */
function fmt(text, r) {
    const user = ctx().name1 || 'You';
    let h = esc(String(text || '').trim()).replace(/\{\{char\}\}|<char>/gi, esc(r.name)).replace(/\{\{user\}\}|<user>/gi, esc(user));
    h = h.replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
        .replace(/&quot;([^\n]+?)&quot;|“([^\n]+?)”/g, (m, a, b) => `<q class="lrt-lib-q">${a ?? b}</q>`);
    return h.split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}
/** 3.35: long text shows its first CLIP characters until "Show all". */
function clipped(key, text, r, empty) {
    const t = String(text || '').trim();
    if (!t) return `<p class="lrt-lib-meta">${empty}</p>`;
    if (st.full.has(key) || t.length <= CLIP + 80) return fmt(t, r);
    const cut = t.slice(0, CLIP).replace(/\s+\S*$/, '');
    return fmt(cut + '…', r) + `<button type="button" class="lrt-lib-more" data-act="more" data-k="${key}">Show all <i class="fa-solid fa-chevron-down"></i></button>`;
}
const dateOf = v => { const n = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(n) ? n : 0; };
const when = t => {
    if (!t) return '';
    const d = new Date(t), today = new Date().toDateString() === d.toDateString();
    return today ? 'today, ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
/** 3.35: the character's chats, newest first (fetched when its details open, then kept). */
async function loadChats(r) {
    if (st.chats.has(r.avatar)) return st.chats.get(r.avatar);
    st.chats.set(r.avatar, null);
    let list = [];
    try {
        const res = await fetch('/api/characters/chats', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar_url: r.avatar }) });
        const data = res.ok ? await res.json() : [];
        list = (data && typeof data === 'object' && !data.error ? Object.values(data) : []).filter(x => x?.file_name)
            .map(x => ({ file: String(x.file_name).replace(/\.jsonl$/, ''), at: dateOf(x.last_mes), n: Number(x.chat_items) || 0 }))
            .sort((a, b) => b.at - a.at || b.file.localeCompare(a.file));
    } catch { /* offline: no list */ }
    st.chats.set(r.avatar, list);
    return list;
}
function chatPicker(r) {
    const list = st.chats.get(r.avatar);
    if (list === undefined || list === null) return '<select class="text_pole lrt-lib-chats" disabled><option>Looking for chats…</option></select>';
    if (!list.length) return '<select class="text_pole lrt-lib-chats" disabled><option>No chats yet: Open chat starts one</option></select>';
    const opt = x => { const i = list.indexOf(x); return `<option value="${esc(x.file)}"${(st.chatPick || list[0].file) === x.file ? ' selected' : ''}>${i ? '' : 'Most recent: '}${esc(x.file.startsWith(r.name + ' - ') ? x.file.slice(r.name.length + 3) : x.file)}${x.at ? ` (${esc(when(x.at))})` : ''}</option>`; };
    // 3.6.0: the card's chat folders (lib/chatlist.js, Archivist) as groups under the loose chats
    const cf = ctx().extensionSettings.chat_folders || {}, norm = s => String(s).replace(/\.jsonl$/i, '');
    const groups = (cf.characterFolders?.[r.avatar] || []).map(id => cf.folders?.[id]).filter(Boolean)
        .map(f => { const names = new Set((f.chats || []).map(norm)); return { name: f.name, items: list.filter(x => names.has(x.file)) }; }).filter(g => g.items.length);
    const inFolder = new Set(groups.flatMap(g => g.items));
    return `<select class="text_pole lrt-lib-chats" data-lib="chatpick" title="Which chat Open chat opens">${list.filter(x => !inFolder.has(x)).map(opt).join('')}${groups.map(g => `<optgroup label="${esc(g.name)}">${g.items.map(opt).join('')}</optgroup>`).join('')}</select>`;
}

// 2.3.0: edit a character's tags from its details: × on a tag removes it, "+ Tag" opens a box
// (suggestions are the tags it doesn't have yet; a new name makes a new tag). SillyTavern's own tag functions do the work.
function tagEditor(r) {
    const chips = r.tags.map(t => `<span class="lrt-lib-tag is-editable"${tagStyleAttr(t)}>${esc(t.name)}<button type="button" class="lrt-lib-untag" data-act="untag" data-tag="${esc(t.id)}" title="Remove ${esc(t.name)}" aria-label="Remove tag ${esc(t.name)}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></span>`).join('');
    return `${chips}<button type="button" class="lrt-lib-tag lrt-lib-addtag" data-act="tag-add" title="Add a tag"><i class="fa-solid fa-plus" aria-hidden="true"></i> Tag</button>`;
}
function openTagInput() {
    const aside = root()?.querySelector('.lrt-lib-detail'), r = st.shown && recOf(st.shown);
    const btn = aside?.querySelector('.lrt-lib-addtag'); if (!btn || !r) return;
    const have = r.tagIds;
    const opts = tagData().list.filter(t => !have.has(t.id)).sort((a, b) => a.name.localeCompare(b.name));
    const wrap = document.createElement('span');
    wrap.className = 'lrt-lib-tagbox';
    wrap.innerHTML = `<input type="text" class="lrt-lib-taginput" list="lrt-lib-taglist" placeholder="Tag name…" aria-label="Add a tag" autocomplete="off" enterkeyhint="done"><datalist id="lrt-lib-taglist">${opts.map(t => `<option value="${esc(t.name)}"></option>`).join('')}</datalist>`;
    btn.replaceWith(wrap);
    const input = wrap.querySelector('input');
    let busy = false;
    const commit = () => {
        const name = input.value.trim().replace(/,+$/, '').trim();
        if (!name) return false;
        if (r.tags.some(t => t.name.toLowerCase() === name.toLowerCase())) { input.value = ''; return true; }
        busy = true;
        addTag(r, name);
        afterTagEdit(true);
        return true;
    };
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' || (e.key === ',' && input.value.trim())) { e.preventDefault(); e.stopPropagation(); commit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = ''; input.blur(); }
    });
    // picking a suggestion from the list adds it straight away
    input.addEventListener('input', e => { if (e.inputType === 'insertReplacementText' || (!e.inputType && opts.some(t => t.name === input.value))) commit(); });
    input.addEventListener('blur', () => { setTimeout(() => { if (busy || !wrap.isConnected) return; if (!commit()) renderDetailKeepScroll(); }, 120); });
    input.focus();
}
function renderDetailKeepScroll() {
    const top = root()?.querySelector('.lrt-lib-dscroll')?.scrollTop || 0;
    renderDetail();
    const d = root()?.querySelector('.lrt-lib-dscroll'); if (d) d.scrollTop = top;
}
/** After a tag change: rebuild the records (keeping the loaded chat lists), then redraw the cards, filters and details. */
function afterTagEdit(again = false) {
    const chats = new Map(st.chats);
    refreshRecords(); st.chats = chats;
    renderTagSelect(); renderBody(); renderDetailKeepScroll();
    if (again) openTagInput();
}

function renderDetail() {
    const el = root(); if (!el) return;
    const aside = el.querySelector('.lrt-lib-detail'), picked = st.open && recOf(st.open);
    // 3.36: the side column keeps its own space on computers; with no card picked it shows the last chatted character
    const fallback = !picked && libSettings().details !== 'wide' && !isPhone();
    const r = picked || (fallback ? lastChatted() : null);
    st.shown = r?.avatar || null;
    el.classList.toggle('has-detail', !!r);
    el.querySelectorAll('.lrt-lib-card.is-open').forEach(c => c.classList.remove('is-open'));
    if (!r) { aside.hidden = true; aside.innerHTML = ''; return; }
    if (picked) el.querySelector(`.lrt-lib-card[data-av="${CSS.escape(r.avatar)}"]`)?.classList.add('is-open');
    const c = ctx(), full = `/characters/${encodeURIComponent(r.avatar)}`, thumb = c.getThumbnailUrl('avatar', r.avatar);
    const tok = tokensOf(r);
    const chats = st.chats.get(r.avatar);
    const tokens = `${(tok ?? tokenEstimate(r)).toLocaleString()}${tok == null ? ' (about)' : ''}`;
    const vbar = versionsOn() && c.characters[r.index]?.avatar === r.avatar ? barHtml(c.characters[r.index]) : '';
    const tags = tagEditor(r);   // 2.3.0: tags can be added and removed right here
    const fav = `<button type="button" class="lrt-lib-btn" data-act="fav" title="${r.fav ? 'Unfavourite' : 'Favourite'}" aria-label="${r.fav ? 'Unfavourite' : 'Favourite'}">${favIcon(r.fav)}<span class="lrt-lib-blabel">${r.fav ? 'Unfavourite' : 'Favourite'}</span></button>`;   // 3.36.1: the mark shows the state (filled = a favourite)
    const edit = '<button type="button" class="lrt-lib-btn" data-act="edit" title="Edit this card (your chat stays where it is)" aria-label="Edit"><i class="fa-solid fa-pen"></i><span class="lrt-lib-blabel">Edit</span></button>';
    const close = picked ? '<button type="button" class="lrt-lib-btn lrt-lib-x" data-act="close" title="Close" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>' : '';
    const block = (key, title, text, empty) => `<details class="lrt-lib-sec" open><summary><span>${title}</span><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></summary><div class="lrt-lib-rich">${clipped(key, text, r, empty)}</div></details>`;
    aside.hidden = false;
    if (libSettings().details !== 'wide') {
        // 3.35: side column: the picture across the top with the name and tags over its fade, then the rest
        const fact = (k, v) => `<div class="lrt-lib-fact"><span>${k}</span><b>${v}</b></div>`;
        aside.innerHTML = `
      <div class="lrt-lib-hero">
        <img class="lrt-lib-heroimg" src="${esc(full)}" alt="" decoding="async" onerror="this.src='${esc(thumb)}'">
        <div class="lrt-lib-herotools">${edit}${fav}${close}</div>
        <div class="lrt-lib-herotext">
          <h2>${esc(r.name)}${r.fav ? ` <span class="lrt-lib-favmark" title="Favourite">${favIcon()}</span>` : ''}</h2>
          <div class="lrt-lib-tags lrt-lib-tagedit">${tags}</div>
        </div>
      </div>
      <div class="lrt-lib-dscroll">
        ${vbar}
        <div class="lrt-lib-factlist">
          ${fact('Last chat', r.chatted ? esc(when(r.chatted)) : 'Never')}
          ${fact('Chats', chats ? chats.length : '…')}
          ${fact('Tokens', tokens)}
        </div>
        ${block('first', 'First message', r.firstMes, 'No first message.')}
        ${block('desc', 'Description', r.description, 'No description.')}
      </div>
      <div class="lrt-lib-dfoot">
        <button type="button" class="lrt-lib-btn lrt-lib-primary lrt-lib-chat" data-act="chat"><i class="fa-solid fa-comments"></i> Open chat</button>
        ${chatPicker(r)}
      </div>`;
    } else {
        const facts = [r.chatted ? `last chat ${esc(when(r.chatted))}` : 'no chats yet', `${tokens} tokens`].join(' · ');
        aside.innerHTML = `
      <div class="lrt-lib-dhead">
        <div class="lrt-lib-dtitle">
          <h2>${esc(r.name)}${r.fav ? ` <span class="lrt-lib-favmark" title="Favourite">${favIcon()}</span>` : ''}</h2>
          <p class="lrt-lib-facts">${facts}</p>
          ${vbar}
        </div>
        <div class="lrt-lib-dtools">${edit}${fav}${close}</div>
      </div>
      <div class="lrt-lib-dscroll">
        <div class="lrt-lib-dgrid">
          <div class="lrt-lib-dside">
            <img class="lrt-lib-dimg" src="${esc(full)}" alt="" decoding="async" onerror="this.src='${esc(thumb)}'">
            <button type="button" class="lrt-lib-btn lrt-lib-primary lrt-lib-chat" data-act="chat"><i class="fa-solid fa-comments"></i> Open chat</button>
            ${chatPicker(r)}
            <section class="lrt-lib-dpanel">
              <h3>Tags</h3>
              <div class="lrt-lib-tags lrt-lib-tagedit">${tags}</div>
            </section>
          </div>
          <div class="lrt-lib-dmain">
            ${block('first', 'First message', r.firstMes, 'No first message.')}
            ${block('desc', 'Description', r.description, 'No description.')}
          </div>
        </div>
      </div>`;
    }
    wireBars(aside);
    if (chats === undefined) loadChats(r).then(() => { if (st.shown === r.avatar) { const sc = aside.querySelector('.lrt-lib-dscroll')?.scrollTop || 0; renderDetail(); const d = aside.querySelector('.lrt-lib-dscroll'); if (d) d.scrollTop = sc; } });
}
/** The character chatted with most recently (else the first in the list). */
const lastChatted = () => st.records.reduce((best, r) => (!best || r.chatted > best.chatted ? r : best), null);
/** Open the details for a card: back to the top, text clipped again, the newest chat picked. */
function openDetail(avatar) {
    st.open = avatar; st.full.clear(); st.chatPick = '';
    renderDetail();
    root()?.querySelector('.lrt-lib-dscroll')?.scrollTo(0, 0);
}

function renderAll() {
    const el = root(); if (!el) return;
    const lib = libSettings();
    el.querySelector('[data-lib="sort"]').value = lib.sort;
    el.querySelector('[data-lib="per"]').value = perChoice();
    el.querySelectorAll('.lrt-lib-favicon').forEach(x => { x.innerHTML = favIcon(!x.classList.contains('is-off')); });
    st.favSig = favSig();
    renderTagSelect(); renderBody(); renderDetail();
}
const favSig = () => { const m = favMark(); return `${m.symbol}|${m.pulse}|${libSettings().versions !== false}`; };

// ------------------------------------------------------------------ behaviour
function refreshRecords() {
    st.records = buildRecords(); st.dupes = null; st.chats.clear();
    for (const a of [...st.picked]) if (!recOf(a)) st.picked.delete(a);
    if (st.open && !recOf(st.open)) st.open = null;
}

async function ensureTokens() {
    if (!libSettings().sort.startsWith('tokens') || st.counting) return;
    st.counting = '0%'; renderBody();
    await countTokens(st.records, (done, all) => { st.counting = all ? `${Math.round(done / all * 100)}%` : ''; renderBody(); });
    st.counting = null; renderBody();
}

/** Open SillyTavern's right-hand drawer and press one of its buttons (a script click: the workspace doesn't take it over). */
function stDrawerButton(id) {
    const panel = document.getElementById('right-nav-panel');
    if (panel && !panel.classList.contains('openDrawer')) document.getElementById('rightNavDrawerIcon')?.click();
    $(`#${id}`).trigger('click');
}

async function act(name, btn) {
    const r = st.shown && recOf(st.shown);   // 3.36: the picked card, or the last chatted one shown by default
    const picked = () => [...st.picked].map(recOf).filter(Boolean);
    switch (name) {
        case 'select': st.selecting = !st.selecting; if (!st.selecting) st.picked.clear(); renderBody(); break;
        // 2.0.0: SillyTavern's own create, import and group buttons, so they work exactly as in its character list
        case 'new': if (window.CharacterWorkspace?.create) await window.CharacterWorkspace.create(); else stDrawerButton('rm_button_create'); break;
        case 'import': $('#character_import_button').trigger('click'); break;
        // 3.2.0: Find characters (search card sites, paste links); Alt+click for SillyTavern's own box
        case 'import-url': if (window.event?.altKey) $('#external_import_button').trigger('click'); else await openFind(); break;
        case 'group': stDrawerButton('rm_button_group_chats'); break;
        case 'pick-page': root().querySelectorAll('.lrt-lib-card').forEach(c => st.picked.add(c.dataset.av)); renderBody(); break;
        case 'pick-none': st.picked.clear(); renderBody(); break;
        case 'prev': st.page--; renderBody(); root()?.querySelector('.lrt-lib-body')?.scrollTo(0, 0); break;
        case 'next': st.page++; renderBody(); root()?.querySelector('.lrt-lib-body')?.scrollTo(0, 0); break;
        case 'close': st.open = null; renderDetail(); break;
        case 'chat': if (r) { btn.disabled = true; const ov = st.overlay; await openChat(r, st.chatPick || st.chats.get(r.avatar)?.[0]?.file || ''); if (ov) closeLibrary(); } break;
        case 'close-lib': closeLibrary(); break;
        case 'more': { const sc = root()?.querySelector('.lrt-lib-dscroll'), top = sc?.scrollTop || 0; st.full.add(btn.dataset.k); renderDetail(); const d = root()?.querySelector('.lrt-lib-dscroll'); if (d) d.scrollTop = top; break; }
        case 'alltags': st.allTags = !st.allTags; renderSide(); break;
        case 'filters': st.filters = !st.filters; renderSide(); break;
        case 'tag-add': openTagInput(); break;
        case 'untag': { const tag = r && tagData().byId.get(btn.dataset.tag); if (tag) { removeTag(r, tag); afterTagEdit(); } break; }
        // 3.3.0: editing a card no longer opens its chat: the quick editor saves straight to the card.
        // (The character whose chat is open goes to the full editor, which quick edit hands it to.)
        case 'edit': if (r) await openQuickEdit(r.avatar); break;
        case 'fav': if (r) { await setFavourite(r, !r.fav); renderBody(); renderDetail(); } break;
        case 'fav-on': await setFavourite(picked(), true); renderBody(); break;
        case 'fav-off': await setFavourite(picked(), false); renderBody(); break;
        case 'del-picked': if (await remove(picked())) st.picked.clear(); break;
        // 3.1.0: duplicates
        case 'dupe-kind': st.dupeKind = btn.dataset.k || ''; renderBody(); root()?.querySelector('.lrt-lib-body')?.scrollTo(0, 0); break;
        case 'dupe-compare': { const g = groupAt(btn); if (g) await compare(g); break; }
        case 'dupe-keep': { const g = groupAt(btn); if (g) await keepOne(g); break; }
        case 'dupe-ignore': { const g = groupAt(btn); if (g) { ignorePairs(g.pairs); toastr.info('Those won\'t be shown together again. "Show them again" at the bottom brings them back.', 'Library'); } break; }
        case 'dupe-unignore': setLib({ dupeIgnore: [] }); st.dupes = null; renderBody(); break;
    }
}

function wire(el) {
    el.addEventListener('click', e => {
        const b = e.target.closest('[data-act]');
        if (b && el.contains(b)) { act(b.dataset.act, b); return; }
        // 2.8.0: the × on a filter chip
        const uf = e.target.closest('[data-unf]');
        if (uf) { const k = uf.dataset.unf; setLib({ ...(k !== 'view' && { tag: '' }), ...(k !== 'tag' && { view: 'all' }) }); st.page = 1; st.dupes = null; renderTagSelect(); renderBody(); return; }
        // 2.2.0: Characters | Personas
        const k = e.target.closest('[data-kind]');
        if (k) { if (k.dataset.kind === 'personas') { setLib({ kind: 'personas' }); unmount(); document.dispatchEvent(new Event('cw-lib-kind')); } return; }
        const v = e.target.closest('[data-view]');
        if (v) { setLib({ view: v.dataset.view }); st.page = 1; st.dupes = null; renderBody(); return; }
        // 3.35: the filter sidebar: a view clears the tag; a tag or folder shows every card with it
        const sv = e.target.closest('[data-sview]');
        if (sv) { setLib({ view: sv.dataset.sview, tag: '' }); st.page = 1; st.dupes = null; st.filters = false; renderBody(); return; }
        const stg = e.target.closest('[data-stag]');
        if (stg) { const lib = libSettings(), id = stg.dataset.stag; setLib({ view: lib.view === 'dupes' ? 'all' : lib.view, tag: lib.tag === id ? '' : id }); st.page = 1; st.filters = false; renderBody(); return; }
        if (st.filters && !e.target.closest('.lrt-lib-side, [data-act="filters"]')) { st.filters = false; renderSide(); }
        const c = e.target.closest('.lrt-lib-card');
        if (!c) return;
        if (st.selecting) { st.picked.has(c.dataset.av) ? st.picked.delete(c.dataset.av) : st.picked.add(c.dataset.av); c.classList.toggle('is-picked'); renderSelbar(); return; }
        if (st.open === c.dataset.av) { st.open = null; renderDetail(); } else openDetail(c.dataset.av);
    });
    let t = 0;
    el.querySelector('[data-lib="q"]').addEventListener('input', e => {
        clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; st.page = 1; st.dupes = null; renderBody(); }, 150);
    });
    el.addEventListener('change', async e => {
        const k = e.target.dataset.lib; if (!k) return;
        if (k === 'sort') { if (e.target.value === 'random') reshuffle(); setLib({ sort: e.target.value }); st.page = 1; renderBody(); ensureTokens(); }
        if (k === 'tag') { setLib({ tag: e.target.value }); st.page = 1; renderBody(); }
        if (k === 'per') { setLib({ perPage: e.target.value }); st.page = 1; renderBody(); }
        if (k === 'chatpick') st.chatPick = e.target.value;
        if (k === 'addtag' || k === 'rmtag') {
            const recs = [...st.picked].map(recOf).filter(Boolean), v = e.target.value; e.target.value = '';
            if (!v || !recs.length) return;
            if (k === 'addtag') {
                let tag = tagData().byId.get(v);
                if (v === '__new') { const name = await ctx().Popup.show.input('New tag', 'Name for the tag'); if (!name) return; tag = String(name); }
                addTag(recs, tag);
            } else removeTag(recs, tagData().byId.get(v));
            refreshRecords(); renderTagSelect(); renderBody();
        }
    });
    el.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (document.querySelector('dialog[open], #cw-quick, #cw-find')) return;
        if (st.filters) { st.filters = false; renderSide(); } else if (st.open) { st.open = null; renderDetail(); } else if (st.overlay) closeLibrary();
    });
}

/** 2.9.1: on phones Yggdrasil can put its menu button in the chat bar (Top Info Bar); the page then starts
    under that bar so the button stays in reach. The bar's height changes with what it shows, so it is measured. */
let barWatch = null;
function watchMenuBar(el) {
    barWatch?.disconnect();
    const html = document.documentElement;
    const measure = () => {
        const bar = document.querySelector('#sheld > #extensionTopBar');
        const on = html.classList.contains('lrt-mbtn-docked') && bar && bar.offsetHeight;
        if (on) el.style.setProperty('--cw-lib-bar', `${Math.round(bar.getBoundingClientRect().bottom)}px`);
        else el.style.removeProperty('--cw-lib-bar');
    };
    measure();
    const ro = new ResizeObserver(measure), mo = new MutationObserver(measure);
    const bar = document.getElementById('extensionTopBar');
    if (bar) ro.observe(bar);
    mo.observe(html, { attributes: true, attributeFilter: ['class'] });
    addEventListener('resize', measure);
    barWatch = { disconnect: () => { ro.disconnect(); mo.disconnect(); removeEventListener('resize', measure); barWatch = null; } };
}

function mount({ overlay = false } = {}) {
    if (root()) return;
    if (libSettings().view === 'dupes') setLib({ view: 'all' });   // the duplicate check is a visit, not a home
    ensureSheet();
    st.overlay = overlay;
    const el = document.createElement('div');
    el.id = ROOT; el.className = overlay ? 'lrt-lib is-overlay' : 'lrt-lib';
    el.innerHTML = shell();
    st.layoutSig = layoutSig();
    document.body.appendChild(el);
    document.documentElement.classList.add(overlay ? 'lrt-lib-over' : 'lrt-lib-open');
    if (!overlay) watchMenuBar(el);
    const body = el.querySelector('.lrt-lib-body');
    if (body) tagResize.observe(body);
    wire(el);
    refreshRecords();
    renderAll();
    ensureTokens();
    // once: Another Character Library's own favourites become SillyTavern favourites
    if (!cwSettings().libAdoptedAcl) adoptOldFavourites(cwSettings(), () => ctx().saveSettingsDebounced()).then(() => { refreshRecords(); renderBody(); }).catch(() => { /* next time */ });
}

function unmount() {
    tagResize.disconnect();
    root()?.remove();
    document.documentElement.classList.remove('lrt-lib-open', 'lrt-lib-over');
    barWatch?.disconnect();
    st.overlay = false;
    st.open = null; st.selecting = false; st.picked.clear(); st.filters = false;
}

let raf = 0;
export function updateLibrary({ rebuild = false } = {}) {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
        // 3.3.0: the Library opened over a chat stays until it is closed
        if (st.overlay && root()) { if (rebuild) { refreshRecords(); renderAll(); } return; }
        if (!shouldShow()) { unmount(); return; }
        if (!root()) { mount(); return; }
        if (st.layoutSig !== layoutSig()) { const keep = st.open; unmount(); mount(); if (keep && recOf(keep)) openDetail(keep); return; }   // 3.35: sidebar or details layout switched
        if (rebuild) { refreshRecords(); renderAll(); }
        else if (st.favSig !== favSig()) renderAll();   // the favourite mark was changed in the panel
    });
}

/** 3.3.0: the Library over whatever is open (a chat included): browse, details, quick edit, Find characters. */
export function openLibraryOverlay() {
    if (root()) { root().querySelector('[data-lib="q"]')?.focus(); return; }
    mount({ overlay: true });
    root()?.querySelector('[data-lib="q"]')?.focus();
}
export function closeLibrary() {
    if (!st.overlay) return;
    unmount();
    updateLibrary();
}
export const isLibraryOverlay = () => st.overlay && !!root();

export function initLibrary() {
    const { eventSource, eventTypes: E } = ctx();
    const re = () => updateLibrary({ rebuild: true });
    for (const ev of [E.APP_READY, E.CHAT_CHANGED, E.CHAT_DELETED, E.GROUP_CHAT_DELETED]) if (ev) eventSource.on(ev, () => updateLibrary());
    for (const ev of [E.CHARACTER_DELETED, E.CHARACTER_EDITED, E.CHARACTER_RENAMED, E.CHARACTER_PAGE_LOADED, E.SETTINGS_UPDATED]) if (ev) eventSource.on(ev, re);
    updateLibrary();
}
