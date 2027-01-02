// 3.4.0: alternate texts for single fields (description, personality, scenario, example dialogue, main prompt,
// post-history instructions). Takes over from the Alternate Fields extension (SillyTavern-AlternateDescriptions).
//
// They are kept exactly where that extension kept them: in the card, data.extensions.alternate_fields
// = { alt_descriptions: [{ title, content }], … }. So everything saved with it is here without a copy, and it
// travels with the card. Dossier adds an id to an entry once it's used, and .active = { alt_descriptions: id },
// to know which alternate the card's text came from after the text has been edited. The old extension ignores both.
//
// Card versions (lib/versions.js) are whole cards; these are one field at a time.

import { ctx } from './host.js';
import { ask, wordDiff } from './versions.js';
import { SlashCommandEnumValue, enumTypes } from '../../../../slash-commands/SlashCommandEnumValue.js';

const STORE = 'alternate_fields';
const LEGACY = 'alternate_descriptions';   // the old extension's 0.1/0.2 format, descriptions only

/** card field → where its alternates are stored, SillyTavern's text box for it, and the name /altfield uses. */
export const ALT_FIELDS = {
    description: { store: 'alt_descriptions', box: 'description_textarea', cmd: 'description', label: 'Description' },
    personality: { store: 'alt_personalities', box: 'personality_textarea', cmd: 'personality', label: 'Personality' },
    scenario: { store: 'alt_scenarios', box: 'scenario_pole', cmd: 'scenario', label: 'Scenario' },
    mes_example: { store: 'alt_example_dialogue', box: 'mes_example_textarea', cmd: 'example dialogue', label: 'Example dialogue' },
    system_prompt: { store: 'alt_main_prompts', box: 'system_prompt_textarea', cmd: 'main prompt', label: 'Main prompt' },
    post_history_instructions: { store: 'alt_post_history', box: 'post_history_instructions_textarea', cmd: 'post-history instructions', label: 'Post-history instructions' },
};
/** SillyTavern text box id → card field. */
export const ALT_BY_BOX = Object.fromEntries(Object.entries(ALT_FIELDS).map(([k, f]) => [f.box, k]));

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const toast = (m, t = 'success') => globalThis.toastr?.[t]?.(m, 'Alternates', { timeOut: 3500 });
/** Cards can hold Windows line breaks; text boxes never do. */
const norm = s => String(s ?? '').replace(/\r\n?/g, '\n').trim();
const same = (a, b) => norm(a) === norm(b);

/** The alternates in a card's extensions, tidied: { list, active }. */
function readStore(ext, key) {
    const f = ALT_FIELDS[key], all = ext?.[STORE] || {};
    const tidy = (a, i) => (typeof a === 'string' ? { title: `${f.label} ${i + 1}`, content: a }
        : a && typeof a === 'object' ? { ...a, title: String(a.title ?? ''), content: String(a.content ?? a.description ?? '') } : null);
    const list = (Array.isArray(all[f.store]) ? all[f.store] : []).map(tidy).filter(Boolean);
    if (key === 'description' && Array.isArray(ext?.[LEGACY])) {
        for (const a of ext[LEGACY].map(tidy)) if (a && !list.some(x => same(x.content, a.content))) list.push(a);
    }
    return { list, active: all.active?.[f.store] || null };
}
const chidOf = avatar => ctx().characters.findIndex(c => c.avatar === avatar);
/** avatar: the card's file; '' = the new character being made. */
const extOf = avatar => (avatar ? ctx().characters[chidOf(avatar)]?.data?.extensions : ctx().createCharacterData?.extensions);
/** A field's alternates as SillyTavern holds them now (a copy). */
export const readAlternates = (avatar, key) => readStore(extOf(avatar), key);

