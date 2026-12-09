// Dossier 2.9.0: the avatar center. Mark a point on a picture (usually the face) and, if wanted, a zoom; avatars are
// then framed around it: in the chat, SillyTavern's lists, the quick picker and the Library. The picture itself is
// never changed, only how it is framed, so it can be moved or reset at any time.
//
// cwSettings().focus['p:<avatar>' | 'c:<avatar>'] = { cur: mark, pics: { <gallery file>: mark }, cropped }
// mark = { x, y (0–1 on the picture), z (1–3), w, h (the picture), tw, th (SillyTavern's thumbnail of it) }
//
// It is done with one stylesheet matched on the address of the picture. SillyTavern's thumbnails are the middle of
// the picture cut to one shape (2:3), so a mark is worked out again for them.

import { ctx, cwSettings } from './host.js';

const KINDS = { p: { type: 'persona', dir: 'User Avatars/', match: 'Avatars/' }, c: { type: 'avatar', dir: 'characters/', match: 'characters/' } };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const pct = v => `${+(v * 100).toFixed(2)}%`;
const keyOf = (kind, av) => `${kind}:${av}`;
const get = (kind, av) => cwSettings().focus?.[keyOf(kind, av)];
function ensure(kind, av) { const s = cwSettings(); s.focus ??= {}; return (s.focus[keyOf(kind, av)] ??= { pics: {} }); }
function changed() { paint(); ctx().saveSettingsDebounced(); }

export const ZOOMS = () => !!window.CSS?.supports?.('object-view-box', 'inset(1%)');

/** Where the mark is on the thumbnail (below 0 or above 1 = cut off there). */
function onThumb(m) {
    const r = m.w / m.h, t = m.tw / m.th;
    if (!(r > 0) || !(t > 0)) return { x: m.x, y: m.y };
    const vx = Math.min(1, t / r), vy = Math.min(1, r / t);
    return { x: (m.x - (1 - vx) / 2) / vx, y: (m.y - (1 - vy) / 2) / vy };
}
/** How to frame a w × h picture around x, y: { pos, box }. Worked out for a square avatar, the usual one. */
function frame(x, y, z, w, h) {
    x = clamp(x); y = clamp(y);
    const v = 1 / z, left = clamp(x - v / 2, 0, 1 - v), top = clamp(y - v / 2, 0, 1 - v);
    const place = (at, seen) => (seen > .995 ? at : clamp((at - seen / 2) / (1 - seen)));
    const pos = (px, py) => `${pct(place(px, Math.min(1, h / w)))} ${pct(place(py, Math.min(1, w / h)))}`;
    return {
        plain: pos(x, y),                                         // no zoom
        pos: pos((x - left) / v, (y - top) / v),                  // inside the zoomed part
        box: z > 1.005 ? `inset(${pct(top)} ${pct(1 - v - left)} ${pct(1 - v - top)} ${pct(left)})` : 'none',
    };
}
const AVATARS = ':is(.avatar img, .cwp-quick-btn img, .cwp-q-row > img)';
// Yggdrasil's own avatar rules are strong (three ids and !important); a mark on one picture has to win over them
const ROOT = 'html:not(#f1):not(#f2):not(#f3):not(#f4):not(#f5)';

export function paint() {
    let css = '';
    for (const [k, r] of Object.entries(cwSettings().focus || {})) {
        const m = r?.cur, K = KINDS[k[0]];
        if (!m || !K) continue;
        const file = encodeURIComponent(k.slice(2)).replace(/["\\]/g, '\\$&'), t = onThumb(m);
        for (const [src, f] of [
            [`:is([src*="type=${K.type}&file=${file}"])`, frame(t.x, t.y, m.z, m.tw || m.w, m.th || m.h)],
            [`:is([src*="${K.match}${file}"])`, frame(m.x, m.y, m.z, m.w, m.h)],
        ]) {
            css += `${ROOT} img${src}:not(.zoomed_avatar img) { object-position: ${f.plain} !important; }\n`;
            css += `${ROOT} img${src}${AVATARS}:not(.zoomed_avatar img) { object-fit: cover !important; object-view-box: ${f.box} !important; }\n`;
            if (f.box !== 'none') css += `@supports (object-view-box: inset(1%)) { ${ROOT} img${src}${AVATARS}:not(.zoomed_avatar img) { object-position: ${f.pos} !important; } }\n`;
        }
    }
    let el = document.getElementById('cw-focus-css');
    if (!el) { el = document.createElement('style'); el.id = 'cw-focus-css'; document.head.append(el); }
    el.textContent = css;
}

/* ---------- the picture changes ---------- */

/** Another picture is in use: it gets the mark it had, or none (a fresh crop always starts without one). */
export function pictureChanged(kind, av, file, cropped = false) {
    const r = get(kind, av); if (!r) return;
    const m = cropped ? null : r.pics?.[file];
    if (m) r.cur = { ...m }; else delete r.cur;
    if (cropped) r.cropped = true; else delete r.cropped;
    changed();
}
/** The picture in use was copied into the gallery as "Original": its mark goes with it. */
export function keptOriginal(kind, av, file) { const r = get(kind, av); if (r?.cur && file) { (r.pics ??= {})[file] = { ...r.cur }; } }
export function moveFocus(kind, from, to) {
    const s = cwSettings().focus, a = keyOf(kind, from), b = keyOf(kind, to);
    if (s?.[a] && !s[b]) { s[b] = s[a]; delete s[a]; changed(); }
}

/* ---------- the window ---------- */

const load = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('The picture could not be loaded')); i.src = src; });

