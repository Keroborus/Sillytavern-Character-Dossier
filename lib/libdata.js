// 3.27: the Library's view of SillyTavern's characters: one plain record per character, built when
// the library opens (and after characters change), then searched, sorted, filtered and paged in memory.

import { ctx } from './host.js';

export const SORTS = [
    ['chatted', 'Recently chatted'],
    ['az', 'Name A–Z'],
    ['za', 'Name Z–A'],
    ['modified', 'Recently changed'],
    ['modified-old', 'Least recently changed'],
    ['created', 'Newest card'],
    ['created-old', 'Oldest card'],
    ['tokens-high', 'Most tokens'],
    ['tokens-low', 'Fewest tokens'],
    ['random', 'Random'],
];

const strip = s => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** Tags as SillyTavern keeps them: id → tag, and each character's tag ids by avatar. */
export function tagData() {
    const c = ctx();
    const list = Array.isArray(c.tags) ? c.tags : [];
    return { list, byId: new Map(list.map(t => [t.id, t])), map: c.tagMap || {} };
}

/** One record per character. `index` is its place in SillyTavern's list (for opening it). */
export function buildRecords() {
    const c = ctx(), { byId, map } = tagData();
    return (c.characters || []).map((ch, index) => {
        if (!ch?.avatar) return null;
        const d = ch.data || {};
        const tags = (map[ch.avatar] || []).map(id => byId.get(id)).filter(Boolean);
        const notes = strip(d.creator_notes || ch.creatorcomment);
        const description = strip(d.description ?? ch.description);
        const firstMes = strip(d.first_mes ?? ch.first_mes);
        const personality = strip(d.personality ?? ch.personality);
        const scenario = strip(d.scenario ?? ch.scenario);
        const created = Date.parse(ch.create_date) || 0;
        // 3.29: card versions (versions.js): the label the card is in, and every label for search
        const yv = d.extensions?.yggdrasil_versions, vlist = Array.isArray(yv?.list) ? yv.list : [];
        const verLabel = vlist.find(x => x?.id === yv?.active)?.label || (vlist.length ? 'edited' : '');
        return {
            index, avatar: ch.avatar, name: String(ch.name || ch.avatar),
            fav: ch.fav === true || ch.fav === 'true' || d.extensions?.fav === true,
            tags, tagIds: new Set(tags.map(t => t.id)),
            notes, description, firstMes, personality, scenario,
            creator: strip(d.creator), version: strip(d.character_version),
            created, modified: Number(ch.date_added) || 0, chatted: Number(ch.date_last_chat) || 0,
            chatSize: Number(ch.chat_size) || 0,
            verLabel, verCount: vlist.length,
            // 3.1.0: for the duplicate check's side-by-side view
            alts: Array.isArray(d.alternate_greetings) ? d.alternate_greetings.filter(x => String(x || '').trim()).length : 0,
            book: String(d.extensions?.world || ''),
            // shallow (lazy-loaded) characters have no text yet; their size still tells roughly how big they are
            shallow: !!ch.shallow,
            dataSize: Number(ch.data_size) || 0,
            hay: [ch.name, notes, d.creator, description, firstMes, personality, scenario, tags.map(t => t.name).join(' '), vlist.map(x => x?.label).join(' ')].join('\n').toLowerCase(),
        };
    }).filter(Boolean);
}

/** Every word must appear somewhere (name, tags, creator, notes, description, first message…). */
export function search(records, q) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? records.filter(r => words.every(w => r.hay.includes(w))) : records;
}

// ---- tokens: SillyTavern's own count of the card's permanent text, cached by avatar and change time
const TOKEN_KEY = 'lrt-lib-tokens';
let tokenCache = null;
function cache() {
    if (!tokenCache) { try { tokenCache = JSON.parse(localStorage.getItem(TOKEN_KEY) || '{}'); } catch { tokenCache = {}; } }
    return tokenCache;
}
const tokenKey = r => `${r.avatar}|${Math.round(r.modified)}`;
export const tokensOf = r => cache()[tokenKey(r)];
/** A rough figure until the real one is counted (about four characters a token). */
export const tokenEstimate = r => Math.round([r.description, r.personality, r.scenario, r.firstMes].join(' ').length / 4) || Math.round(r.dataSize / 4);

