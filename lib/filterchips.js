// Dossier 2.8.0: the filters in use, as chips with an × (as shops do it). On the Library and the Personas page the
// chips sit above the cards; in SillyTavern's own character list and group member lists, at the top of the tag box.

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** One chip. `attrs` is ready-made HTML; the whole chip is the button, so the × is easy to hit on a phone. */
function chip(attrs, label, icon, not = false) {
    return `<button type="button" class="cw-fchip${not ? ' is-not' : ''}" ${attrs} title="Remove this filter" aria-label="Remove filter: ${not ? 'not ' : ''}${esc(label)}">${icon ? `<i class="${esc(icon)}" aria-hidden="true"></i>` : ''}<span>${not ? 'Not: ' : ''}${esc(label)}</span><i class="fa-solid fa-xmark cw-fx" aria-hidden="true"></i></button>`;
}
function rowHtml(chips) {
    return `<span class="cw-fby">Filtered by</span>${chips.join('')}${chips.length > 1 ? '<button type="button" class="cw-fclear" data-unf="all">Clear all</button>' : ''}`;
}

/** Fill a page's chip row. items: [{ key: 'tag' | 'view', label, icon }]; a chip's data-unf is its key. */
export function drawFilterBar(box, items) {
    if (!box) return;
    box.hidden = !items.length;
    box.innerHTML = items.length ? rowHtml(items.map(x => chip(`data-unf="${esc(x.key)}"`, x.label, x.icon))) : '';
}

/* ------------------------------------------------ SillyTavern's own lists */

/** The filters in use in one .rm_tag_filter. "Show Tag List" also carries .selected, so only data-toggle-state counts;
    an open folder already has its own × in the folder trail. */
function activeTags(filter) {
    const folders = new Set([...filter.parentElement.querySelectorAll('.rm_tag_bogus_drilldown .tag')].map(x => x.id));
    return [...filter.querySelectorAll('.tag[data-toggle-state="SELECTED"], .tag[data-toggle-state="EXCLUDED"]')].filter(t => !folders.has(t.id));
}
/** SillyTavern's tags go off → only these → not these → off, so clearing one is clicking it until it is off. */
function clearTag(tag) {
    for (let i = 0; i < 2 && ['SELECTED', 'EXCLUDED'].includes(tag.dataset.toggleState); i++) tag.click();
}
const ACTION_NAMES = { filterByFavorites: ['Favourites', 'fa-solid fa-star'], filterByGroups: ['Groups', 'fa-solid fa-users'], filterByFolder: ['Folders', 'fa-solid fa-folder'] };

function drawNative(filter, row) {
    const items = activeTags(filter).map(t => {
        const a = Object.keys(ACTION_NAMES).find(c => t.classList.contains(c));
        const [label, icon] = a ? ACTION_NAMES[a] : [t.querySelector('.tag_name')?.textContent || '', ''];
        return chip(`data-unf="${esc(t.id)}"`, label, icon, t.dataset.toggleState === 'EXCLUDED');
    });
    const html = items.length ? rowHtml(items) : '';
    if (row.dataset.sig === html) return;
    row.dataset.sig = html; row.hidden = !html; row.innerHTML = html;
}

/** Watch SillyTavern's tag boxes (character list, group members, add members) and keep a chip row in each. */
export function initNativeFilterChips() {
    for (const filter of document.querySelectorAll('.rm_tag_controls > .rm_tag_filter')) {
        const controls = filter.parentElement;
        if (controls.querySelector(':scope > .cw-fnative')) continue;
        // inside the box, not before it: SillyTavern looks at what comes right before the box to tell the lists apart
        const row = document.createElement('div');
        row.className = 'cw-fbar cw-fnative'; row.hidden = true;
        controls.prepend(row);
        row.addEventListener('click', e => {
            const b = e.target.closest('[data-unf]'); if (!b) return;
            e.preventDefault(); e.stopPropagation();
            const id = b.dataset.unf;
            for (const t of activeTags(filter)) if (id === 'all' || t.id === id) clearTag(t);
        });
        let raf = 0;
        const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => drawNative(filter, row)); };
        new MutationObserver(redraw).observe(controls.querySelector('.rm_tag_filter'), { childList: true, subtree: true, attributes: true, attributeFilter: ['data-toggle-state'] });
        redraw();
    }
}
