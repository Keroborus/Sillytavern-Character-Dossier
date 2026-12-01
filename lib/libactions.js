// 3.27: what the Library can do to characters, through SillyTavern's own functions where it has them,
// so tags, favourites and deletes look the same everywhere else in SillyTavern.

import { ctx } from './host.js';
import { deleteCharacter, getCharacters, printCharactersDebounced } from '../../../../../script.js';
import { addTagsToEntity, removeTagFromEntity, tags as stTags } from '../../../../tags.js';

/** Open the character's latest chat (the library closes when a chat opens). */
export async function openChat(rec, file = '') {
    // 3.35: a chosen chat: SillyTavern opens the chat a character has set, so set it first
    const ch = ctx().characters[rec.index];
    if (file && ch?.avatar === rec.avatar) ch.chat = file;
    await ctx().selectCharacterById(rec.index);
    // already selected (no chat showing): select doesn't load one, so open it directly
    let now = ''; try { now = ctx().getCurrentChatId?.() || ''; } catch { /* not ready */ }
    if (file && now !== file && String(ctx().characterId) === String(rec.index)) await ctx().openCharacterChat?.(file);
}

/** Open the character, then its card in the Character Workspace (2.0.0: no longer SillyTavern's panel). */
export async function openEditor(rec) {
    await ctx().selectCharacterById(rec.index);
    if (window.CharacterWorkspace?.open) { await window.CharacterWorkspace.open(); return; }
    const panel = document.getElementById('right-nav-panel');
    if (panel && !panel.classList.contains('openDrawer')) document.getElementById('rightNavDrawerIcon')?.click();
}

/** SillyTavern's own favourite (the star in the character list), saved on the card. */
export async function setFavourite(recs, on) {
    const c = ctx();
    for (const rec of [].concat(recs)) {
        const ch = c.characters[rec.index];
        if (!ch || ch.avatar !== rec.avatar) continue;
        const res = await fetch('/api/characters/merge-attributes', {
            method: 'POST', headers: c.getRequestHeaders(),
            body: JSON.stringify({ avatar: rec.avatar, fav: on, data: { extensions: { fav: on } } }),
        });
        if (!res.ok) { toastr.error(`Couldn't change the favourite for ${rec.name}`, 'Library'); continue; }
        ch.fav = on;
        ch.data ??= {}; ch.data.extensions ??= {}; ch.data.extensions.fav = on;
        rec.fav = on;
    }
    printCharactersDebounced();
}

/** Delete one or more characters (and their chats) after asking once. */
export async function remove(recs) {
    recs = [].concat(recs);
    const { Popup } = ctx();
    const what = recs.length === 1 ? `"${recs[0].name}"` : `${recs.length} characters`;
    const ok = await Popup.show.confirm(`Delete ${what}?`, 'Their cards and chats are deleted. This can\'t be undone.');
    if (!ok) return false;
    return await deleteCharacter(recs.map(r => r.avatar), { deleteChats: true });
}

/** Add an existing tag (or a new one, by name) to characters. */
export function addTag(recs, tagOrName) {
    let tag = tagOrName;
    if (typeof tagOrName === 'string') {
        const name = tagOrName.trim(); if (!name) return null;
        tag = stTags.find(t => t.name.toLowerCase() === name.toLowerCase());
        if (!tag) {
            tag = {
                id: crypto.randomUUID(), name, folder_type: 'NONE', filter_state: 'UNDEFINED',
                sort_order: Math.max(0, ...stTags.map(t => t.sort_order || 0)) + 1,
                is_hidden_on_character_card: false, color: '', color2: '', create_date: Date.now(),
            };
            stTags.push(tag);
        }
    }
    addTagsToEntity(tag, [].concat(recs).map(r => r.avatar));
    return tag;
}

export function removeTag(recs, tag) {
    removeTagFromEntity(tag, [].concat(recs).map(r => r.avatar));
}

/** Another Character Library kept its own favourites; once, they become SillyTavern favourites. */
export async function adoptOldFavourites(store, save) {
    if (store.libAdoptedAcl) return;
    const old = ctx().extensionSettings?.['another-character-library']?.favorites || {};
    const want = Object.entries(old).filter(([, on]) => on).map(([avatar]) => avatar);
    const c = ctx();
    const recs = want.map(avatar => ({ avatar, index: c.characters.findIndex(ch => ch.avatar === avatar), name: avatar }))
        .filter(r => r.index >= 0 && !(c.characters[r.index].fav === true || c.characters[r.index].fav === 'true'));
    if (recs.length) await setFavourite(recs, true);
    store.libAdoptedAcl = true; save();
    if (recs.length) toastr.info(`${recs.length} favourite${recs.length > 1 ? 's' : ''} from Another Character Library added to SillyTavern's favourites.`, 'Library');
}

export { getCharacters };