/** From the file, so a tab that has been open for a while doesn't write old alternates back. */
async function load(avatar, key) {
    if (!avatar) return readStore(extOf(''), key);
    const r = await fetch('/api/characters/get', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar_url: avatar }) });
    if (!r.ok) throw new Error(`Couldn't read the card (${r.status})`);
    return readStore((await r.json()).data?.extensions, key);
}
/** Write one field's alternates: the file, SillyTavern's copy, and the form's hidden copy (which its own save starts from). */
export async function storeAlternates(avatar, key, { list, active }) {
    const f = ALT_FIELDS[key];
    const patch = { [f.store]: list.map(a => ({ ...a })), active: { [f.store]: active } };
    const put = data => {
        data.extensions ??= {};
        const old = data.extensions[STORE] || {};
        data.extensions[STORE] = { ...old, [f.store]: list.map(a => ({ ...a })), active: { ...(old.active || {}), [f.store]: active } };
        if (key === 'description' && data.extensions[LEGACY]) data.extensions[LEGACY] = null;
    };
    if (!avatar) { const d = ctx().createCharacterData; if (d) put(d); return; }
    const c = ctx(), i = chidOf(avatar), ch = c.characters[i];
    const legacy = key === 'description' && ch?.data?.extensions?.[LEGACY] ? { [LEGACY]: null } : {};
    // SillyTavern's copy first, so a save it makes meanwhile already has these
    if (ch) {
        ch.data ??= {};
        put(ch.data);
    }
    if (ch?.json_data) {
        try {
            const j = JSON.parse(ch.json_data);
            j.data ??= {};
            put(j.data);
            ch.json_data = JSON.stringify(j);
            if (Number(c.characterId) === i) { const el = document.getElementById('character_json_data'); if (el) el.value = ch.json_data; }
        } catch (e) { console.warn('[Dossier] alternates: json_data', e); }
    }
    const r = await fetch('/api/characters/merge-attributes', {
        method: 'POST', headers: c.getRequestHeaders(),
        body: JSON.stringify({ avatar, data: { extensions: { [STORE]: patch, ...legacy } } }),
    });
    if (!r.ok) throw new Error(`Couldn't save the alternates (${r.status})`);
}

/** What to merge into a card's data.extensions for these alternates ({ field: { list, active } }); used by Quick edit's Save. */
export function alternatesPatch(avatar, byKey) {
    const keys = Object.keys(byKey); if (!keys.length) return {};
    const out = { active: {} };
    for (const k of keys) { const f = ALT_FIELDS[k]; out[f.store] = byKey[k].list; out.active[f.store] = byKey[k].active; }
    return { [STORE]: out, ...(byKey.description && extOf(avatar)?.[LEGACY] ? { [LEGACY]: null } : {}) };
}

const linkedIn = (v, text) => v.list.find(a => a.id && a.id === v.active && same(a.content, text)) || (norm(text) ? v.list.find(a => same(a.content, text)) : undefined);
const freeTitle = (v, key) => { const w = ALT_FIELDS[key].label.toLowerCase(); let n = v.list.length + 1; while (v.list.some(a => a.title.toLowerCase() === `${w} #${n}`)) n++; return `${w} #${n}`; };

/**
 * 3.5.0: a field's alternates as tabs above its text box, like the greetings. The lit tab is the text in the card:
 * typing changes both. A text that isn't one of the alternates shows as "Current text", and is kept as an
 * alternate of its own when another tab is picked, so nothing is lost by clicking around.
 *   host     the element to draw in           css     { pill, on, add, tool } class names
 *   getText/setText  the field (setText must fire an input event)
 *   load() → { list, active }                 save(v) → write them; wait = ms to hold typing back before a save
 *   window(row)  opens the list of all alternates
 */