/** Mark the center of the picture in use. file = its name in the gallery, if it is from there. */
export async function editFocus(kind, av, { name = '', file = null } = {}) {
    const c = ctx(), K = KINDS[kind], now = Date.now();
    const full = `${K.dir}${encodeURIComponent(av)}?t=${now}`, thumb = `${c.getThumbnailUrl(K.type, av)}&t=${now}`;
    const [a, b] = await Promise.all([load(full), load(thumb)]);
    const old = get(kind, av)?.cur;
    const m = { x: old?.x ?? .5, y: old?.y ?? .5, z: old?.z ?? 1, w: a.naturalWidth, h: a.naturalHeight, tw: b.naturalWidth, th: b.naturalHeight };
    const wrap = document.createElement('div');
    wrap.className = 'cw-focus';
    wrap.innerHTML = `
      <h3>Avatar center</h3>
      <p class="cw-focus-hint">Tap or drag on the picture to mark what avatars should be centered on.</p>
      <div class="cw-focus-main">
        <div class="cw-focus-stage"><img class="cw-focus-img" alt="" draggable="false"><span class="cw-focus-dot" tabindex="0" role="application" aria-label="Center marker. Move it with the arrow keys."></span></div>
        <div class="cw-focus-side">
          <div class="cw-focus-prev"><img class="is-round" alt="Round preview"><img class="is-square" alt="Square preview"><img class="is-tall" alt="Tall preview"></div>
          ${ZOOMS() ? '<label class="cw-focus-zoom"><span>Zoom <b></b></span><input type="range" min="1" max="3" step="0.05"></label>' : '<p class="cw-focus-hint">This browser can\'t zoom avatars; the center still works.</p>'}
          <p class="cw-focus-note" aria-live="polite"></p>
        </div>
      </div>`;
    const img = wrap.querySelector('.cw-focus-img'), dot = wrap.querySelector('.cw-focus-dot'), stage = wrap.querySelector('.cw-focus-stage');
    const range = wrap.querySelector('input[type="range"]'), note = wrap.querySelector('.cw-focus-note');
    img.src = full;
    img.style.setProperty('object-position', '50% 50%', 'important');
    if (range) range.value = String(m.z);
    const prevs = [...wrap.querySelectorAll('.cw-focus-prev img')];
    for (const p of prevs) p.src = thumb;
    const draw = () => {
        dot.style.left = pct(m.x); dot.style.top = pct(m.y);
        const t = onThumb(m), f = frame(t.x, t.y, m.z, m.tw, m.th), zoomed = ZOOMS() && m.z > 1.005;
        for (const p of prevs) {
            p.style.setProperty('object-position', zoomed ? f.pos : f.plain, 'important');
            p.style.setProperty('object-view-box', f.box, 'important');
        }
        if (range) wrap.querySelector('.cw-focus-zoom b').textContent = `${Math.round(m.z * 100)}%`;
        const cut = t.x < 0 || t.x > 1 || t.y < 0 || t.y > 1;
        const stuck = !cut && ZOOMS() && m.z < 1.1 && Math.abs((m.w < m.h ? t.x : t.y) - .5) > .12;
        note.classList.toggle('is-off', !cut && !stuck);   // keeps its room, so the picture stays still while you drag
        note.textContent = cut ? 'That spot is outside the part SillyTavern keeps for small avatars. Use "Crop and use…" to bring it in.'
            : stuck ? 'Zoom in a little to center on this spot: without zoom the picture can only slide one way.' : '';
    };
    const toPoint = e => { const r = img.getBoundingClientRect(); m.x = clamp((e.clientX - r.left) / r.width); m.y = clamp((e.clientY - r.top) / r.height); draw(); };
    stage.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); try { stage.setPointerCapture(e.pointerId); } catch { /* fine without */ } stage.dataset.drag = '1'; dot.focus({ preventScroll: true }); toPoint(e); });
    stage.addEventListener('pointermove', e => { if (stage.dataset.drag) toPoint(e); });
    for (const ev of ['pointerup', 'pointercancel']) stage.addEventListener(ev, () => { delete stage.dataset.drag; });
    dot.addEventListener('keydown', e => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
        e.preventDefault(); e.stopPropagation();
        const s = e.shiftKey ? .05 : .01; m.x = clamp(m.x + d[0] * s); m.y = clamp(m.y + d[1] * s); draw();
    });
    range?.addEventListener('input', () => { m.z = Number(range.value); draw(); });
    draw();
    const RESET = c.POPUP_RESULT.CUSTOM1 ?? 1001;
    const popup = new c.Popup(wrap, c.POPUP_TYPE.CONFIRM, '', { okButton: 'Save', cancelButton: 'Cancel', wide: true, allowVerticalScrolling: true, customButtons: old ? [{ text: 'Reset', result: RESET, appendAtEnd: true }] : [] });
    const res = await popup.show();
    if (res === RESET) {
        const r = ensure(kind, av); delete r.cur; if (file && r.pics) delete r.pics[file];
    } else if (res === c.POPUP_RESULT.AFFIRMATIVE) {
        const r = ensure(kind, av); r.cur = m;
        if (file && !r.cropped) (r.pics ??= {})[file] = { ...m };
    } else return false;
    changed();
    return true;
}
