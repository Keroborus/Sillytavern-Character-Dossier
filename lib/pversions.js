// Character Workspace 2.2.0: persona versions, the windows. Save as…, the Versions window and the little version bar
// (Library details and the persona editor). The data side is in pdata.js.
// 3.0.0: no more incarnations: a version can have its own name and picture instead (Name and picture…).

import { ctx, libRaw } from './host.js';
import {
    esc, versionsOf, versionState, versionLabel, personaName, baseName, setName, ensure, touch, MAIN,
    addVersion, updateVersion, editVersion, deleteVersion, switchTo, differences, records, toast, LOG, lastVersionOf,
} from './pdata.js';
import { listPictures, imageUrl, galRec } from './pgallery.js';

const when = t => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What to do with changes that aren't in any version, before switching. Returns 'update' | {label} | 'drop' | 'cancel'. */
export async function askUnsaved(av, st) {
    const { Popup, POPUP_TYPE } = ctx();
    const cur = st.cur;
    const diff = cur ? differences(cur.snap, st.now).join(', ') : '';
    const buttons = cur ? [`Update "${cur.label}"`, 'Save as a new version', 'Throw them away'] : ['Save as a new version', 'Throw it away'];
    const html = cur ? `<h3>${esc(personaName(av))} has unsaved changes</h3><p>The persona was changed since "${esc(cur.label)}" was saved (${esc(diff)}). What should happen to those changes?</p>`
        : `<h3>${esc(personaName(av))} isn't saved as a version</h3><p>The persona as it is now isn't in any version. Keep it?</p>`;
    const p = new Popup(html, POPUP_TYPE.TEXT, '', { okButton: false, cancelButton: 'Cancel', customButtons: buttons.map((t, i) => ({ text: t, result: 10 + i })) });
    const r = await p.show();
    if (typeof r !== 'number' || r < 10) return 'cancel';
    const act = cur ? ['update', 'new', 'drop'][r - 10] : ['new', 'drop'][r - 10];
    if (act !== 'new') return act;
    const label = await ctx().Popup.show.input('Name for the new version', 'A short name you\'ll recognise, like "before the reveal".', '');
    return String(label || '').trim() ? { label: String(label).trim().slice(0, 80) } : 'cancel';
}
export const switchWithAsk = (av, id, opts = {}) => switchTo(av, id, { ...opts, ask: st => askUnsaved(av, st) });
/** Kept for older callers: switches to the version last in use. */
export const switchIdentityWithAsk = av => { const v = lastVersionOf(av); return v ? switchWithAsk(av, v.id) : Promise.resolve(false); };

/** 3.0.0: a version's own name and picture (both optional). Resolves true when something changed. */
export async function versionLookDialog(av, id) {
    const x = versionsOf(av).list.find(y => y.id === id);
    if (!x) return false;
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
    let files = [];
    try { files = await listPictures(av, MAIN); } catch (e) { console.warn(LOG, e); }
    let pick = x.picture || '';
    const box = document.createElement('div');
    box.className = 'cwp-look';
    const usual = galRec(av, MAIN).base;
    box.innerHTML = `<h3>Name and picture for "${esc(x.label)}"</h3>
      <p class="cwp-hint">While this version is in use, ${esc(baseName(av))} can go by another name and wear another picture. Leave them on "usual" to keep ${esc(baseName(av))}'s own.</p>
      <label class="cwp-f"><span>Name in this version</span><input type="text" class="text_pole" data-k="name" maxlength="80" value="${esc(x.name || '')}" placeholder="${esc(baseName(av))} (the usual name)"></label>
      <div class="cwp-f"><span>Picture in this version</span>
        <div class="cwp-look-pics" role="radiogroup">
          <button type="button" class="cwp-look-pic is-usual" data-pic="" role="radio">${usual ? `<img src="${esc(imageUrl(av, MAIN, usual))}" alt="">` : '<i class="fa-solid fa-user"></i>'}<span>Usual</span></button>
          ${files.map(f => `<button type="button" class="cwp-look-pic" data-pic="${esc(f)}" role="radio"><img src="${esc(imageUrl(av, MAIN, f))}" alt="" loading="lazy"></button>`).join('')}
        </div>
        ${files.length ? '' : '<small class="cwp-hint">No pictures in the gallery yet: add some in the persona editor\'s Gallery tab.</small>'}
      </div>`;
    const paint = () => box.querySelectorAll('.cwp-look-pic').forEach(b => { const on = b.dataset.pic === pick; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); });
    box.addEventListener('click', e => { const b = e.target.closest('.cwp-look-pic'); if (b) { pick = b.dataset.pic; paint(); } });
    paint();
    const r = await new Popup(box, POPUP_TYPE.CONFIRM, '', { okButton: 'Save', cancelButton: 'Cancel', wide: true, allowVerticalScrolling: true }).show();
    if (r !== POPUP_RESULT.AFFIRMATIVE) return false;
    const name = box.querySelector('[data-k="name"]').value.trim();
    await editVersion(av, id, { name: name === baseName(av) ? '' : name, picture: pick });
    return true;
}