export class AltRow {
    constructor(o) {
        Object.assign(this, o);
        this.v = { list: [], active: null }; this.linked = null; this.pending = false; this.timer = 0;
        this.host.addEventListener('click', e => {
            const b = e.target.closest('[data-altrow]'); if (!b) return;
            e.preventDefault(); e.stopPropagation();
            this.act(b.dataset.altrow, Number(b.dataset.i)).catch(err => { console.error('[Dossier] alternates', err); toast(err.message || String(err), 'error'); });
        });
        this.reload();
    }
    /** The card changed somewhere else (a version, the list window): take what it has now. */
    reload() {
        if (!this.pending) this.v = this.load();
        this.linked = linkedIn(this.v, this.getText()) || null;
        this.render();
    }
    /** The text box changed. byHand: the user typed, so the lit alternate changes along. */
    input(byHand) {
        if (!byHand) { this.reload(); return; }
        const text = this.getText();
        if (this.linked) {
            if (this.linked.content === text) return;
            this.linked.content = text;
            this.changed(this.wait || 0);
        } else if (!norm(text) !== this.wasEmpty) this.render();
    }
    changed(wait = 0) {
        this.pending = true;
        clearTimeout(this.timer);
        if (wait) this.timer = setTimeout(() => this.flush(), wait); else return this.flush();
    }
    async flush() {
        clearTimeout(this.timer);
        if (!this.pending) return;
        this.pending = false;
        try { await this.save(this.v); }
        catch (e) { this.pending = true; console.error('[Dossier] alternates', e); toast(e.message || String(e), 'error'); }
    }
    light(a) { a.id ||= uid(); this.v.active = a.id; this.linked = a; }
    /** The card's own text, if it isn't an alternate yet, becomes one. */
    keep(title) {
        if (this.linked || !norm(this.getText())) return null;
        const a = { title: title || freeTitle(this.v, this.key), content: this.getText() };
        this.v.list.push(a);
        return a;
    }
    async pick(a) {
        const kept = this.keep();
        this.light(a);
        await this.changed();
        this.setText(a.content);
        this.render();
        if (kept) toast(`The text that was in the card is kept as "${kept.title}".`, 'info');
    }
    async act(what, i) {
        const a = this.linked;
        switch (what) {
            case 'pick': if (this.v.list[i] && this.v.list[i] !== a) await this.pick(this.v.list[i]); break;
            case 'add': {
                // the first one names the text that's there; after that, a copy of the text to change
                const kept = this.keep(this.v.list.length ? '' : 'Original');
                if (kept && this.v.list.length > 1) { this.light(kept); toast(`Saved as "${kept.title}".`); }
                else { const n = { title: freeTitle(this.v, this.key), content: this.getText() }; this.v.list.push(n); this.light(n); }
                await this.changed(); this.render(); this.focus?.();
                break;
            }
            case 'rename': {
                if (!a) break;
                const t = await askTitle('Name of this alternate', a.title); if (!t) break;
                a.title = t; await this.changed(); this.render(); break;
            }
            case 'del': {
                if (!a) break;
                const at = this.v.list.indexOf(a), next = this.v.list[at + 1] || this.v.list[at - 1];
                if (!await ctx().Popup.show.confirm(`Delete "${esc(a.title)}"?`, next ? `It can't be brought back. The card switches to "${esc(next.title)}".` : 'The text itself stays in the card.')) break;
                this.v.list.splice(this.v.list.indexOf(a), 1); this.v.active = null; this.linked = null;
                if (next) this.light(next);
                await this.changed();
                if (next) this.setText(next.content);
                this.render(); break;
            }
            case 'list': await this.flush(); await this.window(this); this.reload(); break;
        }
    }
    render() {
        const c = this.css, { list } = this.v, on = this.linked;
        this.wasEmpty = !norm(this.getText());
        const loose = !on && !this.wasEmpty && list.length;
        const tab = (label, lit, attrs) => `<button type="button" role="tab" aria-selected="${!!lit}" class="${c.pill}${lit ? ` ${c.on}` : ''}" ${attrs}><span>${esc(label)}</span></button>`;
        const tool = (act, ic, label) => `<button type="button" class="${c.tool}" data-altrow="${act}" title="${label}" aria-label="${label}"><i class="fa-solid ${ic}" aria-hidden="true"></i></button>`;
        this.host.classList.toggle('is-none', !list.length);
        this.host.innerHTML = `<div class="cw-alt-tabs" role="tablist" aria-label="Alternates">${list.map((a, i) => tab(a.title || `Alternate ${i + 1}`, a === on, `data-altrow="pick" data-i="${i}" title="${esc(a.title)}"`)).join('')}${loose ? tab('Current text', true, 'title="The text in the card isn\'t one of the alternates yet. It\'s kept as one when you pick another."') : ''}<button type="button" class="${c.pill} ${c.add}" data-altrow="add" title="${loose ? 'Keep the current text as an alternate' : 'Another version of this text, starting from a copy'}">${loose ? '+ Keep this one' : '+ Alternate'}</button></div>`
            + (list.length ? `<span class="cw-alt-tools">${on ? tool('rename', 'fa-pen', 'Rename') + tool('del', 'fa-trash-can', 'Delete') : ''}${tool('list', 'fa-list', 'See all and compare')}</span>` : '');
    }
}