export async function countTokens(records, onProgress) {
    const c = ctx(), store = cache();
    const todo = records.filter(r => !Number.isFinite(store[tokenKey(r)]));
    let done = 0;
    for (const r of todo) {
        try {
            const ch = c.characters[r.index];
            if (ch?.shallow && c.unshallowCharacter) await c.unshallowCharacter(r.index);
            const d = c.characters[r.index]?.data || {};
            const text = [d.description, d.personality, d.scenario, d.first_mes, d.mes_example, d.system_prompt, d.post_history_instructions].filter(Boolean).join('\n');
            store[tokenKey(r)] = text ? await c.getTokenCountAsync(text) : 0;
        } catch { store[tokenKey(r)] = tokenEstimate(r); }
        done++;
        if (done % 10 === 0) { onProgress?.(done, todo.length); await new Promise(res => setTimeout(res, 0)); }
    }
    try { localStorage.setItem(TOKEN_KEY, JSON.stringify(store)); } catch { /* full or private */ }
    onProgress?.(todo.length, todo.length);
}

let shuffleSeed = Math.random();
export const reshuffle = () => { shuffleSeed = Math.random(); };
const seeded = s => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) / 4294967296 + shuffleSeed) % 1; };

export function sort(records, by) {
    const out = [...records];
    const name = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    const tok = r => tokensOf(r) ?? tokenEstimate(r);
    const cmp = {
        az: name, za: (a, b) => name(b, a),
        chatted: (a, b) => b.chatted - a.chatted || name(a, b),
        modified: (a, b) => b.modified - a.modified, 'modified-old': (a, b) => a.modified - b.modified,
        created: (a, b) => b.created - a.created, 'created-old': (a, b) => a.created - b.created,
        'tokens-high': (a, b) => tok(b) - tok(a), 'tokens-low': (a, b) => tok(a) - tok(b),
        random: (a, b) => seeded(a.avatar) - seeded(b.avatar),
    }[by] || name;
    return out.sort(cmp);
}

// ---- duplicates (3.1.0): look-alike cards, sorted into kinds so a re-import isn't mixed up with
// "the same character with a new opening". Text is compared as overlapping three-word runs.
export const shingles = text => {
    const w = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const set = new Set();
    for (let i = 0; i + 2 < w.length; i++) set.add(w[i] + ' ' + w[i + 1] + ' ' + w[i + 2]);
    return set;
};
/** {same: shared / all (Jaccard), inside: shared / the smaller one (how much of the shorter text is in the longer)} */
function overlap(a, b) {
    if (!a.size || !b.size) return { same: 0, inside: 0 };
    let n = 0; const [s, l] = a.size < b.size ? [a, b] : [b, a];
    for (const x of s) if (l.has(x)) n++;
    return { same: n / (a.size + b.size - n), inside: n / s.size };
}
const MIN_FIELD = 12;   // three-word runs: a field shorter than this (about 14 words) is too short to judge
export const DUPE_KINDS = {
    copy: { label: 'Exact copies', icon: 'fa-clone', about: 'Description and first message are the same (or all but a few words). Usually a card imported twice: keeping one loses nothing but its chats.' },
    edited: { label: 'Edited copies', icon: 'fa-pen-to-square', about: 'The same card, but one was changed: one part matches and the other was rewritten or added to. Compare them to see which is newer or fuller.' },
    sameDesc: { label: 'Same character, different first message', icon: 'fa-comments', about: 'The description matches (or one contains the other) but the first message is different: often the same character set up for another scenario. These may be on purpose.' },
    sameFirst: { label: 'Same first message, different description', icon: 'fa-quote-left', about: 'The first message matches but the description was written differently: often a rewrite of the same card.' },
};
export const DUPE_ORDER = ['copy', 'edited', 'sameDesc', 'sameFirst'];
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const pct = x => Math.round(x * 100);

