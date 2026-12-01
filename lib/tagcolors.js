// Character Workspace 2.1.0: tag colours for the Library and the editor.
//
// Every tag chip carries its own colours as CSS variables (set here), and two classes on <html> pick which
// are used (style.css): Tag colours = theme (the theme's accent, as before) | colourful (each tag its own
// colour, worked out from its name, so a tag is always the same colour) | st (the colours set in SillyTavern's
// tag manager, colourful where none is set); Tag style = soft | solid | outline.

import { libRaw } from './host.js';

export const TAG_COLOURS = [['theme', 'The theme\'s colour'], ['colourful', 'Colourful: each tag its own colour'], ['st', 'SillyTavern\'s tag colours (colourful where none is set)']];
export const TAG_STYLES = [['soft', 'Soft tint'], ['solid', 'Solid'], ['outline', 'Outline']];

/** A stable hue from a tag's name. */
export function tagHue(name) {
    let h = 0;
    for (const ch of String(name ?? '').toLowerCase()) h = (Math.imul(h, 31) + ch.codePointAt(0)) >>> 0;
    // golden-angle spread so similar names don't land on similar hues
    return Math.round((h * 137.508) % 360);
}

/** Only plain colour values from the tag manager reach a style attribute. */
const safeColour = v => (typeof v === 'string' && /^[#a-zA-Z0-9(),.%\s/-]{1,60}$/.test(v.trim()) ? v.trim() : '');

/** The CSS variables for one tag: --tg-h (its hue), and --tg-st / --tg-st-fg (SillyTavern's colours, if set). */
export function tagVars(tag) {
    const parts = [`--tg-h:${tagHue(tag?.name)}`];
    const bg = safeColour(tag?.color), fg = safeColour(tag?.color2);
    if (bg) parts.push(`--tg-st:${bg}`);
    if (fg) parts.push(`--tg-st-fg:${fg}`);
    return parts.join(';');
}
/** As an attribute, for HTML strings. */
export const tagStyleAttr = tag => ` style="${tagVars(tag)}"`;

/** Puts the chosen colours and style on <html> (only when they change). */
export function applyTagClasses() {
    const lib = libRaw(), root = document.documentElement;
    const want = new Set([`cw-tg-${lib.tagColours || 'theme'}`, `cw-tgs-${lib.tagStyle || 'soft'}`]);
    for (const c of [...root.classList]) if ((c.startsWith('cw-tg-') || c.startsWith('cw-tgs-')) && !want.has(c)) root.classList.remove(c);
    for (const c of want) if (!root.classList.contains(c)) root.classList.add(c);
}

/** SillyTavern's own tag chips (e.g. #tagList in the editor): give each its variables from SillyTavern's tag list. */
export function colourStTags(box) {
    if (!box) return;
    const tags = SillyTavern.getContext().tags || [];
    for (const el of box.querySelectorAll('.tag')) {
        const t = tags.find(x => x.id === el.id) || { name: el.querySelector('.tag_name')?.textContent || el.textContent };
        const v = tagVars(t);
        if (el.dataset.cwTg !== v) {
            el.dataset.cwTg = v;
            for (const p of v.split(';')) { const [k, val] = p.split(':'); el.style.setProperty(k, val); }
            if (!/--tg-st:/.test(v)) { el.style.removeProperty('--tg-st'); el.style.removeProperty('--tg-st-fg'); }
        }
    }
}

// 2.1.0: a card's tags stay on one row; the ones that don't fit become "+N" (with their names as a tooltip)
export function fitTags(box) {
    const tags = [...box.querySelectorAll('.lrt-lib-tag:not(.is-more)')];
    let more = box.querySelector('.lrt-lib-tag.is-more');
    for (const t of tags) { t.hidden = false; t.classList.remove('is-squeezed'); }
    if (more) more.hidden = true;
    if (!tags.length || box.scrollWidth <= box.clientWidth + 1) return;
    if (!more) { more = document.createElement('span'); more.className = 'lrt-lib-tag is-more'; box.append(more); }
    more.hidden = false;
    let k = 1;
    for (; k < tags.length; k++) {
        tags[tags.length - k].hidden = true;
        more.textContent = `+${k}`;
        if (box.scrollWidth <= box.clientWidth + 1) break;
    }
    // not even one whole tag fits beside the "+N": keep the first one, shortened with "…"
    if (k >= tags.length) {
        for (const t of tags.slice(1)) t.hidden = true;
        tags[0].classList.add('is-squeezed');
        if (tags.length > 1) more.textContent = `+${tags.length - 1}`; else more.hidden = true;
    }
    more.title = tags.filter(t => t.hidden).map(t => t.textContent).join(', ');
}
/** Fit every card's tag row inside `scope` (a Library or Personas page body). */
export function fitAllTags(scope) {
    for (const box of scope?.querySelectorAll('.lrt-lib-card .lrt-lib-tags') || []) fitTags(box);
}
/** Re-fit the tag rows when the page body changes width. `scopeOf()` gives the element to fit within. */
export function tagFitWatcher(scopeOf) {
    let width = 0, raf = 0;
    const ro = new ResizeObserver(entries => {
        const w = Math.round(entries[0]?.contentRect.width || 0);
        if (w === width) return;
        width = w;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => fitAllTags(scopeOf()));
    });
    return {
        observe(el) { width = 0; ro.observe(el); },
        disconnect() { ro.disconnect(); cancelAnimationFrame(raf); },
    };
}