const askTitle = async (title, value) => {
    const r = await ctx().Popup.show.input(title, 'A short name you\'ll recognise.', value);
    const s = String(r || '').trim();
    return s ? s.slice(0, 80) : null;
};

/**
 * The Alternates window for one field.
 * io: { load, store } to work on a draft instead of the card (Quick edit).
 * getText/setText: the field in whichever editor is open (setText leaves saving the card to that editor).
 */
export async function openAlternates({ key, avatar = '', name = '', getText, setText, onChange, io }) {
    const f = ALT_FIELDS[key]; if (!f) return;
    const what = f.label.toLowerCase();
    let v;
    try { v = await (io ? io.load() : load(avatar, key)); } catch (e) { toast(e.message, 'error'); return; }
    const { Popup, POPUP_TYPE } = ctx();
    const box = document.createElement('div');
    box.className = 'lrt-ver cw-alts';
    const open = new Set();   // entries being edited (by object)
    let timer = 0, pending = false, busy = false, chain = Promise.resolve();

    const save = () => {
        clearTimeout(timer); pending = false;
        chain = chain.then(() => (io ? io.store(v) : storeAlternates(avatar, key, v))).then(() => onChange?.(), e => { pending = true; console.error('[Dossier] alternates', e); toast(e.message || String(e), 'error'); });
        return chain;
    };
    const saveSoon = () => { pending = true; clearTimeout(timer); timer = setTimeout(save, 600); };
    const match = () => { const t = getText(); return v.list.find(a => a.id && a.id === v.active && same(a.content, t)) || v.list.find(a => same(a.content, t)); };
    const origin = () => v.list.find(a => a.id && a.id === v.active);
    const mark = a => { a.id ||= uid(); v.active = a.id; };
    const nextTitle = () => { let n = v.list.length + 1; while (v.list.some(a => a.title.toLowerCase() === `${what} #${n}`)) n++; return `${what} #${n}`; };

    const tokens = (a, i) => ctx().getTokenCountAsync(a.content).then(n => { const el = box.querySelector(`[data-alt-tok="${i}"]`); if (el) el.textContent = `${n.toLocaleString()} tokens`; }).catch(() => {});
    const fit = ta => { ta.style.height = 'auto'; ta.style.height = `${Math.min(innerHeight * 0.6, ta.scrollHeight + 4)}px`; };
    const paintStatus = () => {
        const now = getText(), hit = match(), from = origin(), el = box.querySelector('.lrt-ver-status');
        const loose = !hit && norm(now);
        el.classList.toggle('is-dirty', !!loose);
        el.innerHTML = hit ? `The card uses <b>${esc(hit.title || 'an unnamed alternate')}</b>.`
            : !norm(now) ? `The card's ${esc(what)} is empty.`
            : from ? `The card's ${esc(what)} has changed since it was set to <b>${esc(from.title)}</b>.`
            : v.list.length ? `The card's ${esc(what)} isn't saved as an alternate.`
            : `No alternates yet. Save the card's ${esc(what)} as the first one, then write another.`;
        box.querySelector('[data-alt="keep"]').hidden = !loose;
        const up = box.querySelector('[data-alt="update"]');
        up.hidden = !(loose && from);
        up.querySelector('span').textContent = from ? `Update "${from.title}"` : '';
        box.querySelectorAll('.lrt-ver-item').forEach((li, i) => {
            const on = v.list[i] === hit;
            li.classList.toggle('is-active', on);
            li.querySelector('.lrt-ver-pill').hidden = !on;
            li.querySelector('[data-alt="use"]').hidden = on;
            li.querySelector('[data-alt="cmp"]').hidden = on || !norm(now);
        });
    };
    const paint = () => {
        box.innerHTML = `
          <h3>${esc(f.label)}: alternates${name ? ` for ${esc(name)}` : ''}</h3>
          <p class="lrt-ver-status"></p>
          <div class="lrt-ver-new">
            <button type="button" class="menu_button" data-alt="update" hidden><i class="fa-solid fa-floppy-disk"></i> <span></span></button>
            <button type="button" class="menu_button" data-alt="keep" hidden><i class="fa-solid fa-floppy-disk"></i> Save the card's text as an alternate</button>
            <button type="button" class="menu_button" data-alt="add"><i class="fa-solid fa-plus"></i> Write a new one</button>
          </div>
          <ol class="lrt-ver-list">${v.list.map((a, i) => `
            <li class="lrt-ver-item" data-i="${i}">
              <div class="cw-alt-head">
                <input type="text" class="text_pole cw-alt-title" value="${esc(a.title)}" maxlength="80" placeholder="Name" aria-label="Name of this alternate">
                <span class="lrt-ver-pill" hidden>in use</span>
                <small class="cw-alt-tok" data-alt-tok="${i}"></small>
                <div class="lrt-ver-tools">
                  <button type="button" class="menu_button lrt-ver-use" data-alt="use">Use</button>
                  <button type="button" class="menu_button" data-alt="edit" title="${open.has(a) ? 'Close the text' : 'Read and edit'}" aria-label="${open.has(a) ? 'Close the text' : 'Read and edit'}"><i class="fa-solid ${open.has(a) ? 'fa-chevron-up' : 'fa-pen'}"></i></button>
                  <button type="button" class="menu_button" data-alt="cmp" title="Compare with the card" aria-label="Compare with the card"><i class="fa-solid fa-code-compare"></i></button>
                  <button type="button" class="menu_button" data-alt="del" title="Delete" aria-label="Delete"><i class="fa-solid fa-trash-can"></i></button>
                </div>
              </div>
              ${open.has(a) ? `<textarea class="text_pole cw-alts-text" aria-label="Text">${esc(a.content)}</textarea>`
                : `<button type="button" class="cw-alt-peek" data-alt="edit" title="Read and edit">${esc(a.content.slice(0, 400)) || '<em>empty</em>'}</button>`}
            </li>`).join('')}</ol>
          <p class="lrt-ver-hint">${io ? 'Changes here are saved with the card when you press Save.' : 'Names and edits here save by themselves, in the card.'} <b>Use</b> puts the text in the card's ${esc(what)}. Alternates aren't sent to the AI, but they go along when you export or share the card.</p>`;
        paintStatus();
        v.list.forEach(tokens);
        requestAnimationFrame(() => box.querySelectorAll('.cw-alts-text').forEach(fit));
    };

    const use = async a => {
        const now = getText();
        if (norm(now) && !match()) {
            const from = origin();
            const opts = [from && ['update', `Update "${from.title}"`], ['new', 'Save it as a new alternate'], ['drop', 'Replace it']].filter(Boolean);
            const n = await ask(`Keep the card's ${what}?`, '<p>The text in the card now isn\'t saved as an alternate, so switching would replace it.</p>', opts.map(o => o[1]));
            if (n < 0) return;
            if (opts[n][0] === 'update') from.content = now;
            if (opts[n][0] === 'new') {
                const t = await askTitle('Name for the text in the card now', nextTitle()); if (!t) return;
                v.list.push({ title: t, content: now });
            }
        }
        mark(a);
        await save();
        if (pending) return;   // the save failed: leave the card as it is
        setText(a.content);
        paint();
        toast(`${f.label}: "${a.title}"`);
    };

    box.addEventListener('input', e => {
        const li = e.target.closest('[data-i]'); if (!li) return;
        const i = Number(li.dataset.i), a = v.list[i];
        if (e.target.classList.contains('cw-alt-title')) a.title = e.target.value;
        else if (e.target.classList.contains('cw-alts-text')) { a.content = e.target.value; fit(e.target); tokens(a, i); }
        else return;
        paintStatus(); saveSoon();
    });
    box.addEventListener('click', async e => {
        const b = e.target.closest('[data-alt]'); if (!b || busy) return;
        busy = true;
        try {
            const li = b.closest('[data-i]'), a = li ? v.list[Number(li.dataset.i)] : null;
            switch (b.dataset.alt) {
                case 'keep': {
                    const t = await askTitle(`Save the card's ${what} as`, v.list.length ? nextTitle() : 'Original'); if (!t) break;
                    const n = { title: t, content: getText() };
                    v.list.push(n); mark(n); await save(); paint(); break;
                }
                case 'update': { const o = origin(); if (o) { o.content = getText(); await save(); paint(); } break; }
                case 'add': {
                    const n = { title: nextTitle(), content: '' };
                    v.list.push(n); open.add(n); await save(); paint();
                    box.querySelector('.lrt-ver-item:last-child .cw-alts-text')?.focus(); break;
                }
                case 'use': await use(a); break;
                case 'edit': {
                    const at = Number(li.dataset.i), was = open.has(a);
                    was ? open.delete(a) : open.add(a); paint();
                    if (!was) box.querySelector(`[data-i="${at}"] .cw-alts-text`)?.focus({ preventScroll: true });
                    break;
                }
                case 'cmp': {
                    const d = wordDiff(norm(a.content), norm(getText()));
                    await ctx().Popup.show.text(`"${esc(a.title)}" compared with the card`, `<div class="lrt-ver-cmpwrap"><div class="lrt-ver-cmp-cols"><div><small>${esc(a.title)}</small><div class="lrt-ver-cmp-text">${d.a || '<em>empty</em>'}</div></div><div><small>The card now</small><div class="lrt-ver-cmp-text">${d.b}</div></div></div></div>`, { wide: true, large: true });
                    break;
                }
                case 'del': {
                    if (norm(a.content) && !await ctx().Popup.show.confirm(`Delete "${esc(a.title)}"?`, 'This alternate can\'t be brought back. The card\'s own text stays as it is.')) break;
                    v.list.splice(v.list.indexOf(a), 1); open.delete(a);
                    if (a.id && v.active === a.id) v.active = null;
                    await save(); paint(); break;
                }
            }
        } finally { busy = false; }
    });
    paint();
    await new Popup(box, POPUP_TYPE.TEXT, '', { okButton: 'Close', wider: true, allowVerticalScrolling: true }).show();
    if (pending) await save(); else await chain;
}