/** How two cards compare, or null when they aren't alike. */
function judge(a, b) {
    const dOk = a.d.size >= MIN_FIELD && b.d.size >= MIN_FIELD, fOk = a.f.size >= MIN_FIELD && b.f.size >= MIN_FIELD;
    if (!dOk && !fOk) return null;
    const d = dOk ? overlap(a.d, b.d) : null, f = fOk ? overlap(a.f, b.f) : null;
    // "near": nearly the same, or the shorter one sits almost whole inside the longer (an expanded card)
    const near = o => !!o && (o.same >= 0.85 || o.inside >= 0.92);
    const ident = o => !!o && o.same >= 0.95;
    const some = o => !!o && (o.same >= 0.35 || o.inside >= 0.6);
    const emptyBoth = (x, y) => !String(x).trim() && !String(y).trim();
    const dSame = ident(d) || (!dOk && emptyBoth(a.r.description, b.r.description));
    const fSame = ident(f) || (!fOk && emptyBoth(a.r.firstMes, b.r.firstMes));
    let kind = null;
    if (dSame && fSame) kind = 'copy';
    else if ((near(d) && near(f)) || (ident(d) && some(f)) || (ident(f) && some(d))) kind = 'edited';
    else if (near(d) && dOk && (!fOk || !some(f))) kind = 'sameDesc';
    else if (near(f) && fOk && Math.min(a.f.size, b.f.size) >= 20 && (!dOk || !some(d))) kind = 'sameFirst';
    else if (near(d) && fOk && some(f)) kind = 'edited';
    else if (near(f) && dOk && some(d)) kind = 'edited';
    if (!kind) return null;
    return { kind, d, f, score: Math.max(d ? Math.max(d.same, d.inside) : 0, f ? Math.max(f.same, f.inside) : 0) };
}
const describe = o => !o ? null : o.same >= 0.995 ? 'the same' : o.same >= 0.85 ? `${pct(o.same)}% the same`
    : o.inside >= 0.92 ? `one contains the other (${pct(o.inside)}%)` : o.same >= 0.35 || o.inside >= 0.6 ? `partly the same (${pct(o.same)}%)` : 'different';
/** Words for how a group's cards compare, from its weakest pair. */
export function dupeSummary(g) {
    const parts = [];
    if (g.d) parts.push(`description ${describe(g.d)}`); else parts.push('description too short to compare');
    if (g.f) parts.push(`first message ${describe(g.f)}`); else parts.push('first message too short to compare');
    return parts.join(' · ');
}

