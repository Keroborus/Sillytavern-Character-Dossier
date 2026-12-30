// 3.2.0: Find characters: search card sites, preview, and import with tags and a duplicate check.
// Sites that browsers can't reach go through the Dossier Cards server plugin (plugins/dossier-cards),
// which only fetches from a fixed list of card sites. Links from any site SillyTavern knows (JanitorAI,
// JannyAI, AICharacterCards, Perchance…) are downloaded by SillyTavern's own importer, then checked and
// imported the same way.

import { ctx, assetUrl } from './host.js';
import { buildRecords, closestCard, looseName } from './libdata.js';
import { addTag } from './libactions.js';

const ID = 'cw-find';
const PLUGIN = '/api/plugins/dossier-cards';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const strip = s => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const num = n => (Number(n) >= 1000 ? `${(Number(n) / 1000).toFixed(Number(n) >= 10000 ? 0 : 1)}k` : String(Number(n) || 0));
const toast = (m, t = 'info') => toastr[t](m, 'Find characters');

/* ------------------------------------------------------------------ network */

let pluginOk = null;
async function checkPlugin() {
    try { const r = await fetch(`${PLUGIN}/health`, { headers: ctx().getRequestHeaders() }); pluginOk = r.ok && (await r.json())?.ok === true; }
    catch { pluginOk = false; }
    return pluginOk;
}
/** Fetch from a card site through the plugin. as: 'json' | 'blob' | 'text'. */
async function via(url, { method = 'GET', body, as = 'json', accept } = {}) {
    if (!pluginOk) throw new Error('The Dossier Cards plugin isn\'t running (restart SillyTavern after installing it).');
    const r = await fetch(`${PLUGIN}/fetch`, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ url, method, body, accept }) });
    if (!r.ok) {
        let msg = ''; try { const t = await r.text(); try { msg = JSON.parse(t).error || ''; } catch { msg = /^\s*</.test(t) ? `answered ${r.status} with a web page instead of data` : t.slice(0, 140); } } catch { /* none */ }
        throw Object.assign(new Error(`${new URL(url).hostname}: ${msg || `answered ${r.status}`}`), { status: r.status });
    }
    return as === 'blob' ? r.blob() : as === 'text' ? r.text() : r.json();
}
/** SillyTavern's own downloader (Chub, Pygmalion, JanitorAI/JannyAI, RisuRealm, AICC, Perchance, allowed hosts). */
async function stDownload(urlOrId) {
    const isUrl = /^https?:\/\//i.test(urlOrId);
    const r = await fetch(isUrl ? '/api/content/importURL' : '/api/content/importUUID', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ url: urlOrId }) });
    if (!r.ok) throw new Error(r.status === 404 ? 'SillyTavern couldn\'t find a card there (or doesn\'t know that site).' : `SillyTavern's download failed (${r.status}).`);
    const kind = r.headers.get('X-Custom-Content-Type') || 'character';
    if (kind !== 'character') throw new Error('That link is a lorebook, not a character.');
    const type = r.headers.get('Content-Type') || '';
    const blob = await r.blob();
    return type.includes('json') ? { json: JSON.parse(await blob.text()) } : { png: blob };
}

/* ------------------------------------------------------------------ PNG cards */

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = bytes => { let c = 0xFFFFFFFF; for (const b of bytes) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const b64ToUtf8 = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s+/g, '')), c => c.charCodeAt(0)));
const utf8ToB64 = s => { const b = new TextEncoder().encode(s); let out = ''; for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(out); };

const inflate = async (bytes, format) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format))).arrayBuffer());
function textChunk(keyword, text) {
    const body = new TextEncoder().encode(`${keyword}\0${text}`);
    const chunk = new Uint8Array(12 + body.length), dv = new DataView(chunk.buffer);
    dv.setUint32(0, body.length); chunk.set([0x74, 0x45, 0x58, 0x74], 4); chunk.set(body, 8);
    dv.setUint32(8 + body.length, crc32(chunk.subarray(4, 8 + body.length)));
    return chunk;
}
/** The card inside a PNG (ccv3 first, then chara) as {card: {data:{…}}, png}. SillyTavern only reads plain tEXt
    chunks, so a card kept compressed (zTXt, as CharacterTavern does) or in iTXt is rewritten as tEXt in `png`. */