/**
 * Save as…: a new version, with an optional tag and (3.0.0) an optional name of its own, starting from the persona as
 * it is now, a blank slate, or another persona's text. Resolves to the new item or null.
 */
export async function saveAsDialog(av, { before } = {}) {
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
    const others = records().filter(r => r.avatar !== av && r.current).sort((a, b) => a.name.localeCompare(b.name));
    const box = document.createElement('div');
    box.className = 'cwp-saveas';
    box.innerHTML = `
      <h3>Save ${esc(personaName(av))} as…</h3>
      <label class="cwp-f"><span class="cwp-label-l">Version name</span><input type="text" class="text_pole" data-k="label" maxlength="80" placeholder="Like &quot;after the reveal&quot;"></label>
      <label class="cwp-f"><span>Tag <small>(optional)</small></span><input type="text" class="text_pole" data-k="tag" maxlength="40" placeholder="Like &quot;AU&quot; or &quot;Act 2&quot;"></label>
      <label class="cwp-f"><span>Name in this version <small>(optional)</small></span><input type="text" class="text_pole" data-k="name" maxlength="80" placeholder="${esc(baseName(av))} (the usual name)"></label>
      <fieldset class="cwp-from"><legend>Start from</legend>
        <label><input type="radio" name="cwp-from" value="current" checked> A copy of ${esc(personaName(av))} as it is now</label>
        <label><input type="radio" name="cwp-from" value="blank"> A blank slate</label>
        <label><input type="radio" name="cwp-from" value="other"> A copy of another persona's text</label>
        <div class="cwp-other" hidden>
          <input type="search" class="text_pole" data-k="q" placeholder="Find a persona…" autocomplete="off">
          <select class="text_pole" data-k="other" size="6">${others.map(r => `<option value="${esc(r.avatar)}">${esc(r.name)}${r.title ? ` · ${esc(r.title)}` : ''}</option>`).join('')}</select>
        </div>
      </fieldset>
      <p class="cwp-hint">A copy is made once: editing one never changes the other. A picture of its own can be picked afterwards, in Versions → Name and picture.</p>`;
    const $q = s => box.querySelector(s);
    const sync = () => {
        $q('.cwp-other').hidden = $q('input[name="cwp-from"]:checked').value !== 'other';
    };
    box.addEventListener('change', sync);
    $q('[data-k="q"]').addEventListener('input', e => {
        const t = e.target.value.trim().toLowerCase();
        for (const o of $q('[data-k="other"]').options) o.hidden = !!t && !o.textContent.toLowerCase().includes(t);
    });
    let result = null;
    const p = new Popup(box, POPUP_TYPE.CONFIRM, '', {
        okButton: 'Create', cancelButton: 'Cancel', wide: false,
        onClosing: (popup) => {
            if (popup.result !== POPUP_RESULT.AFFIRMATIVE) return true;
            const from = $q('input[name="cwp-from"]:checked').value;
            const name = $q('[data-k="name"]').value.trim();
            const label = $q('[data-k="label"]').value.trim();
            const other = $q('[data-k="other"]').value;
            if (!label) { toast('Give the version a name.', 'warning'); $q('[data-k="label"]').focus(); return false; }
            if (from === 'other' && !other) { toast('Pick the persona to copy from.', 'warning'); return false; }
            result = { label, name: name === baseName(av) ? '' : name, tag: $q('[data-k="tag"]').value.trim(), name, from: from === 'other' ? { avatar: other } : from };
            return true;
        },
    });
    setTimeout(() => $q('[data-k="label"]')?.focus(), 60);
    await p.show();
    if (!result) return null;
    try {
        await before?.();
        const item = await addVersion(av, result);
        toast(`Saved "${result.label}"`);
        return item;
    } catch (e) {
        console.error(LOG, e);
        toast(String(e?.message || e), 'error');
        return null;
    }
}

