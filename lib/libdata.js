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

// ---- duplicates: cards whose text is the same or nearly the same (re-imports, copies)
const shingles = text => {
    const w = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const set = new Set();
    for (let i = 0; i + 2 < w.length; i++) set.add(w[i] + ' ' + w[i + 1] + ' ' + w[i + 2]);
    return set;
};
const jaccard = (a, b) => {
    if (!a.size || !b.size) return 0;
    let n = 0; const [s, l] = a.size < b.size ? [a, b] : [b, a];
    for (const x of s) if (l.has(x)) n++;
    return n / (a.size + b.size - n);
};
/** Groups of two or more cards whose description and first message are at least `min` alike. */
export function findDuplicates(records, min = 0.85) {
    const items = records.map(r => ({ r, d: shingles(r.description), f: shingles(r.firstMes) }))
        .filter(x => x.d.size + x.f.size >= 8);
    const parent = items.map((_, i) => i), score = new Map();
    const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            const a = items[i], b = items[j];
            // cheap size check first: very different lengths can't be near-identical
            const la = a.d.size + a.f.size, lb = b.d.size + b.f.size;
            if (Math.min(la, lb) / Math.max(la, lb) < min) continue;
            const sd = a.d.size || b.d.size ? jaccard(a.d, b.d) : 1;
            const sf = a.f.size || b.f.size ? jaccard(a.f, b.f) : 1;
            const s = Math.min(sd, sf);
            if (s >= min) {
                const ra = find(i), rb = find(j);
                if (ra !== rb) parent[rb] = ra;
                const k = find(i); score.set(k, Math.min(score.get(k) ?? 1, s));
            }
        }
    }
    const groups = new Map();
    items.forEach((x, i) => { const k = find(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x.r); });
    return [...groups.entries()].filter(([, g]) => g.length > 1)
        .map(([k, g]) => ({ records: g.sort((a, b) => a.created - b.created), alike: Math.round((score.get(k) ?? 1) * 100) }))
        .sort((a, b) => b.alike - a.alike || b.records.length - a.records.length);
}