async function readPngCard(blob) {
    const u8 = new Uint8Array(await blob.arrayBuffer());
    if (u8[0] !== 0x89 || u8[1] !== 0x50) return null;
    const dv = new DataView(u8.buffer);
    const found = {}, parts = [];
    let rewrote = false;
    for (let p = 8; p + 8 <= u8.length;) {
        const len = dv.getUint32(p), type = String.fromCharCode(...u8.subarray(p + 4, p + 8));
        const whole = u8.subarray(p, p + 12 + len);
        let keep = true;
        if (/^(tEXt|zTXt|iTXt)$/.test(type)) {
            const chunk = u8.subarray(p + 8, p + 8 + len), z = chunk.indexOf(0);
            const key = new TextDecoder('latin1').decode(chunk.subarray(0, z)).toLowerCase();
            if (key === 'chara' || key === 'ccv3') {
                let text = null;
                try {
                    if (type === 'tEXt') text = new TextDecoder('latin1').decode(chunk.subarray(z + 1));
                    else if (type === 'zTXt') text = new TextDecoder('latin1').decode(await inflate(chunk.subarray(z + 2), 'deflate'));
                    else {   // iTXt: flag, method, language\0, translated keyword\0, text
                        const flag = chunk[z + 1];
                        let q = z + 3; q = chunk.indexOf(0, q) + 1; q = chunk.indexOf(0, q) + 1;
                        const raw = chunk.subarray(q);
                        text = new TextDecoder().decode(flag ? await inflate(raw, 'deflate') : raw);
                    }
                } catch { text = null; }
                if (text) {
                    found[key] = text;
                    if (type !== 'tEXt') { parts.push(textChunk(key, text.trim())); keep = false; rewrote = true; }
                }
            }
        }
        if (keep) parts.push(whole);
        if (type === 'IEND') break;
        p += 12 + len;
    }
    let card = null;
    for (const k of ['ccv3', 'chara']) {
        if (!found[k]) continue;
        try { const j = JSON.parse(b64ToUtf8(found[k])); card = j?.data ? j : { data: j }; break; } catch { /* next */ }
    }
    if (!card) return null;
    return { card, png: rewrote ? new Blob([u8.subarray(0, 8), ...parts], { type: 'image/png' }) : blob };
}
/** A PNG of `image` (any picture) carrying `card` (a V2 card) in a 'chara' chunk. */
async function writePngCard(image, card) {
    let bmp;
    try { bmp = await createImageBitmap(image); } catch { bmp = null; }
    const cv = document.createElement('canvas');
    cv.width = bmp?.width || 400; cv.height = bmp?.height || 600;
    const g = cv.getContext('2d');
    if (bmp) g.drawImage(bmp, 0, 0);
    else { g.fillStyle = '#2b2b38'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#ddd'; g.font = 'bold 160px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText((card.data?.name || '?').trim().charAt(0).toUpperCase(), 200, 300); }
    const png = new Uint8Array(await (await new Promise(res => cv.toBlob(res, 'image/png'))).arrayBuffer());
    const text = new TextEncoder().encode('chara\0' + utf8ToB64(JSON.stringify(card)));
    const chunk = new Uint8Array(12 + text.length), cdv = new DataView(chunk.buffer);
    cdv.setUint32(0, text.length); chunk.set([0x74, 0x45, 0x58, 0x74], 4); chunk.set(text, 8);
    cdv.setUint32(8 + text.length, crc32(chunk.subarray(4, 8 + text.length)));
    const iend = png.length - 12;   // the IEND chunk is always last and 12 bytes long
    const out = new Uint8Array(png.length + chunk.length);
    out.set(png.subarray(0, iend), 0); out.set(chunk, iend); out.set(png.subarray(iend), iend + chunk.length);
    return new Blob([out], { type: 'image/png' });
}
/** One file out of a zip (CHARX cards are zips holding card.json), or null. Uses the browser's own inflate. */
async function readZipFile(blob, want) {
    const u8 = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(u8.buffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    let p = dv.getUint32(eocd + 16, true);
    const n = dv.getUint16(eocd + 10, true);
    for (let k = 0; k < n && dv.getUint32(p, true) === 0x02014b50; k++) {
        const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nameLen = dv.getUint16(p + 28, true);
        const extra = dv.getUint16(p + 30, true), comment = dv.getUint16(p + 32, true), local = dv.getUint32(p + 42, true);
        const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
        if (name === want) {
            const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
            const raw = u8.subarray(start, start + size);
            if (method === 0) return new TextDecoder().decode(raw);
            if (method !== 8) return null;
            const out = new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')));
            return out.text();
        }
        p += 46 + nameLen + extra + comment;
    }
    return null;
}
const v2 = data => ({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: '', description: '', personality: '', scenario: '', first_mes: '', mes_example: '', creator_notes: '', system_prompt: '', post_history_instructions: '', alternate_greetings: [], tags: [], creator: '', character_version: '', extensions: {}, ...data } });
async function imageOr(url) { if (!url) return null; try { return await via(url, { as: 'blob', accept: 'image/*' }); } catch { return null; } }

/* ------------------------------------------------------------------ the sites */
// Each site: search(q, {page, sort, nsfw}) -> {items, more}; get(item) -> {png} | {json}.
// An item: {site, id, name, creator, tagline, img, tags[], tokens, link, likes}

const SORT = { popular: 'Popular', new: 'Newest', updated: 'Recently updated' };
const SITES = [
    {
        id: 'chub', label: 'Chub', sorts: ['popular', 'new', 'updated'], direct: true,
        async search(q, { page, sort, nsfw }) {
            const p = new URLSearchParams({ search: q, first: '24', page: String(page), sort: { popular: 'download_count', new: 'created_at', updated: 'last_activity_at' }[sort] || 'download_count', asc: 'false', nsfw: String(nsfw), nsfl: String(nsfw), include_forks: 'true' });
            const url = `https://gateway.chub.ai/search?${p}`;
            let j; try { j = await (await fetch(url)).json(); } catch { j = await via(url); }
            const nodes = j?.data?.nodes || j?.nodes || [];
            return {
                more: nodes.length >= 24,
                items: nodes.map(n => ({
                    id: n.fullPath, name: n.name || n.fullPath?.split('/').pop(), creator: n.fullPath?.split('/')[0] || '', tagline: strip(n.tagline || n.description),
                    img: n.avatar_url || `https://avatars.charhub.io/avatars/${n.fullPath}/avatar.webp`, tags: (n.topics || []).slice(0, 12), tokens: n.nTokens || n.n_tokens || 0,
                    likes: n.starCount || 0, link: `https://chub.ai/characters/${n.fullPath}`, nsfw: !!n.nsfw_image,
                })),
            };
        },
        get: item => stDownload(item.link),
        parse: url => { const m = url.match(/(?:chub\.ai|characterhub\.org)\/characters\/([^/?#]+\/[^/?#]+)/i); return m ? { id: m[1], link: `https://chub.ai/characters/${m[1]}` } : null; },
    },
    {
        id: 'chartavern', label: 'CharacterTavern', sorts: ['popular', 'new'],
        async search(q, { page, sort, nsfw }) {
            // CT's old /api/search is gone; its search page's own data (SvelteKit) carries the results
            const p = new URLSearchParams({ query: q, sort: { popular: 'most_popular', new: 'newest' }[sort] || 'most_popular', page: String(page) });
            if (!nsfw) p.set('exclude_tags', 'nsfw');
            const text = await via(`https://character-tavern.com/search/cards/__data.json?${p}`, { as: 'text' });
            const j = JSON.parse(text.split('\n')[0]);
            const node = (j?.nodes || []).find(n => n?.type === 'data' && Array.isArray(n.data) && n.data[0]?.searchResults !== undefined);
            const sr = node ? unpack(node.data).searchResults || {} : {};
            const hits = sr.hits || [];
            return {
                more: (sr.page || page) < (sr.totalPages || 0),
                items: hits.map(h => ({
                    id: h.path, name: strip(h.name), creator: h.author || h.path?.split('/')[0] || '', tagline: strip(h.tagline),
                    img: `https://ct-cards.storage.character-tavern.com/${h.path}.png`, tags: [], tokens: h.permanentTokens || 0, likes: 0,
                    link: `https://character-tavern.com/character/${h.path}`,
                })),
            };
        },
        get: async item => ({ png: await via(`https://ct-cards.storage.character-tavern.com/${item.id}.png`, { as: 'blob', accept: 'image/png' }) }),
        parse: url => { const m = url.match(/character-tavern\.com\/character\/([^/?#]+\/[^/?#]+)/i); return m ? { id: m[1] } : null; },
    },
    {
        id: 'pygmalion', label: 'Pygmalion', sorts: ['popular', 'new'],
        async search(q, { page, sort }) {
            const message = { query: q, orderBy: sort === 'new' ? 'approved_at' : 'downloads', orderDescending: true, pageSize: 24, page: page - 1 };
            const p = new URLSearchParams({ connect: 'v1', encoding: 'json', message: JSON.stringify(message) });
            const j = await via(`https://server.pygmalion.chat/galatea.v1.PublicCharacterService/CharacterSearch?${p}`);
            const list = j?.characters || [];
            return {
                more: list.length >= 24,
                items: list.map(c => ({
                    id: c.id, name: c.displayName || c.name || '', creator: c.owner?.displayName || c.owner?.username || '', tagline: strip(c.description || c.personality),
                    img: c.avatarUrl ? (c.avatarUrl.startsWith('http') ? c.avatarUrl : `https://assets.pygmalion.chat/${c.avatarUrl}`) : '', tags: (c.tags || []).slice(0, 12),
                    tokens: Number(c.chatTokenCount || c.tokenCount || 0), likes: Number(c.downloads || c.stars || 0), link: `https://pygmalion.chat/character/${c.id}`,
                })),
            };
        },
        get: item => stDownload(item.link),
        parse: url => { const m = url.match(/pygmalion\.chat\/character\/([a-f0-9-]{36})/i); return m ? { id: m[1], link: `https://pygmalion.chat/character/${m[1]}` } : null; },
    },
    {
        id: 'wyvern', label: 'Wyvern', sorts: ['popular', 'new'],
        async search(q, { page, sort, nsfw }) {
            const p = new URLSearchParams({ limit: '24', page: String(page) });
            if (sort === 'new') { p.set('sort', 'created_at'); p.set('order', 'DESC'); }
            if (q) p.set('q', q);
            if (!nsfw) p.set('rating', 'none');
            const j = await via(`https://api.wyvern.chat/exploreSearch/characters?${p}`);
            const list = j?.results || j?.characters || j?.data || [];
            return {
                more: j?.hasMore ?? list.length >= 24,
                items: list.map(c => ({
                    id: c.id || c._id, name: c.name || c.chat_name || '', creator: c.creator?.displayName || c.creator?.username || '', tagline: strip(c.tagline || c.creator_notes),
                    img: c.avatar || '', tags: (c.tags || []).slice(0, 12), tokens: c.token_count || 0, likes: c.entity_statistics?.total_likes || 0,
                    link: `https://app.wyvern.chat/characters/${c.id || c._id}`,
                })),
            };
        },
        async get(item) {
            const c = await via(`https://api.wyvern.chat/characters/${item.id}`);
            let description = c.description || '';
            if (c.shared_info) description = description ? `${description}\n\n${c.shared_info}` : c.shared_info;
            const text = x => (typeof x === 'string' ? x : x?.text || x?.content || x?.message || '');
            const alts = [...(c.alternate_greetings || []), ...(c.greetings || [])].map(text).filter(Boolean);
            const first = c.first_mes || alts.shift() || '';
            const card = v2({
                name: c.chat_name || c.name || item.name, description, personality: c.personality || '', scenario: c.scenario || '', first_mes: first,
                mes_example: c.mes_example || '', creator_notes: c.creator_notes || '', system_prompt: c.pre_history_instructions || '', post_history_instructions: c.post_history_instructions || '',
                alternate_greetings: alts, tags: Array.isArray(c.tags) ? c.tags : [], creator: c.creator?.displayName || c.creator?.username || '',
                extensions: { wyvern: { id: c.id || item.id }, ...(c.character_note && { depth_prompt: { prompt: c.character_note, depth: 4, role: 'system' } }) },
            });
            return { png: await writePngCard(await imageOr(c.avatar || item.img), card) };
        },
        parse: url => { const m = url.match(/wyvern\.chat\/characters\/([A-Za-z0-9_-]+)/i); return m ? { id: m[1] } : null; },
    },
    {
        id: 'datacat', label: 'DataCat', sorts: ['popular'],
        async search(q, { page }) {
            const p = new URLSearchParams({ limit: '24', offset: String((page - 1) * 24), summary: '1', minTotalTokens: '889' });
            if (q) p.set('search', q);
            const j = await via(`https://datacat.run/api/characters/recent-public?${p}`);
            const list = j?.characters || [];
            return {
                more: j?.hasMore ?? list.length >= 24,
                items: list.map(c => ({
                    id: c.characterId || c.id, name: c.chatName || c.name || '', creator: c.creatorName || '', tagline: strip(c.description).slice(0, 300),
                    img: c.avatarDisplayUrl || c.avatar || '', tags: (c.tags || []).map(t => (typeof t === 'string' ? t : t?.name)).filter(Boolean).slice(0, 12),
                    tokens: c.totalTokens || 0, likes: c.stats?.chatCount || c.stats?.chats || 0, link: `https://datacat.run/characters/${c.characterId || c.id}`,
                })),
            };
        },
        async get(item) {
            // the /download route now wants a human check; the character's own page data carries the whole card
            const j = await via(`https://datacat.run/api/characters/${item.id}`);
            const ch = j?.character || j || {};
            const raw = ch.chara_card_v2_json?.data || ch.chara_card_v2_json || {};
            const card = v2({ ...raw, name: raw.name || ch.name || item.name, tags: (raw.tags || ch.tags || []).map(t => (typeof t === 'string' ? t : t?.name)).filter(Boolean), extensions: { ...(raw.extensions || {}), datacat: { id: item.id } } });
            if (!card.data.description && typeof ch.description === 'string') card.data.description = ch.description;
            if (!card.data.first_mes && typeof ch.first_message === 'string') card.data.first_mes = ch.first_message;
            const pic = [raw.avatar, ch.avatarDisplayUrl, ch.avatar, item.img].find(u => /^https?:/i.test(u || ''));
            delete card.data.avatar;
            return { png: await writePngCard(await imageOr(pic), card) };
        },
        parse: url => { const m = url.match(/datacat\.run\/characters\/([a-f0-9-]{36})/i); return m ? { id: m[1] } : null; },
    },
    {
        id: 'botbooru', label: 'Botbooru', sorts: ['popular', 'new'],
        async search(q, { page, sort, nsfw }) {
            const p = new URLSearchParams({ sort: sort === 'new' ? 'latest' : 'downloads', limit: '24', offset: String((page - 1) * 24) });
            if (q) p.set('q', q);
            if (!nsfw) p.set('sfw_only', 'true');
            const j = await via(`https://botbooru.com/posts/?${p}`);
            const list = j?.posts || [];
            return {
                more: list.length >= 24,
                items: list.map(c => ({
                    id: c.id, name: c.character_name || c.meta_name || '', creator: c.uploader_name || c.creator || c.username || '', tagline: strip(c.creator_notes_excerpt || c.description_excerpt),
                    img: c.filename ? `https://botbooru.com/images/preview/480/${c.filename}?v=${c.card_image_revision || 1}` : '', tags: (c.tags || []).map(t => (typeof t === 'string' ? t : t?.name)).filter(Boolean).slice(0, 12),
                    tokens: c.token_count || 0, likes: c.favorite_count || 0, link: `https://botbooru.com/post/${c.id}`,
                })),
            };
        },
        get: async item => ({ png: await via(`https://botbooru.com/download/png/${item.id}`, { as: 'blob', accept: 'image/png' }) }),
        parse: url => { const m = url.match(/botbooru\.com\/post\/(\d+)/i); return m ? { id: m[1] } : null; },
    },
    {
        id: 'risu', label: 'RisuRealm', sorts: ['popular', 'new'],
        async search(q, { page, sort, nsfw }) {
            // RisuRealm's own page data (SvelteKit), packed as a flat list where values point at other entries
            const p = new URLSearchParams({ q, page: String(page), sort: sort === 'new' ? '' : 'download', nsfw: String(nsfw) });
            const j = await via(`https://realm.risuai.net/__data.json?${p}`);
            const node = (j?.nodes || []).find(n => n?.type === 'data' && Array.isArray(n.data) && n.data[0]?.cards !== undefined);
            const list = node ? unpack(node.data).cards || [] : [];
            return {
                more: list.length >= 20,
                items: list.map(c => ({
                    id: c.id, name: c.name || '', creator: c.authorname || '', tagline: strip(c.desc),
                    img: c.img ? `https://sv.risuai.xyz/resource/${c.img}` : '', tags: (c.tags || []).slice(0, 12),
                    tokens: 0, likes: parseFloat(c.download) * (/k$/i.test(c.download) ? 1000 : 1) || 0, link: `https://realm.risuai.net/character/${c.id}`,
                })),
            };
        },
        async get(item) {
            // PNG when the creator allows it, otherwise CHARX (a zip with the card and its images)
            try { return { png: await via(`https://realm.risuai.net/api/v1/download/png-v3/${item.id}?non_commercial=true`, { as: 'blob', accept: 'image/png' }) }; }
            catch (e) { if (e.status !== 403) throw e; }
            return { charx: await via(`https://realm.risuai.net/api/v1/download/charx-v3/${item.id}?non_commercial=true`, { as: 'blob', accept: '*/*' }) };
        },
        parse: url => { const m = url.match(/realm\.risuai\.net\/character\/([a-f0-9-]+)/i); return m ? { id: m[1], link: `https://realm.risuai.net/character/${m[1]}` } : null; },
    },
];
const siteById = id => SITES.find(s => s.id === id);
/** SvelteKit's packed data: entry 0 is the root; numbers inside objects and arrays point at other entries. */
function unpack(flat) {
    const seen = new Map();
    const at = i => {
        if (i === -1) return undefined; if (i === -2) return null; if (i < 0) return undefined;
        if (seen.has(i)) return seen.get(i);
        const v = flat[i];
        if (Array.isArray(v)) { const out = []; seen.set(i, out); for (const x of v) out.push(typeof x === 'number' ? at(x) : x); return out; }
        if (v && typeof v === 'object') { const out = {}; seen.set(i, out); for (const [k, x] of Object.entries(v)) out[k] = typeof x === 'number' ? at(x) : x; return out; }
        return v;
    };
    return at(0) || {};
}
const PASTE_ONLY = 'JanitorAI and JannyAI';
const LIKE = { copy: 'an exact copy', edited: 'an edited copy', sameDesc: 'the same character with a different first message', sameFirst: 'the same first message with a different description' };

/* ------------------------------------------------------------------ state */

const st = { open: false, site: 'all', q: '', sort: 'popular', nsfw: true, hideOwned: false, page: 1, items: [], more: false, busy: false, errors: [], tab: 'search', run: 0, queue: Promise.resolve() };
const opts = () => {
    const s = ctx().extensionSettings.CharacterWorkspace ??= {};
    s.find ??= { tags: [], siteTags: false, onDupe: 'ask', nsfw: true, site: 'all' };
    return s.find;
};
const save = () => ctx().saveSettingsDebounced();
let records = [];
const owned = new Map();   // loose name -> records
function reindex() {
    records = buildRecords(); owned.clear();
    for (const r of records) { const k = looseName(r.name); if (!owned.has(k)) owned.set(k, []); owned.get(k).push(r); }
}
const haveName = item => owned.get(looseName(item.name)) || [];
/** The library cards that are probably this one: same name and the same creator. */
const haveSame = item => { const c = looseName(item.creator); return c ? haveName(item).filter(r => looseName(r.creator) === c) : []; };

/* ------------------------------------------------------------------ the page */

function ensureCss() {
    if (document.getElementById('cw-find-css')) return;
    const l = document.createElement('link'); l.id = 'cw-find-css'; l.rel = 'stylesheet'; l.href = assetUrl('css/cardsearch.css');
    document.head.append(l);
}

export async function openFind({ tab = 'search' } = {}) {
    ensureCss();
    const o = opts();
    Object.assign(st, { open: true, tab, nsfw: o.nsfw !== false, site: siteById(o.site) || o.site === 'all' ? o.site : 'all' });
    reindex();
    document.getElementById(ID)?.remove();
    const el = document.createElement('div');
    el.id = ID; el.className = 'cwf'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Find characters');
    document.body.append(el);
    document.documentElement.classList.add('cwf-open');
    el.innerHTML = shell();
    wire(el);
    paintTags(); paintTab();
    await checkPlugin();
    paintPluginNote();
    if (st.tab === 'search') el.querySelector('.cwf-q')?.focus();
    else el.querySelector('.cwf-paste textarea')?.focus();
}
export function closeFind() {
    document.getElementById(ID)?.remove();
    document.documentElement.classList.remove('cwf-open');
    st.open = false; st.run++;
}
export const isFindOpen = () => !!document.getElementById(ID);

function shell() {
    const o = opts();
    return `
      <header class="cwf-head">
        <button type="button" class="cwf-btn cwf-back" data-f="close" title="Back to the Library"><i class="fa-solid fa-arrow-left"></i></button>
        <h2>Find characters</h2>
        <div class="cwf-tabs" role="tablist">
          <button type="button" role="tab" data-f="tab" data-t="search"><i class="fa-solid fa-magnifying-glass"></i> Search sites</button>
          <button type="button" role="tab" data-f="tab" data-t="paste"><i class="fa-solid fa-link"></i> Paste links</button>
        </div>
      </header>
      <div class="cwf-note" hidden></div>
      <section class="cwf-opts" aria-label="When importing">
        <div class="cwf-tagrow"><span class="cwf-lbl"><i class="fa-solid fa-tags"></i> Tag imports with</span><span class="cwf-chosen"></span>
          <input type="text" class="text_pole cwf-tagin" list="cwf-taglist" placeholder="Add a tag…" autocomplete="off"><datalist id="cwf-taglist"></datalist></div>
        <label class="checkbox_label"><input type="checkbox" data-o="siteTags"${o.siteTags ? ' checked' : ''}> Also add the card's own tags</label>
        <label class="cwf-dupe"><span>If it looks like a card I have</span><select class="text_pole" data-o="onDupe">
          <option value="ask"${o.onDupe === 'ask' ? ' selected' : ''}>Ask me</option><option value="skip"${o.onDupe === 'skip' ? ' selected' : ''}>Skip it</option><option value="import"${o.onDupe === 'import' ? ' selected' : ''}>Import anyway</option></select></label>
      </section>
      <div class="cwf-body"></div>`;
}

function paintTab() {
    const el = document.getElementById(ID); if (!el) return;
    el.querySelectorAll('[data-f="tab"]').forEach(b => { const on = b.dataset.t === st.tab; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); });
    const body = el.querySelector('.cwf-body');
    if (st.tab === 'paste') {
        body.innerHTML = `<div class="cwf-paste">
          <p class="cwf-hint">One link (or ID) per line, from any site SillyTavern or Dossier can import: Chub, CharacterTavern, Pygmalion, Wyvern, DataCat, Botbooru, RisuRealm, JanitorAI, JannyAI, AICharacterCards, Perchance, or a direct PNG on an allowed host. Each card is checked against your library before it's imported.</p>
          <textarea class="text_pole" rows="8" placeholder="https://chub.ai/characters/…&#10;https://janitorai.com/characters/…"></textarea>
          <div class="cwf-row"><button type="button" class="menu_button cwf-primary" data-f="paste-go"><i class="fa-solid fa-cloud-arrow-down"></i> Import these</button><span class="cwf-pastestat"></span></div>
          <ol class="cwf-log"></ol></div>`;
        return;
    }
    const site = siteById(st.site);
    const sorts = site ? site.sorts : ['popular', 'new'];
    if (!sorts.includes(st.sort)) st.sort = sorts[0];
    body.innerHTML = `
      <div class="cwf-sites" role="radiogroup" aria-label="Site">
        <button type="button" class="cwf-site${st.site === 'all' ? ' is-on' : ''}" data-f="site" data-s="all">All sites</button>
        ${SITES.map(s => `<button type="button" class="cwf-site${st.site === s.id ? ' is-on' : ''}" data-f="site" data-s="${s.id}">${esc(s.label)}</button>`).join('')}
        <span class="cwf-soon" title="Search for these comes later; paste their links for now">${PASTE_ONLY}: paste links</span>
      </div>
      <form class="cwf-searchrow">
        <label class="cwf-qwrap"><i class="fa-solid fa-magnifying-glass"></i><input type="search" class="text_pole cwf-q" placeholder="Search ${esc(site ? site.label : 'every site')}…" value="${esc(st.q)}" autocomplete="off"></label>
        <select class="text_pole cwf-sort" title="Order">${sorts.map(s => `<option value="${s}"${s === st.sort ? ' selected' : ''}>${SORT[s]}</option>`).join('')}</select>
        <label class="checkbox_label"><input type="checkbox" class="cwf-nsfw"${st.nsfw ? ' checked' : ''}> NSFW</label>
        <label class="checkbox_label"><input type="checkbox" class="cwf-hide"${st.hideOwned ? ' checked' : ''}> Hide ones I have</label>
        <button type="submit" class="menu_button cwf-primary">Search</button>
      </form>
      <div class="cwf-errs"></div>
      <div class="cwf-grid" aria-live="polite"></div>
      <div class="cwf-more"></div>`;
    paintResults();
}

function paintPluginNote() {
    const n = document.getElementById(ID)?.querySelector('.cwf-note'); if (!n) return;
    n.hidden = !!pluginOk;
    n.innerHTML = pluginOk ? '' : `<i class="fa-solid fa-plug-circle-xmark"></i> The Dossier Cards server plugin isn't running, so only Chub can be searched and only links SillyTavern knows can be imported. It needs <code>plugins/dossier-cards</code> and <code>enableServerPlugins: true</code> in config.yaml, then a restart of SillyTavern.`;
}

function paintTags() {
    const el = document.getElementById(ID); if (!el) return;
    const o = opts(), all = (ctx().tags || []).map(t => t.name).sort((a, b) => a.localeCompare(b));
    el.querySelector('#cwf-taglist').innerHTML = all.filter(n => !o.tags.includes(n)).map(n => `<option value="${esc(n)}">`).join('');
    el.querySelector('.cwf-chosen').innerHTML = o.tags.length ? o.tags.map((t, i) => `<span class="cwf-tag">${esc(t)}<button type="button" data-f="untag" data-i="${i}" aria-label="Remove ${esc(t)}"><i class="fa-solid fa-xmark"></i></button></span>`).join('') : '<span class="cwf-none">none</span>';
}

const visibleItems = () => (st.hideOwned ? st.items.filter(i => !i.done && !haveSame(i).length) : st.items);
function paintResults() {
    const el = document.getElementById(ID); if (!el || st.tab !== 'search') return;
    const grid = el.querySelector('.cwf-grid'), more = el.querySelector('.cwf-more'), errs = el.querySelector('.cwf-errs');
    errs.innerHTML = st.errors.map(e => `<p class="cwf-err"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(e)}</p>`).join('');
    const list = visibleItems();
    if (!list.length) grid.innerHTML = st.busy ? '<p class="cwf-empty"><i class="fa-solid fa-spinner fa-spin"></i> Searching…</p>' : `<p class="cwf-empty">${st.searched ? (st.items.length ? 'You have all of these already.' : 'Nothing found.') : 'Search one site, or all of them at once.'}</p>`;
    else grid.innerHTML = list.map(itemCard).join('');
    more.innerHTML = st.more && list.length ? `<button type="button" class="menu_button" data-f="more"${st.busy ? ' disabled' : ''}>${st.busy ? '<i class="fa-solid fa-spinner fa-spin"></i> Loading…' : 'Load more'}</button>` : '';
}
function itemCard(it) {
    const k = st.items.indexOf(it), have = haveSame(it), same = haveName(it), site = siteById(it.site);
    const state = it.done ? `<span class="cwf-ok"><i class="fa-solid fa-check"></i> ${esc(it.done)}</span>`
        : it.working ? '<span class="cwf-working"><i class="fa-solid fa-spinner fa-spin"></i> Importing…</span>'
        : `<button type="button" class="menu_button cwf-primary" data-f="import" data-k="${k}"><i class="fa-solid fa-download"></i> Import</button>`;
    return `<article class="cwf-card${it.done ? ' is-done' : ''}">
      <button type="button" class="cwf-pic" data-f="preview" data-k="${k}" title="Preview">${it.img ? `<img src="${esc(it.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span class="cwf-sitebadge">${esc(site?.label || it.site)}</span></button>
      <div class="cwf-txt">
        <b class="cwf-name" title="${esc(it.name)}">${esc(it.name || 'Untitled')}</b>
        ${it.creator ? `<span class="cwf-by">by ${esc(it.creator)}</span>` : ''}
        ${have.length ? `<span class="cwf-have" title="${esc(have.map(r => r.name).join(', '))}"><i class="fa-solid fa-clone"></i> You may have this (same name and creator)</span>`
            : same.length ? `<span class="cwf-same" title="${esc(same.slice(0, 12).map(r => r.creator ? `${r.name} by ${r.creator}` : r.name).join('\n'))}">Same name as ${same.length > 1 ? `${same.length} of your cards` : 'one of your cards'}</span>` : ''}
        ${it.tagline ? `<p class="cwf-tagline">${esc(it.tagline.slice(0, 220))}</p>` : ''}
        <span class="cwf-meta">${[it.tokens ? `${num(it.tokens)} tokens` : '', it.likes ? `<i class="fa-solid fa-heart"></i> ${num(it.likes)}` : ''].filter(Boolean).join(' · ')}</span>
        ${it.error ? `<span class="cwf-err">${esc(it.error)}</span>` : ''}
      </div>
      <div class="cwf-acts">${state}
        <button type="button" class="cwf-btn" data-f="preview" data-k="${k}" title="Preview"><i class="fa-solid fa-eye"></i></button>
        <a class="cwf-btn" href="${esc(it.link)}" target="_blank" rel="noopener noreferrer" title="Open on ${esc(site?.label || 'the site')}"><i class="fa-solid fa-arrow-up-right-from-square"></i></a>
      </div>
    </article>`;
}

/* ------------------------------------------------------------------ searching */

async function search({ more = false } = {}) {
    const run = ++st.run;
    if (!more) { st.page = 1; st.items = []; st.errors = []; st.cursor = {}; }
    else st.page++;
    st.busy = true; st.searched = true; paintResults();
    const sites = st.site === 'all' ? SITES.filter(s => s.direct || pluginOk) : [siteById(st.site)];
    if (st.site !== 'all' && !sites[0].direct && !pluginOk) { st.busy = false; st.errors = ['This site needs the Dossier Cards plugin (see the note above).']; paintResults(); return; }
    const done = st.site === 'all' ? (st.exhausted ||= new Set()) : new Set();
    if (!more) done.clear();
    const results = await Promise.all(sites.filter(s => !done.has(s.id)).map(async s => {
        try {
            const sort = s.sorts.includes(st.sort) ? st.sort : s.sorts[0];
            const r = await s.search(st.q.trim(), { page: st.page, sort, nsfw: st.nsfw });
            if (!r.more) done.add(s.id);
            return { s, r };
        } catch (e) { done.add(s.id); return { s, err: String(e.message || e) }; }
    }));
    if (run !== st.run) return;
    const seen = new Set(st.items.map(i => `${i.site}|${i.id}`));
    // interleave sites so "All sites" doesn't show one site's page first
    const lists = results.filter(x => x.r).map(x => x.r.items.map(i => ({ ...i, site: x.s.id })));
    for (let n = 0; lists.some(l => n < l.length); n++) for (const l of lists) if (l[n] && !seen.has(`${l[n].site}|${l[n].id}`)) { seen.add(`${l[n].site}|${l[n].id}`); st.items.push(l[n]); }
    st.errors.push(...results.filter(x => x.err).map(x => `${x.s.label}: ${x.err}`));
    st.more = results.some(x => x.r?.more) && sites.some(s => !done.has(s.id));
    st.busy = false;
    paintResults();
}

/* ------------------------------------------------------------------ fetching, checking and importing */

/** The card as {png} or {json}, with its data read out (cached on the item). */
async function fetchCard(item) {
    if (item.card) return item.card;
    const site = siteById(item.site);
    let got;
    if (item.janitor) {
        try { got = await stDownload(item.link); }
        catch (e) {
            if (!pluginOk) throw e;
            try { got = await siteById('datacat').get({ id: item.janitor, img: '' }); }
            catch { throw new Error('Neither SillyTavern nor DataCat could get this card (DataCat only has cards someone has already saved there).'); }
        }
    } else got = site ? await site.get(item) : await stDownload(item.link);
    let data;
    if (got.png) { const r = await readPngCard(got.png); data = r?.card?.data; if (r?.png) got.png = r.png; }
    else if (got.charx) { const t = await readZipFile(got.charx, 'card.json'); try { const j = JSON.parse(t); data = j?.data || j; } catch { data = null; } }
    else data = got.json?.data || got.json;
    if (!data || !(data.name || data.description || data.first_mes)) throw new Error('The download had no character card in it.');
    item.card = { ...got, data };
    return item.card;
}
const cardText = d => ({ description: strip(d.description), firstMes: strip(d.first_mes) });

/** Ask what to do with a card that looks like one in the library: 'import' | 'skip'. */
async function askDupe(item, match) {
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx(), c = ctx();
    const r = match.record, d = item.card.data;
    const box = document.createElement('div'); box.className = 'cwf-ask';
    box.innerHTML = `<h3>You may have this one already</h3>
      <p class="cwf-hint"><b>${esc(d.name || item.name)}</b> looks like ${esc(LIKE[match.kind] || 'a copy')} of <b>${esc(r.name)}</b> in your library.</p>
      <div class="cwf-ask-cols">
        <div><h4>New${item.site ? ` (${esc(siteById(item.site)?.label || '')})` : ''}</h4>${item.img ? `<img src="${esc(item.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<p>${esc(strip(d.description).slice(0, 420))}…</p></div>
        <div><h4>Yours</h4><img src="${esc(c.getThumbnailUrl('avatar', r.avatar))}" alt=""><p>${esc(r.description.slice(0, 420))}…</p></div>
      </div>`;
    const res = await new Popup(box, POPUP_TYPE.CONFIRM, '', { okButton: 'Import anyway', cancelButton: 'Skip it', wide: true, allowVerticalScrolling: true }).show();
    return res === POPUP_RESULT.AFFIRMATIVE ? 'import' : 'skip';
}

/** Upload a card file to SillyTavern; returns the new character's avatar file name. */
async function upload(item) {
    const { png, json, charx, data } = item.card;
    const safe = String(data.name || item.name || 'character').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'character';
    const fd = new FormData();
    if (png) { fd.append('avatar', new File([png], `${safe}.png`, { type: 'image/png' })); fd.append('file_type', 'png'); }
    else if (charx) { fd.append('avatar', new File([charx], `${safe}.charx`, { type: 'application/zip' })); fd.append('file_type', 'charx'); }
    else { fd.append('avatar', new File([JSON.stringify(json)], `${safe}.json`, { type: 'application/json' })); fd.append('file_type', 'json'); }
    const headers = { ...ctx().getRequestHeaders() }; delete headers['Content-Type'];
    const r = await fetch('/api/characters/import', { method: 'POST', headers, body: fd });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.error || !j.file_name) throw new Error('SillyTavern couldn\'t import that card.');
    return `${j.file_name}.png`;
}

/** The whole import of one item: download, check, upload, tag. Returns a word for what happened. */
async function importItem(item, { quiet = false } = {}) {
    const o = opts();
    await fetchCard(item);
    const match = closestCard(cardText(item.card.data), records);
    if (match && ['copy', 'edited', 'sameDesc'].includes(match.kind) && o.onDupe !== 'import') {
        const choice = o.onDupe === 'ask' ? await askDupe(item, match) : 'skip';
        if (choice === 'skip') return { done: `Skipped: like ${match.record.name}`, skipped: true };
    }
    const avatar = await upload(item);
    await ctx().getCharacters?.();
    reindex();
    const rec = records.find(r => r.avatar === avatar) || { avatar };
    const tags = [...o.tags, ...(o.siteTags ? (item.card.data.tags || []).map(String).map(s => s.trim()).filter(Boolean).slice(0, 20) : [])];
    for (const t of [...new Set(tags)]) addTag(rec, t);
    if (tags.length) save();
    window.CharacterWorkspace?.updateLibrary?.({ rebuild: true });
    if (!quiet) toast(`Imported ${rec.name || item.card.data.name}.`, 'success');
    return { done: 'Imported', avatar };
}
/** One import at a time, so tags, the duplicate check and SillyTavern's list stay in step. */
function queue(fn) { const p = st.queue.then(fn, fn); st.queue = p.catch(() => {}); return p; }

async function importResult(k) {
    const it = st.items[k]; if (!it || it.working || it.done) return;
    it.working = true; it.error = ''; paintResults();
    try { const r = await queue(() => importItem(it)); it.done = r.done; }
    catch (e) { it.error = String(e.message || e); toast(`${it.name}: ${it.error}`, 'error'); }
    it.working = false; paintResults();
}

async function preview(k) {
    const it = st.items[k]; if (!it) return;
    const { Popup, POPUP_TYPE } = ctx();
    const box = document.createElement('div'); box.className = 'cwf-prev';
    box.innerHTML = '<p class="cwf-empty"><i class="fa-solid fa-spinner fa-spin"></i> Getting the card…</p>';
    const p = new Popup(box, POPUP_TYPE.TEXT, '', { okButton: 'Close', wide: true, large: true, allowVerticalScrolling: true });
    let go = false;
    box.addEventListener('click', e => { if (e.target.closest('[data-p="import"]')) { go = true; p.complete(1); } });
    const shown = p.show();
    try {
        const d = (await fetchCard(it)).data, match = closestCard(cardText(d), records);
        const user = ctx().name1 || 'You';
        const fill = s => esc(String(s || '').trim()).replace(/\{\{char\}\}/gi, esc(d.name || it.name)).replace(/\{\{user\}\}/gi, esc(user)).replace(/\n/g, '<br>');
        box.innerHTML = `<div class="cwf-prev-top">${it.img ? `<img src="${esc(it.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div>
            <h3>${esc(d.name || it.name)}</h3><p class="cwf-by">${esc([d.creator || it.creator ? `by ${d.creator || it.creator}` : '', siteById(it.site)?.label].filter(Boolean).join(' · '))}</p>
            ${match ? `<p class="cwf-have"><i class="fa-solid fa-clone"></i> Looks like ${esc(LIKE[match.kind] || 'a copy')} of <b>${esc(match.record.name)}</b> in your library</p>` : '<p class="cwf-new"><i class="fa-solid fa-circle-check"></i> Nothing like it in your library</p>'}
            ${(d.tags || []).length ? `<p class="cwf-tags">${d.tags.slice(0, 24).map(t => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
            ${it.done ? `<p class="cwf-ok"><i class="fa-solid fa-check"></i> ${esc(it.done)}</p>` : '<button type="button" class="menu_button cwf-primary" data-p="import"><i class="fa-solid fa-download"></i> Import</button>'}
          </div></div>
          ${d.creator_notes ? `<h4>Creator's notes</h4><div class="cwf-prev-text">${fill(strip(d.creator_notes))}</div>` : ''}
          <h4>Description</h4><div class="cwf-prev-text">${fill(d.description) || '<i>empty</i>'}</div>
          <h4>First message</h4><div class="cwf-prev-text">${fill(d.first_mes) || '<i>empty</i>'}</div>
          ${(d.alternate_greetings || []).length ? `<p class="cwf-hint">${d.alternate_greetings.length} more greeting${d.alternate_greetings.length > 1 ? 's' : ''}${d.character_book?.entries?.length ? ` · a lorebook with ${d.character_book.entries.length} entries` : ''}</p>` : d.character_book?.entries?.length ? `<p class="cwf-hint">A lorebook with ${d.character_book.entries.length} entries</p>` : ''}`;
    } catch (e) {
        box.innerHTML = `<p class="cwf-err"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(e.message || e)}</p>`;
    }
    await shown;
    if (go) importResult(k);
}

/* ------------------------------------------------------------------ pasted links */

function itemFromLine(line) {
    const s = line.trim(); if (!s) return null;
    // JanitorAI / JannyAI: SillyTavern's own downloader first, then DataCat's copy (same IDs)
    const jan = s.match(/(?:janitorai\.com|jannyai\.com)\/characters\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    if (jan) return { site: '', janitor: jan[1], id: jan[1], name: '', link: s };
    for (const site of SITES) {
        const m = /^https?:/i.test(s) && site.parse?.(s);
        if (m) return { site: site.id, id: m.id, name: '', link: m.link || s };
    }
    return { site: '', id: s, name: '', link: s };   // SillyTavern's own importer (JanitorAI, JannyAI, AICC, Perchance, IDs…)
}
async function importPasted() {
    const el = document.getElementById(ID); if (!el) return;
    const lines = el.querySelector('.cwf-paste textarea').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const log = el.querySelector('.cwf-log'), stat = el.querySelector('.cwf-pastestat');
    if (!lines.length) return;
    log.innerHTML = lines.map((l, i) => `<li data-i="${i}"><span class="cwf-l">${esc(l)}</span> <span class="cwf-s"><i class="fa-solid fa-clock"></i> waiting</span></li>`).join('');
    const btn = el.querySelector('[data-f="paste-go"]'); btn.disabled = true;
    let ok = 0, skip = 0, bad = 0;
    for (const [i, line] of lines.entries()) {
        const li = log.querySelector(`[data-i="${i}"] .cwf-s`);
        const it = itemFromLine(line);
        if (it.site && !siteById(it.site).direct && !pluginOk && it.site !== 'pygmalion') { li.innerHTML = '<span class="cwf-err">needs the Dossier Cards plugin</span>'; bad++; continue; }
        li.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> importing';
        try {
            const r = await queue(() => importItem(it, { quiet: true }));
            const name = it.card?.data?.name || '';
            li.innerHTML = r.skipped ? `<i class="fa-solid fa-forward"></i> ${esc(r.done)}` : `<span class="cwf-ok"><i class="fa-solid fa-check"></i> ${esc(name)}</span>`;
            r.skipped ? skip++ : ok++;
        } catch (e) { li.innerHTML = `<span class="cwf-err">${esc(e.message || e)}</span>`; bad++; }
        stat.textContent = `${ok} imported${skip ? `, ${skip} skipped` : ''}${bad ? `, ${bad} failed` : ''}`;
    }
    btn.disabled = false;
    if (ok) toast(`${ok} character${ok > 1 ? 's' : ''} imported.`, 'success');
}

/* ------------------------------------------------------------------ wiring */

function addChosenTag(name) {
    const o = opts(), n = String(name || '').trim();
    if (!n || o.tags.some(t => t.toLowerCase() === n.toLowerCase())) return;
    const known = (ctx().tags || []).find(t => t.name.toLowerCase() === n.toLowerCase());
    o.tags.push(known ? known.name : n); save(); paintTags();
}
function wire(el) {
    el.addEventListener('click', e => {
        const b = e.target.closest('[data-f]'); if (!b) return;
        const k = Number(b.dataset.k);
        switch (b.dataset.f) {
            case 'close': closeFind(); break;
            case 'tab': st.tab = b.dataset.t; paintTab(); break;
            case 'site': st.site = b.dataset.s; opts().site = st.site; save(); paintTab(); if (st.searched || st.q) search(); break;
            case 'more': search({ more: true }); break;
            case 'import': importResult(k); break;
            case 'preview': preview(k); break;
            case 'untag': opts().tags.splice(Number(b.dataset.i), 1); save(); paintTags(); break;
            case 'paste-go': importPasted(); break;
        }
    });
    el.addEventListener('submit', e => { e.preventDefault(); st.q = el.querySelector('.cwf-q').value; search(); });
    el.addEventListener('change', e => {
        const t = e.target;
        if (t.classList.contains('cwf-sort')) { st.sort = t.value; if (st.searched) search(); }
        if (t.classList.contains('cwf-nsfw')) { st.nsfw = t.checked; opts().nsfw = t.checked; save(); if (st.searched) search(); }
        if (t.classList.contains('cwf-hide')) { st.hideOwned = t.checked; paintResults(); }
        if (t.dataset.o === 'siteTags') { opts().siteTags = t.checked; save(); }
        if (t.dataset.o === 'onDupe') { opts().onDupe = t.value; save(); }
        if (t.classList.contains('cwf-tagin') && t.value.trim()) { addChosenTag(t.value); t.value = ''; }
    });
    el.addEventListener('keydown', e => {
        if (e.target.classList?.contains('cwf-tagin') && (e.key === 'Enter' || e.key === ',')) { e.preventDefault(); addChosenTag(e.target.value); e.target.value = ''; return; }
        if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.stopPropagation(); closeFind(); }
    });
}