/* ---------- compare ---------- */
function wordDiff(a, b) {
    const A = a.split(/(\s+)/), B = b.split(/(\s+)/);
    if (A.length * B.length > 4e6) return { a: esc(a), b: esc(b) };
    const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0, oa = '', ob = '';
    while (i < n && j < m) {
        if (A[i] === B[j]) { oa += esc(A[i]); ob += esc(B[j]); i++; j++; }
        else if (L[i + 1][j] >= L[i][j + 1]) oa += `<del>${esc(A[i++])}</del>`;
        else ob += `<ins>${esc(B[j++])}</ins>`;
    }
    while (i < n) oa += `<del>${esc(A[i++])}</del>`;
    while (j < m) ob += `<ins>${esc(B[j++])}</ins>`;
    return { a: oa, b: ob };
}
async function compare(av, id) {
    const st = versionState(av), x = st.list.find(y => y.id === id);
    if (!x) return;
    const keys = ['description', 'title', 'lorebook', 'position', 'depth', 'role'];
    const body = keys.filter(k => String(x.snap[k] ?? '') !== String(st.now[k] ?? '')).map(k => {
        const d = wordDiff(String(x.snap[k] ?? ''), String(st.now[k] ?? ''));
        return `<section class="lrt-ver-cmp"><h4>${esc(k[0].toUpperCase() + k.slice(1))}</h4><div class="lrt-ver-cmp-cols"><div><small>${esc(x.label)}</small><div class="lrt-ver-cmp-text">${d.a || '<em>empty</em>'}</div></div><div><small>The persona now</small><div class="lrt-ver-cmp-text">${d.b || '<em>empty</em>'}</div></div></div></section>`;
    }).join('') || '<p>The persona matches this version.</p>';
    await ctx().Popup.show.text(`"${esc(x.label)}" compared with the persona`, `<div class="lrt-ver-cmpwrap">${body}</div>`, { wide: true, large: true });
}

/** The Versions window: every version, and everything you can do to them. */
export async function openVersions(av, { onChange } = {}) {
    const { Popup, POPUP_TYPE } = ctx();
    const box = document.createElement('div');
    box.className = 'lrt-ver cwp-ver';
    let busy = false;
    const paint = () => {
        const st = versionState(av);
        const status = !st.list.length ? 'No versions yet. Save as… keeps the persona as it is now as "Original" and starts a new version.'
            : !st.cur ? 'The persona isn\'t in any saved version right now.'
            : st.dirty ? `${esc(personaName(av))} is <b>${esc(versionLabel(av, st.cur))}</b>, with changes since it was saved (${esc(differences(st.cur.snap, st.now).join(', '))}).`
            : `${esc(personaName(av))} is <b>${esc(versionLabel(av, st.cur))}</b>.`;
        const rows = st.list.map(x => {
            const isCur = x.id === st.active, diff = differences(x.snap, st.now);
            return `<li class="lrt-ver-item${isCur ? ' is-active' : ''}">
              ${x.picture ? `<img class="cwp-vpic" src="${esc(imageUrl(av, MAIN, x.picture))}" alt="">` : '<span class="cwp-vpic is-none"></span>'}
              <div class="lrt-ver-main">
                <span class="lrt-ver-name"><b>${esc(x.label)}</b>${x.tag ? `<span class="cwp-vtag">${esc(x.tag)}</span>` : ''}${x.name ? `<span class="cwp-vname" title="Goes by this name in this version">as ${esc(x.name)}</span>` : ''}${isCur ? '<span class="lrt-ver-pill">in use</span>' : ''}</span>
                <small>saved ${esc(when(x.saved))} · ${diff.length ? `differs in ${esc(diff.join(', '))}` : 'same as the persona'}</small>
              </div>
              <div class="lrt-ver-tools">
                ${isCur && !diff.length ? '' : `<button type="button" class="menu_button lrt-ver-use" data-ver="use" data-id="${esc(x.id)}">Use</button>`}
                <button type="button" class="menu_button" data-ver="cmp" data-id="${esc(x.id)}" title="Compare with the persona"${diff.length ? '' : ' disabled'}><i class="fa-solid fa-code-compare"></i></button>
                <button type="button" class="menu_button" data-ver="look" data-id="${esc(x.id)}" title="Name and picture in this version"><i class="fa-solid fa-id-badge"></i></button>
                <button type="button" class="menu_button" data-ver="edit" data-id="${esc(x.id)}" title="Rename or tag"><i class="fa-solid fa-tag"></i></button>
                <button type="button" class="menu_button" data-ver="del" data-id="${esc(x.id)}" title="Delete this version"><i class="fa-solid fa-trash-can"></i></button>
              </div></li>`;
        }).join('');
        box.innerHTML = `
          <h3>Versions of ${esc(baseName(av))}</h3>
          <p class="lrt-ver-status${st.dirty ? ' is-dirty' : ''}">${status}</p>
          <div class="lrt-ver-new"><button type="button" class="menu_button" data-ver="saveas"><i class="fa-solid fa-plus"></i> Save as…</button>
            ${st.dirty ? `<button type="button" class="menu_button" data-ver="update" data-id="${esc(st.cur.id)}"><i class="fa-solid fa-floppy-disk"></i> Update "${esc(st.cur.label)}"</button>` : ''}
            <button type="button" class="menu_button" data-ver="rename" title="The name versions without their own use"><i class="fa-solid fa-pen"></i> Usual name: ${esc(baseName(av))}</button></div>
          <ol class="lrt-ver-list">${rows}</ol>
          <p class="lrt-ver-hint">A version holds the description (and its sections), title, position, depth, role and lorebook, and can have a name and picture of its own (<i class="fa-solid fa-id-badge"></i>).${libRaw().followChat !== false ? ' Each chat remembers its version and switches the persona back to it.' : ''}</p>`;
    };
    box.addEventListener('click', async e => {
        const b = e.target.closest('[data-ver]');
        if (!b || busy) return;
        busy = true; box.classList.add('is-busy');
        try {
            const id = b.dataset.id;
            switch (b.dataset.ver) {
                case 'saveas': await saveAsDialog(av); break;
                case 'update': updateVersion(av, id); toast('Version updated'); break;
                case 'use': await switchWithAsk(av, id); break;
                case 'cmp': await compare(av, id); break;
                case 'look': await versionLookDialog(av, id); break;
                case 'edit': {
                    const x = versionsOf(av).list.find(y => y.id === id); if (!x) break;
                    const label = await ctx().Popup.show.input('Version name', '', x.label); if (label == null) break;
                    const tag = await ctx().Popup.show.input('Tag (optional)', 'Leave empty for no tag.', x.tag || ''); if (tag == null) break;
                    await editVersion(av, id, { label, tag });
                    break;
                }
                case 'del': {
                    const x = versionsOf(av).list.find(y => y.id === id); if (!x) break;
                    if (await ctx().Popup.show.confirm(`Delete the version "${esc(x.label)}"?`, 'The persona stays as it is; only this saved version goes.')) deleteVersion(av, id);
                    break;
                }
                case 'rename': {
                    const name = String(await ctx().Popup.show.input('Usual name', 'The name versions without a name of their own use.', baseName(av)) || '').trim();
                    if (!name) break;
                    const st = versionState(av);
                    if (st.cur?.name) { const r = ensure(av); r.identities[MAIN] = { ...(r.identities[MAIN] || {}), name }; touch(); }
                    else setName(av, name);
                    break;
                }
            }
            paint();
            onChange?.();
        } catch (err) { console.error(LOG, err); toast(String(err.message || err), 'error'); }
        finally { busy = false; box.classList.remove('is-busy'); }
    });
    paint();
    await new Popup(box, POPUP_TYPE.TEXT, '', { okButton: 'Close', wider: true, allowVerticalScrolling: true }).show();
    onChange?.();
}