/** Groups of look-alike cards, each of one kind: {kind, records, d, f, pairs}. `ignore` holds pairKey()s marked "not duplicates". */
export function findDuplicates(records, ignore = new Set()) {
    const items = records.map(r => ({ r, d: shingles(r.description), f: shingles(r.firstMes) }));
    const groups = Object.fromEntries(DUPE_ORDER.map(k => [k, { pairs: [] }]));
    let hidden = 0;
    const kindOf = new Map();
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            const a = items[i], b = items[j];
            const j0 = judge(a, b); if (!j0) continue;
            if (ignore.has(pairKey(a.r.avatar, b.r.avatar))) { hidden++; continue; }
            groups[j0.kind].pairs.push({ i, j, ...j0 });
            kindOf.set(`${i}|${j}`, DUPE_ORDER.indexOf(j0.kind));
        }
    }
    // Tight groups: strongest pairs first, and two groups join only when every card in one is alike
    // every card in the other (so a chain A~B~C doesn't put A and C together when they aren't alike).
    const out = [];
    for (const kind of DUPE_ORDER) {
        const pairs = groups[kind].pairs.sort((x, y) => y.score - x.score);
        // alike = a pair of this kind or a closer one (two exact copies can sit in a "same character" group)
        const rank = DUPE_ORDER.indexOf(kind);
        const isAlike = (x, y) => (kindOf.get(x < y ? `${x}|${y}` : `${y}|${x}`) ?? 99) <= rank;
        const groupOf = new Map(), list = [];
        for (const p of pairs) {
            const gi = groupOf.get(p.i), gj = groupOf.get(p.j);
            if (gi && gi === gj) { gi.pairs.push(p); continue; }
            const A = gi ? gi.members : [p.i], B = gj ? gj.members : [p.j];
            if (!A.every(x => B.every(y => isAlike(x, y)))) continue;
            const g = gi || gj || { members: [], pairs: [] };
            if (!gi && !gj) list.push(g);
            const other = g === gi ? gj : gi;
            for (const m of [...A, ...B]) if (!g.members.includes(m)) g.members.push(m);
            g.pairs.push(p, ...(other ? other.pairs : []));
            if (other) list.splice(list.indexOf(other), 1);
            for (const m of g.members) groupOf.set(m, g);
        }
        for (const g of list) {
            const weakest = g.pairs.reduce((m, p) => (p.score < m.score ? p : m), g.pairs[0]);
            out.push({
                kind, d: weakest.d, f: weakest.f, score: weakest.score,
                records: g.members.map(i => items[i].r).sort((a, b) => (b.chatted - a.chatted) || (b.created - a.created)),
                pairs: g.pairs.map(p => pairKey(items[p.i].r.avatar, items[p.j].r.avatar)),
            });
        }
        // a pair left out of every group (its cards went into tighter groups) still shows, as its own pair
        const shown = new Set(out.flatMap(g => g.pairs));
        for (const p of pairs) {
            const k = pairKey(items[p.i].r.avatar, items[p.j].r.avatar);
            if (shown.has(k)) continue;
            out.push({ kind, d: p.d, f: p.f, score: p.score, records: [items[p.i].r, items[p.j].r].sort((a, b) => (b.chatted - a.chatted) || (b.created - a.created)), pairs: [k] });
        }
    }
    out.sort((a, b) => DUPE_ORDER.indexOf(a.kind) - DUPE_ORDER.indexOf(b.kind) || b.score - a.score || b.records.length - a.records.length);
    out.hidden = hidden;
    return out;
}

/** For the side-by-side view: the words of `text` as [word, differs] pairs; a word differs when no three-word
    run it is part of appears in `other` (the same runs the check uses). */
export function markDiff(text, other) {
    const words = String(text || '').split(/(\s+)/);
    const runs = shingles(other);
    // the comparable bits of each word, as the check sees them ("don't" is "don" and "t")
    const toks = [];
    words.forEach((w, k) => { if (!/\S/.test(w)) return; for (const p of w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' ').split(/\s+/).filter(Boolean)) toks.push({ p, k }); });
    const found = new Array(toks.length).fill(false);
    for (let i = 0; i + 2 < toks.length; i++) {
        if (runs.has(`${toks[i].p} ${toks[i + 1].p} ${toks[i + 2].p}`)) found[i] = found[i + 1] = found[i + 2] = true;
    }
    const differs = new Array(words.length).fill(false), seen = new Array(words.length).fill(false);
    toks.forEach((t, n) => { if (!seen[t.k]) { seen[t.k] = true; differs[t.k] = true; } if (found[n]) differs[t.k] = false; });
    return words.map((w, k) => [w, differs[k]]);
}

/** 3.2.0 (card search): the library card a new card looks most like, before it is imported.
    `card` is {description, firstMes}. Returns {kind, record, d, f} or null. */
export function closestCard(card, records) {
    const a = { r: { description: card.description || '', firstMes: card.firstMes || '' } };
    a.d = shingles(a.r.description); a.f = shingles(a.r.firstMes);
    let best = null;
    for (const r of records) {
        const j = judge(a, { r, d: shingles(r.description), f: shingles(r.firstMes) });
        if (!j) continue;
        const rank = DUPE_ORDER.indexOf(j.kind);
        if (!best || rank < best.rank || (rank === best.rank && j.score > best.score)) best = { ...j, rank, record: r };
    }
    return best;
}
/** Names compared loosely: case, accents, punctuation and decorations like "「」" or "(v2)" don't count. */
export const looseName = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\((?:v|ver|version)\s*\d[^)]*\)|\bv\d+(\.\d+)*\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