/** /altfield, as the old extension had it, so Quick Replies that use it keep working. Skipped while that extension is on. */
export function registerAltCommand() {
    const { SlashCommandParser, SlashCommand, SlashCommandNamedArgument, ARGUMENT_TYPE } = ctx();
    if (!SlashCommandParser || !SlashCommandNamedArgument || SlashCommandParser.commands?.altfield) return;
    const keyOf = v => Object.keys(ALT_FIELDS).find(k => ALT_FIELDS[k].cmd === String(v ?? '').trim().toLowerCase());
    const current = () => {
        const c = ctx();
        if (c.menuType === 'create') return '';
        return c.groupId ? document.getElementById('avatar_url_pole')?.value || '' : c.characters[c.characterId]?.avatar || '';
    };
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'altfield',
        callback: ({ field, name }) => {
            const key = keyOf(field);
            if (!key) return `Error: Unknown field "${field}". Available fields: ${Object.values(ALT_FIELDS).map(f => f.cmd).join(', ')}`;
            const { list } = readStore(extOf(current()), key);
            if (!list.length) return `Error: No alternates found for ${field}`;
            const want = String(name ?? '').trim();
            const a = want ? list.find(x => x.title.trim() === want) : list[Math.floor(Math.random() * list.length)];
            if (!a) return `Error: No alternate named "${want}" found for ${field}. Available: ${list.map(x => x.title).join(', ')}`;
            const el = document.getElementById(ALT_FIELDS[key].box);
            if (el) { el.value = a.content; el.dispatchEvent(new Event('input', { bubbles: true })); }
            return a.content;
        },
        helpString: 'Put one of a field\'s alternates (Dossier) into the open character\'s card. Without a name, a random one. The text in the card now is replaced without being saved.<br><code>/altfield field=scenario name="Savior"</code>',
        returns: ARGUMENT_TYPE.STRING,
        namedArgumentList: [
            SlashCommandNamedArgument.fromProps({ name: 'field', description: 'the field to change', typeList: [ARGUMENT_TYPE.STRING], isRequired: true, forceEnum: true,
                enumProvider: () => Object.values(ALT_FIELDS).map(f => new SlashCommandEnumValue(f.cmd, f.label, enumTypes.name)) }),
            SlashCommandNamedArgument.fromProps({ name: 'name', description: 'the alternate\'s name', typeList: [ARGUMENT_TYPE.STRING],
                enumProvider: ex => { const k = keyOf(ex.namedArgumentList.find(x => x.name === 'field')?.value); return k ? readStore(extOf(current()), k).list.map(a => new SlashCommandEnumValue(a.title, a.content.slice(0, 50), enumTypes.name)) : []; } }),
        ],
    }));
}