/** A bar showing which version the persona is in, with a quick switch. */
export function barHtml(av) {
    const st = versionState(av);
    const groups = st.list.map(x => `<option value="${esc(x.id)}"${x.id === st.active ? ' selected' : ''}>${esc(x.label)}${x.tag ? ` [${esc(x.tag)}]` : ''}${x.name ? ` (as ${esc(x.name)})` : ''}</option>`).join('');
    return `<div class="lrt-ver-bar cwp-ver-bar${st.dirty ? ' is-dirty' : ''}" data-pav="${esc(av)}">
      <i class="fa-solid fa-code-branch" aria-hidden="true"></i>
      ${st.list.length ? `<select class="lrt-ver-pick" aria-label="Version">${st.cur ? '' : '<option value="" selected>Not a saved version</option>'}${groups}</select>` : '<span class="lrt-ver-none">No versions</span>'}
      ${st.dirty ? '<span class="lrt-ver-flag" title="Changed since this version was saved">edited</span>' : ''}
      <button type="button" class="lrt-ver-open" data-pver="open" title="Versions">${st.list.length ? 'Versions' : 'Save a version'}</button>
    </div>`;
}
/** Wires persona bars inside `root` (event delegation, once per root). */
export function wireBars(root, { onChange, before } = {}) {
    if (!root || root.dataset.cwpVerWired) return;
    root.dataset.cwpVerWired = '1';
    root.addEventListener('change', async e => {
        const sel = e.target.closest('.cwp-ver-bar .lrt-ver-pick'); if (!sel || !sel.value) return;
        const av = sel.closest('.cwp-ver-bar').dataset.pav;
        sel.disabled = true;
        try { if (await before?.() !== false) await switchWithAsk(av, sel.value); } catch (err) { toast(String(err.message || err), 'error'); }
        finally { sel.disabled = false; onChange?.(av); }
    });
    root.addEventListener('click', async e => {
        const b = e.target.closest('.cwp-ver-bar [data-pver="open"]'); if (!b) return;
        e.preventDefault(); e.stopPropagation();
        const av = b.closest('.cwp-ver-bar').dataset.pav;
        if (await before?.() === false) return;
        await openVersions(av, { onChange: () => onChange?.(av) });
    });
}
