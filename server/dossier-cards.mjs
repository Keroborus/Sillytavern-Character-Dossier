// Dossier Cards: a small SillyTavern server plugin for Dossier's card search.
// Browsers can't search most character-card sites (they don't allow requests from other pages), so
// Dossier asks this plugin, which fetches ONLY from the sites listed below and returns what they send.
// This is the plugin itself, kept with Dossier. SillyTavern starts it through the small loader in
// plugins/dossier-cards/index.mjs (a copy of server/plugin-loader/index.mjs).
// Nothing is stored on disk. Routes (under /api/plugins/dossier-cards):
//   GET  /health                          -> { ok, version, sites }
//   POST /fetch { url, method?, body?, accept? } -> the site's answer (status and content type kept)

const VERSION = '1.0.2';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX_BYTES = 150 * 1024 * 1024;   // RisuRealm's CHARX cards can carry their images

/** Each site: the hosts it may reach, and headers it expects. */
const SITES = {
    chub: { hosts: ['gateway.chub.ai', 'api.chub.ai', 'avatars.charhub.io', 'charhub.io', 'chub.ai'] },
    chartavern: { hosts: ['character-tavern.com', 'ct-cards.storage.character-tavern.com'] },   // no Origin: CT answers 404 to one
    pygmalion: { hosts: ['server.pygmalion.chat', 'assets.pygmalion.chat'], origin: 'https://pygmalion.chat' },
    wyvern: { hosts: ['api.wyvern.chat', 'imagedelivery.net'], origin: 'https://app.wyvern.chat' },
    datacat: { hosts: ['datacat.run', 'media.datacat.run', 'ella.janitorai.com', 'cdn.saucepan.ai'], origin: 'https://datacat.run', session: true },
    botbooru: { hosts: ['botbooru.com'], origin: 'https://botbooru.com' },
    risu: { hosts: ['realm.risuai.net', 'sv.risuai.xyz'], origin: 'https://realm.risuai.net' },
};
const siteOf = host => Object.entries(SITES).find(([, s]) => s.hosts.includes(host))?.[0] || null;

// DataCat hands out an anonymous session token; it is kept in memory only.
let dcToken = null;
async function dcSession(force = false) {
    if (dcToken && !force) return dcToken;
    const r = await fetch('https://datacat.run/api/liberator/identify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Origin: 'https://datacat.run', Referer: 'https://datacat.run/' },
        body: JSON.stringify({ deviceToken: crypto.randomUUID() }),
    });
    const j = await r.json().catch(() => null);
    dcToken = j?.sessionToken || null;
    return dcToken;
}

async function readBody(req) {
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) return req.body;
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 1e6) throw new Error('Request too large'); chunks.push(c); }
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

async function forward({ url, method = 'GET', body, accept }) {
    let u;
    try { u = new URL(url); } catch { return { status: 400, error: 'Not a link' }; }
    if (u.protocol !== 'https:') return { status: 400, error: 'Only https links' };
    const site = siteOf(u.hostname);
    if (!site) return { status: 403, error: `${u.hostname} is not one of Dossier's card sites` };
    if (!['GET', 'POST'].includes(method)) return { status: 400, error: 'Only GET and POST' };
    const cfg = SITES[site];
    const headers = { 'User-Agent': UA, Accept: accept || 'application/json, image/*;q=0.9, */*;q=0.8' };
    if (cfg.origin) { headers.Origin = cfg.origin; headers.Referer = cfg.origin + '/'; }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const go = async () => {
        if (cfg.session && u.hostname === 'datacat.run') headers['X-Session-Token'] = await dcSession();
        return fetch(u, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'follow', signal: AbortSignal.timeout(30000) });
    };
    let r = await go();
    if (cfg.session && u.hostname === 'datacat.run' && (r.status === 401 || r.status === 403)) { await dcSession(true); r = await go(); }
    // a redirect may only end on one of the same sites
    const end = new URL(r.url || u);
    if (!siteOf(end.hostname)) return { status: 403, error: `Redirected to ${end.hostname}, which is not a card site` };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_BYTES) return { status: 413, error: 'Too large' };
    return { status: r.status, type: r.headers.get('content-type') || 'application/octet-stream', buf };
}

export const info = {
    id: 'dossier-cards',
    name: 'Dossier Cards',
    description: 'Lets Dossier search and import character cards from a fixed list of card sites.',
};

export async function init(router) {
    router.get('/health', (_req, res) => res.json({ ok: true, version: VERSION, sites: Object.keys(SITES) }));
    router.post('/fetch', async (req, res) => {
        try {
            const out = await forward(await readBody(req));
            if (out.error) return res.status(out.status).json({ error: out.error });
            res.status(out.status).set('Content-Type', out.type).set('Cache-Control', 'no-store').send(out.buf);
        } catch (e) {
            const msg = e?.name === 'TimeoutError' ? 'The site took too long to answer' : String(e?.message || e);
            res.status(502).json({ error: msg });
        }
    });
    console.log('[dossier-cards] ready');
}

export async function exit() { dcToken = null; }
