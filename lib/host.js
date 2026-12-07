// Character Workspace 2.0.0: what the Library and card versions used to get from Yggdrasil (its settings
// store, phone check and file addresses), now from this extension. They moved here from Yggdrasil 3.37.7.
//
// Settings live in extension_settings.CharacterWorkspace.library (the Library's own switches and choices)
// and .libAdoptedAcl. The favourite mark is still Yggdrasil's (Interface → Favourite mark), read from its
// settings when it is installed.

export const ctx = () => SillyTavern.getContext();

export const VERSION = '2.8.1';
export const MODULE = 'CharacterWorkspace';

/** The extension's folder, e.g. …/third-party/SillyTavern-CharacterWorkspace/ */
export const EXT_ROOT = new URL('../', import.meta.url).href;
export const assetUrl = path => `${EXT_ROOT}${path}?v=${encodeURIComponent(VERSION)}`;
/** 2.2.0: a stylesheet of this extension, added once. */
export function ensureCss(id, path) {
    if (document.getElementById(id)) return;
    const l = document.createElement('link');
    l.id = id; l.rel = 'stylesheet'; l.href = assetUrl(path);
    document.head.appendChild(l);
}

/** SillyTavern's own phone breakpoint, the one Yggdrasil uses too. */
export const PHONE_MAX = 1000;
export const isPhone = () => innerWidth <= PHONE_MAX;

export const LIB_DEFAULTS = {
    on: true, sort: 'chatted', view: 'all', tag: '', perPage: 'auto', details: 'side', sidebar: false,
    versions: true, followChat: true,
    tagColours: 'theme', tagStyle: 'soft',   // 2.1.0: tag colours (lib/tagcolors.js)
    kind: 'chars', pSort: 'used', pView: 'all', pTag: '',   // 2.2.0: Characters | Personas, and the Personas page's choices
};

/** This extension's settings object (created on first use). */
export function cwSettings() {
    const es = ctx().extensionSettings;
    es[MODULE] ??= {};
    return es[MODULE];
}

/** The Library's settings, with defaults filled in. */
export function libRaw() {
    return { ...LIB_DEFAULTS, ...(cwSettings().library || {}) };
}
export function setLibRaw(patch) {
    const s = cwSettings();
    s.library = { ...libRaw(), ...patch };
    ctx().saveSettingsDebounced();
}

/** Yggdrasil's favourite mark (♥, ★ …) and pulse, if Yggdrasil is installed; none otherwise. */
export function favMark() {
    const ui = ctx().extensionSettings?.yggdrasil?.ui || {};
    return { symbol: String(ui.favSymbol || '').trim(), pulse: ui.favPulse !== false };
}

/**
 * Once: the Library's settings move over from Yggdrasil (extension_settings.yggdrasil.ui.library), so the
 * Library opens as it was. Yggdrasil keeps drawerCards and panelCards (they style SillyTavern's own panels).
 */
export function adoptFromYggdrasil() {
    const s = cwSettings();
    if (s.libraryFromYggdrasil) return false;
    const y = ctx().extensionSettings?.yggdrasil;
    const old = y?.ui?.library;
    if (old && typeof old === 'object') {
        const keep = {};
        for (const k of Object.keys(LIB_DEFAULTS)) if (k in old) keep[k] = old[k];
        s.library = { ...LIB_DEFAULTS, ...keep, ...(s.library || {}) };
    }
    if (y?.libAdoptedAcl) s.libAdoptedAcl = true;
    s.libraryFromYggdrasil = Date.now();
    ctx().saveSettingsDebounced();
    return true;
}
