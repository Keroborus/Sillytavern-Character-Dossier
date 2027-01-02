// Dossier (was Character Workspace; renamed in 2.5.0, 2.5.0 also adds the Lore Sets link) 2.2.0 (with the Library and card versions, moved here from Yggdrasil): a full-screen editor for the character card (design D, "Sections").
// 2.2.0: personas too: the Library's Personas page (lib/plib.js), a full-screen persona editor (lib/peditor.js) with
// sections and versions (lib/pdata.js, lib/pversions.js; 3.0.0: incarnations folded into versions), galleries (lib/pgallery.js) and the import from
// Persona Library (lib/pimport.js).
//
// How it works: while the workspace is open, SillyTavern's own <form id="form_create"> is moved into it and
// SillyTavern's own fields (description, first message, the Advanced Definitions fields, the tag box and
// Yggdrasil's version bar) are moved into the workspace's sections. Nothing is copied, so SillyTavern's saving,
// macros, tags and card versions keep working exactly as before. On close everything goes back where it was.

import {
    saveCharacterDebounced, createOrEditCharacter, eventSource, event_types, chat_metadata,
    saveSettingsDebounced,
} from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { cancelDebounce, getCharaFilename } from '../../../utils.js';
import { world_info, openWorldInfoEditor, assignLorebookToChat } from '../../../world-info.js';
import { power_user } from '../../../power-user.js';
import {
    initGallery, listPictures, cachedPictures, recordFor, moveRecord, folderFor, imageUrl, addPictures,
    usePicture, cropAndUse, settlePendingCrop, deletePicture, movePicture, neighbour, pruneRecords,
} from './gallery.js';
import { initLibrary, updateLibrary, openLibraryOverlay, closeLibrary, isLibraryOverlay } from './lib/library.js';
import { openQuickEdit } from './lib/quickedit.js';
import { openFind } from './lib/cardsearch.js';
import { ALT_BY_BOX, AltRow, readAlternates, storeAlternates, openAlternates, registerAltCommand } from './lib/altfields.js';
import { initVersions, updateVersionBar } from './lib/versions.js';
import { adoptFromYggdrasil, libRaw, setLibRaw, ensureCss } from './lib/host.js';
import { TAG_COLOURS, TAG_STYLES, applyTagClasses, colourStTags } from './lib/tagcolors.js';
import { editFocus, paint as paintFocus } from './lib/focus.js';
import { initChatList, separateTmc } from './lib/chatlist.js';
import { initNativeFilterChips } from './lib/filterchips.js';
import { initPersonaGallery, foldOldIncarnations } from './lib/pgallery.js';
import { initPersonaLibrary, openPersonaLibrary, refresh as refreshPersonas, updatePersonaLibrary, close as closePersonaPage, isOpen as personaPageOpen } from './lib/plib.js';
import { initPersonaEditor, openPersonaEditor, openPersonaEditorWith, createPersona, createPersonaFrom, isEditorOpen } from './lib/peditor.js';
import { loadLibrary, openSectionLibrary, isLibraryOpen, libSections, saveToLibrary, librarySection, updateLibrarySection, pickFromLibrary, pickPersona, libAttach } from './lib/seclib.js';
import { autoImport, importPersonaLibraryAgain, openReview, reviewCount } from './lib/pimport.js';
import { migrateReviewDone, archivePersonaLibrary } from './lib/slim.js';
import { restoreFromMirror, findPersonaByName } from './lib/pdata.js';
import { initPicker, setPickerApis, mountButton as mountPersonaPicker } from './lib/ppicker.js';

const MODULE = 'CharacterWorkspace';
const LOG = '[Dossier]';
const ctx = () => SillyTavern.getContext();
const DEFAULTS = { takeover: true, topButton: true, libButton: true, personaButton: true, quickPersona: true, chatList: true, section: 'desc', gallery: {} };
let settings = { ...DEFAULTS };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $id = id => document.getElementById(id);

/* ------------------------------------------------------------------ sections */

const SECTIONS = [
    {
        id: 'desc', label: 'Description', short: 'Description', icon: 'fa-book', sent: 'Always sent', every: true,
        fields: ['description_textarea'],
        explain: n => `Who ${n} is: looks, manner and history. Sent with every message, so every word here costs tokens in every reply.`,
    },
    {
        id: 'greet', label: 'First message & greetings', short: 'Greetings', icon: 'fa-comment', sent: 'Start of chat only',
        fields: ['firstmessage_textarea'],
        explain: n => `How ${n} opens a new chat. A new chat starts with the main greeting, and you can swipe to the others.`,
    },
    {
        id: 'persona', label: 'Personality & scenario', short: 'Personality', icon: 'fa-user', sent: 'Always sent', every: true,
        fields: ['personality_textarea', 'scenario_pole'],
        explain: n => `A short summary of how ${n} acts, and the situation the chat starts in. Both are sent with every message.`,
    },
    {
        id: 'examples', label: 'Example dialogue', short: 'Examples', icon: 'fa-align-left', sent: 'Sent while there is room', every: true,
        fields: ['mes_example_textarea'],
        explain: n => `Sample exchanges that show how ${n} talks. Start each one with <START> on its own line. They can be dropped when a long chat fills the context.`,
    },
    {
        id: 'note', label: "Character's note", short: 'Note', icon: 'fa-note-sticky', sent: 'Always sent', every: true,
        fields: ['depth_prompt_prompt', 'depth_prompt_depth', 'depth_prompt_role', 'talkativeness_slider'],
        explain: n => `Text slipped into the chat a set number of messages from the bottom, to keep ${n} on track. Also how often ${n} speaks in group chats.`,
    },
    {
        id: 'prompts', label: 'Prompt overrides', short: 'Prompts', icon: 'fa-sliders', sent: 'Replaces the preset', every: true,
        fields: ['system_prompt_textarea', 'post_history_instructions_textarea'],
        explain: () => 'Replace the preset\'s Main Prompt and Post-History Instructions for this character only (when "Prefer Char. Prompt" is on). Leave them empty to use the preset\'s. {{original}} puts the preset\'s text in.',
    },
    {
        id: 'info', label: 'Creator & notes', short: 'Creator', icon: 'fa-circle-info', sent: 'Not sent',
        fields: ['creator_textarea', 'character_version_textarea', 'creator_notes_textarea'],
        explain: () => 'About the card: who made it, its version number, and notes for people using it. None of this is sent to the AI.',
    },
];
/** The Pictures page sits under Links: it isn't part of the card's text, so Prev/Next skip it. */
const PICTURES = {
    id: 'pictures', label: 'Pictures', short: 'Pictures', icon: 'fa-images', sent: 'Not sent', fields: [],
    explain: n => `Pictures saved for ${n}. Click one to make it ${n}'s picture: only the picture changes, never the card's text. They live in SillyTavern's gallery folder for ${n}, so the Gallery and image generation share them.`,
};
const secById = id => (id === 'pictures' ? PICTURES : SECTIONS.find(s => s.id === id) ?? SECTIONS[0]);

/** Every SillyTavern element the workspace borrows, and its label. */
const FIELDS = {
    description_textarea: { label: 'Description', big: true },
    firstmessage_textarea: { label: 'Main greeting', big: true, bare: true },
    personality_textarea: { label: 'Personality summary', rows: 5 },
    scenario_pole: { label: 'Scenario', rows: 6 },
    mes_example_textarea: { label: 'Example dialogue', big: true },
    depth_prompt_prompt: { label: 'Note text', rows: 7 },
    depth_prompt_depth: { label: 'Depth', small: true, hint: 'Messages from the bottom' },
    depth_prompt_role: { label: 'Role', small: true },
    talkativeness_slider: { label: 'Talkativeness in group chats', range: true },
    system_prompt_textarea: { label: 'Main prompt', rows: 8 },
    post_history_instructions_textarea: { label: 'Post-history instructions', rows: 8 },
    creator_textarea: { label: 'Creator', small: true, rows: 1 },
    character_version_textarea: { label: 'Card version', small: true, rows: 1 },
    creator_notes_textarea: { label: "Creator's notes", rows: 10, hint: 'Shown to people browsing the card.' },
};
const TEXT_FIELDS = Object.keys(FIELDS).filter(k => !['depth_prompt_depth', 'depth_prompt_role', 'talkativeness_slider'].includes(k));

/* ------------------------------------------------------------------ state */

const S = {
    open: false,
    mode: 'edit',        // 'edit' or 'create' (2.0.0: a new character, in SillyTavern's own create form)
    root: null,          // .cw (fixed, on <body>)
    shell: null,         // .cw-shell (inside SillyTavern's form while open)
    form: null,
    formHome: null,      // placeholder where the form lives normally
    moved: [],           // [element, placeholder]
    chid: undefined,
    avatar: '',
    section: 'desc',
    greet: 0,            // 0 = main greeting, n = alternate n
    alts: [],
    altRows: {},         // 3.5.0: text box id → its row of alternates (lib/altfields.js)
    tokens: {},
    find: { term: '', hits: [], at: -1 },
    status: 'saved',
    savedAt: 0,
    picStamp: Date.now(),
    internalClick: false,
};

const cur = () => { const c = ctx(); return c.characters?.[c.characterId]; };
const nameOf = () => (S.mode === 'create' ? (fieldVal('character_name_pole').trim() || 'the new character') : cur()?.name ?? 'Character');
const fieldVal = id => $id(id)?.value ?? '';

/* ------------------------------------------------------------------ settings */

function loadSettings() {
    extension_settings[MODULE] = Object.assign({}, DEFAULTS, extension_settings[MODULE] || {});
    settings = extension_settings[MODULE];
}
function saveSettings() { saveSettingsDebounced(); }

function addSettingsPanel() {
    const host = $id('extensions_settings2') || $id('extensions_settings');
    if (!host || $id('cw-settings')) return;
    const lib = libRaw();
    const div = document.createElement('div');
    div.id = 'cw-settings';
    const check = (id, on, label) => `<label class="checkbox_label" for="${id}"><input id="${id}" type="checkbox" ${on ? 'checked' : ''}><span>${label}</span></label>`;
    div.innerHTML = `
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>Dossier</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content cw-settings">
          <h4>Library</h4>
          ${check('cw-lib-on', lib.on !== false, 'Library when no chat is open (instead of SillyTavern\'s welcome screen)')}
          <label for="cw-lib-details">Character details
            <select id="cw-lib-details" class="text_pole">
              <option value="side"${lib.details !== 'wide' ? ' selected' : ''}>Side column: the picture on top, always shown</option>
              <option value="wide"${lib.details === 'wide' ? ' selected' : ''}>Wide: opens over the cards</option>
            </select></label>
          ${check('cw-lib-sidebar', lib.sidebar === true, 'Filter sidebar (views, folders and tags in a column on the left)')}
          <h4>Tags</h4>
          <label for="cw-tag-colours">Tag colours (Library and editor)
            <select id="cw-tag-colours" class="text_pole">${TAG_COLOURS.map(([v, l]) => `<option value="${v}"${(lib.tagColours || 'theme') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label for="cw-tag-style">Tag style
            <select id="cw-tag-style" class="text_pole">${TAG_STYLES.map(([v, l]) => `<option value="${v}"${(lib.tagStyle || 'soft') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <small>SillyTavern's tag colours are the ones set in its tag manager (the tag icon beside the tag box). Tags without one get their own colour from their name.</small>
          <h4>Card versions</h4>
          ${check('cw-lib-versions', lib.versions !== false, 'Card versions: save a card as named versions and switch between them')}
          ${check('cw-lib-follow', lib.followChat !== false, 'Chats follow their version (opening a chat switches the card back to the version it used)')}
          <h4>Editor</h4>
          ${check('cw-takeover', settings.takeover, 'Open the editor instead of SillyTavern\'s character panel')}
          ${check('cw-topbutton', settings.topButton, 'The Character Management button (top bar) opens the editor, or the Library when no character is chosen')}
          ${check('cw-libbutton', settings.libButton !== false, 'A Library button in the top bar opens the Library over your chat (browse, quick edit, Find characters)')}
          <small>Hold Alt while clicking to get SillyTavern's own panel. The editor is also in the wand menu, on a button in SillyTavern's panel, and as <code>/charedit</code>. Yggdrasil keeps "Character drawer as cards", "Character panels restyled" and the favourite mark (Customize → Library).</small>
          <h4>Chat list</h4>
          ${check('cw-chatlist', settings.chatList !== false, 'Folders, pins, branch families and sorting in SillyTavern\'s chat list (Manage chat files)')}
          <small id="cw-chatlist-note">${separateTmc() ? 'The separate Too Many Chats extension is on, so Dossier leaves the list to it. Turn that one off or remove it: your folders and pins stay.' : 'Built from Too Many Chats, with the same folders and pins. Archivist shows them too. Changing this takes a reload.'}</small>
          <h4>Personas</h4>
          ${check('cw-personabutton', settings.personaButton !== false, 'The Persona Management button (top bar) opens the Personas page (Alt-click for SillyTavern\'s own)')}
          ${check('cw-quickpersona', settings.quickPersona !== false, 'Quick persona picker on the message bar (personas and their versions)')}
          <small>Also in the wand menu, on the Library's Characters | Personas switch, as <code>/personas</code> and <code>/personaedit</code> (the persona in use, or one by name). Persona versions follow chats when "Chats follow their version" is on.</small>
          <div class="cw-set-row">
            <button type="button" class="menu_button" id="cw-p-open"><i class="fa-solid fa-users-rectangle"></i> Personas</button>
            <button type="button" class="menu_button" id="cw-p-review"><i class="fa-solid fa-list-check"></i> Review alternate descriptions <span id="cw-p-review-n"></span></button>
            <button type="button" class="menu_button" id="cw-p-import" title="Copies sections, templates, favourites and galleries again (only what isn't here yet), and lists any new Variants for review"><i class="fa-solid fa-file-import"></i> Bring over from Persona Library</button>
          </div>
        </div>
      </div>`;
    host.append(div);
    const libSet = (patch, { rebuild = true } = {}) => { setLibRaw(patch); updateLibrary({ rebuild }); updateVersionBar(); };
    div.querySelector('#cw-lib-on').addEventListener('change', e => libSet({ on: e.target.checked }));
    div.querySelector('#cw-lib-details').addEventListener('change', e => libSet({ details: e.target.value }));
    div.querySelector('#cw-lib-sidebar').addEventListener('change', e => libSet({ sidebar: e.target.checked }));
    div.querySelector('#cw-tag-colours').addEventListener('change', e => { setLibRaw({ tagColours: e.target.value }); applyTagClasses(); });
    div.querySelector('#cw-tag-style').addEventListener('change', e => { setLibRaw({ tagStyle: e.target.value }); applyTagClasses(); });
    div.querySelector('#cw-lib-versions').addEventListener('change', e => libSet({ versions: e.target.checked }));
    div.querySelector('#cw-lib-follow').addEventListener('change', e => libSet({ followChat: e.target.checked }));
    div.querySelector('#cw-takeover').addEventListener('change', e => { settings.takeover = e.target.checked; saveSettings(); });
    div.querySelector('#cw-topbutton').addEventListener('change', e => { settings.topButton = e.target.checked; saveSettings(); });
    div.querySelector('#cw-libbutton').addEventListener('change', e => { settings.libButton = e.target.checked; saveSettings(); placeLibButton(); });
    div.querySelector('#cw-chatlist').addEventListener('change', e => {
        settings.chatList = e.target.checked; saveSettings();
        toastr.info('Reload SillyTavern to see the change.', 'Chat list');
    });
    div.querySelector('#cw-personabutton').addEventListener('change', e => { settings.personaButton = e.target.checked; saveSettings(); });
    div.querySelector('#cw-quickpersona').addEventListener('change', e => { settings.quickPersona = e.target.checked; saveSettings(); mountPersonaPicker(); });
    const reviewN = () => { const n = reviewCount(); div.querySelector('#cw-p-review-n').textContent = n ? `(${n})` : ''; };
    reviewN();
    div.querySelector('#cw-p-open').addEventListener('click', () => openPersonaLibrary());
    div.querySelector('#cw-p-review').addEventListener('click', async () => { await openReview(); reviewN(); refreshPersonas(); });
    div.querySelector('#cw-p-import').addEventListener('click', async () => { await importPersonaLibraryAgain(); reviewN(); refreshPersonas(); });
    div.addEventListener('mouseenter', reviewN);
}

/* ------------------------------------------------------------------ shell */

const icon = (name, extra = '') => `<i class="fa-solid ${name} ${extra}" aria-hidden="true"></i>`;

function fieldHtml(id) {
    const f = FIELDS[id];
    if (!f) return '';
    if (f.bare) return `<div class="cw-slot cw-grow" data-slot="${id}"></div>`;
    const tools = f.small || f.range ? '' : `
        <span class="cw-ftools">
          <small class="cw-ftok" data-tok="${id}"></small>
          <button type="button" class="cw-icon-btn cw-small" data-act="expand" data-for="${id}" aria-label="Expand the editor" title="Expand the editor">${icon('fa-maximize')}</button>
        </span>`;
    const value = f.range ? '<small class="cw-range-val" data-range="talkativeness_slider"></small>' : '';
    return `
      <div class="cw-field${f.big ? ' cw-grow' : ''}${f.small ? ' cw-field-small' : ''}" data-field="${id}" ${f.rows ? `style="--cw-rows:${f.rows}"` : ''}>
        <div class="cw-flabel"><label for="${id}">${esc(f.label)}</label>${f.hint ? `<small>${esc(f.hint)}</small>` : ''}${value}${tools}</div>
        ${ALT_BY_BOX[id] ? `<div class="cw-alt-row" data-alts="${id}"></div>` : ''}
        <div class="cw-slot" data-slot="${id}"></div>
      </div>`;
}

function paneHtml(sec) {
    switch (sec.id) {
        case 'greet':
            return `
              <div class="cw-greet-bar">
                <div class="cw-pills" role="tablist" aria-label="Greetings"></div>
                <span class="cw-grow-x"></span>
                <small class="cw-greet-tok"></small>
                <button type="button" class="cw-icon-btn cw-small" data-act="expand-greet" aria-label="Expand the editor" title="Expand the editor">${icon('fa-maximize')}</button>
                <button type="button" class="cw-icon-btn cw-small" data-act="greet-menu" aria-label="Greeting options" title="Greeting options">${icon('fa-ellipsis')}</button>
              </div>
              <div class="cw-greet-main cw-grow">${fieldHtml('firstmessage_textarea')}</div>
              <div class="cw-greet-alt cw-grow" hidden>
                <textarea id="cw_alt_greeting" class="cw-alt-text" aria-label="Alternate greeting" placeholder="An alternate first message. Swipe to it at the start of a chat."></textarea>
              </div>`;
        case 'note':
            return `${fieldHtml('depth_prompt_prompt')}
              <div class="cw-grid3">${fieldHtml('depth_prompt_depth')}${fieldHtml('depth_prompt_role')}</div>
              ${fieldHtml('talkativeness_slider')}`;
        case 'info':
            return `<div class="cw-grid2">${fieldHtml('creator_textarea')}${fieldHtml('character_version_textarea')}</div>${fieldHtml('creator_notes_textarea')}`;
        default:
            return sec.fields.map(fieldHtml).join('');
    }
}

function shellHtml() {
    const rows = SECTIONS.map(s => `
        <button type="button" class="cw-row cw-sec-row" data-sec="${s.id}">
          ${icon(s.icon)}<span class="cw-grow-x">${esc(s.label)}</span><span class="cw-hit" hidden></span><small data-count="${s.id}"></small>
        </button>`).join('');
    const panes = SECTIONS.map(s => `<section class="cw-pane" data-pane="${s.id}" hidden>${paneHtml(s)}</section>`).join('')
        + `<section class="cw-pane cw-gal" data-pane="pictures" hidden>
            <div class="cw-gal-tools">
              <button type="button" class="cw-btn cw-primary" data-act="gal-add">${icon('fa-plus')}<span>Add pictures</span></button>
              <button type="button" class="cw-btn" data-act="picture-upload">${icon('fa-crop-simple')}<span>Upload and crop</span></button>
              <button type="button" class="cw-btn" data-act="pic-center" title="Mark what the avatar is centered on">${icon('fa-crosshairs')}<span>Avatar center</span></button>
              <input type="file" class="cw-gal-file" accept="image/*" multiple hidden>
              <small class="cw-gal-folder"></small>
            </div>
            <div class="cw-gal-grid" aria-live="polite"></div>
            <p class="cw-hint cw-gal-drop">You can also drop image files here.</p>
          </section>`;
    return `
    <header class="cw-top">
      <button type="button" class="cw-icon-btn" data-act="back" aria-label="Back" title="Back">${icon('fa-arrow-left')}</button>
      <button type="button" class="cw-name" data-act="rename" title="Rename"></button>
      <span class="cw-name-slot"></span>
      <button type="button" class="cw-icon-btn cw-small cw-fav" data-act="fav" aria-label="Favourite" title="Favourite">${icon('fa-star')}</button>
      <span class="cw-ver"></span>
      <span class="cw-grow-x"></span>
      <span class="cw-status" aria-live="polite"></span>
      <button type="button" class="cw-btn cw-save" data-act="save" title="Save now (Ctrl+S)">${icon('fa-floppy-disk')}<span>Save</span></button>
      <label class="cw-find">${icon('fa-magnifying-glass')}<input type="search" placeholder="Find in this card" aria-label="Find in this card" autocomplete="off"><small class="cw-find-count"></small></label>
    </header>
    <div class="cw-body">
      <nav class="cw-side" aria-label="Character sections">
        <div class="cw-hero">
          <span class="cw-pic-wrap"><button type="button" class="cw-pic" data-act="pictures" aria-label="Pictures" title="Pictures">
            <img alt="" class="cw-pic-img"><span class="cw-pic-pen">${icon('fa-images')}</span>
          </button>
          <button type="button" class="cw-pic-step cw-pic-prev" data-act="pic-prev" aria-label="Previous picture" title="Previous picture" hidden>${icon('fa-chevron-left')}</button>
          <button type="button" class="cw-pic-step cw-pic-next" data-act="pic-next" aria-label="Next picture" title="Next picture" hidden>${icon('fa-chevron-right')}</button></span>
          <div class="cw-hero-text">
            <small class="cw-card-meta"></small>
            <button type="button" class="cw-btn cw-primary cw-openchat" data-act="openchat">${icon('fa-comment')}<span>Open chat</span></button>
          </div>
        </div>
        <h4 class="cw-section">The card</h4>
        ${rows}
        <h4 class="cw-section">Links</h4>
        <button type="button" class="cw-row cw-sec-row" data-sec="pictures">${icon('fa-images', 'cw-i2')}<span class="cw-grow-x">Pictures</span><span class="cw-hit" hidden></span><small data-count="pictures"></small></button>
        <button type="button" class="cw-row" data-act="lore">${icon('fa-earth-americas', 'cw-i2')}<span class="cw-grow-x">Lore books</span><small data-count="lore"></small></button>
        <button type="button" class="cw-row" data-act="chatlore">${icon('fa-passport', 'cw-i2')}<span class="cw-grow-x">Chat lore</span><small data-count="chatlore"></small></button>
        <button type="button" class="cw-row" data-act="personas">${icon('fa-face-smile', 'cw-i2')}<span class="cw-grow-x">Personas</span><small data-count="personas"></small></button>
        <div class="cw-divider"></div>
        <div class="cw-side-actions">
          <button type="button" class="cw-btn" data-act="export">${icon('fa-file-export')}<span>Export</span></button>
          <button type="button" class="cw-btn" data-act="dupe">${icon('fa-clone')}<span>Duplicate</span></button>
          <button type="button" class="cw-icon-btn" data-act="more" aria-label="More" title="More">${icon('fa-ellipsis')}</button>
        </div>
      </nav>
      <main class="cw-main">
        <div class="cw-head">
          <div class="cw-head-info">
            <span class="cw-crumb"></span>
            <h2 class="cw-title"></h2>
            <p class="cw-explain"></p>
            <div class="cw-chips"></div>
          </div>
          <div class="cw-stepper">
            <button type="button" class="cw-btn" data-act="prev">${icon('fa-chevron-left')}<span></span></button>
            <button type="button" class="cw-btn" data-act="next"><span></span>${icon('fa-chevron-right')}</button>
          </div>
        </div>
        <div class="cw-cols">
          <div class="cw-edit">${panes}</div>
          <aside class="cw-aside" aria-label="Card details">
            <section class="cw-box">
              <h4>Token budget</h4>
              <div class="cw-bar" role="img"></div>
              <div class="cw-kv"><span>Sent every message</span><b data-sum="every"></b></div>
              <div class="cw-kv"><span>Only at the start</span><b data-sum="start"></b></div>
            </section>
            <section class="cw-box cw-tags-box"><h4>Tags</h4><div class="cw-slot" data-slot="tags_div"></div></section>
            <section class="cw-box"><h4>Linked lore</h4><div class="cw-lore"></div></section>
          </aside>
        </div>
      </main>
    </div>`;
}

/* ------------------------------------------------------------------ open / close */

function move(el, slot) {
    if (!el || !slot) return;
    const ph = document.createComment(`cw:${el.id || 'el'}`);
    el.before(ph);
    S.moved.push([el, ph]);
    slot.append(el);
    el.classList.add('cw-native');
}

/** Make sure SillyTavern's form holds the current character (as clicking its name tab does). */
function fillForm() {
    const c = ctx();
    if (c.menuType === 'character_edit') return;
    S.internalClick = true;
    try { $('#rm_button_selected_ch').trigger('click'); } finally { S.internalClick = false; }
}

export async function openWorkspace(section, { create = false } = {}) {
    const c = ctx();
    if (S.open && (S.mode === 'create') !== create) closeWorkspace();
    if (S.open) { if (section) showSection(section); return; }
    if (!create) {
        if (c.groupId) { toastr.info('Open a single character to edit it.', 'Dossier'); return; }
        if (c.characterId === undefined || !c.characters[c.characterId]) { toastr.info('Pick a character first.', 'Dossier'); return; }
        fillForm();
    } else {
        // SillyTavern's own New button: its form switches to "create" and keeps any half-written draft
        S.internalClick = true;
        try { $('#rm_button_create').trigger('click'); } finally { S.internalClick = false; }
    }
    S.mode = create ? 'create' : 'edit';
    const form = $id('form_create');
    if (!form) { console.warn(LOG, 'no #form_create'); return; }

    S.open = true;
    S.chid = create ? undefined : ctx().characterId;
    S.avatar = create ? '' : cur()?.avatar ?? '';
    S.form = form;
    S.formHome = document.createComment('cw:form_create');
    form.before(S.formHome);

    S.root = document.createElement('div');
    S.root.className = create ? 'cw is-create' : 'cw';
    S.root.dataset.view = 'main';
    document.body.append(S.root);
    S.root.append(form);
    form.classList.add('cw-form');

    S.shell = document.createElement('div');
    S.shell.className = 'cw-shell';
    S.shell.innerHTML = shellHtml();
    form.append(S.shell);
    document.documentElement.classList.add('cw-open');

    for (const id of Object.keys(FIELDS)) move($id(id), S.shell.querySelector(`[data-slot="${id}"]`));
    move($id('tags_div'), S.shell.querySelector('[data-slot="tags_div"]'));
    const tagList = $id('tagList');
    colourStTags(tagList);
    if (tagList) { tagObserver = new MutationObserver(() => colourStTags(tagList)); tagObserver.observe(tagList, { childList: true }); }
    if (create) move($id('character_name_pole'), S.shell.querySelector('.cw-name-slot'));
    const ver = create ? null : $id('lrt-ver-editbar');
    if (ver) move(ver, S.shell.querySelector('.cw-ver'));

    wire();
    loadAlts();
    S.status = 'saved'; S.savedAt = 0;
    refreshAll();
    showSection(create ? (section || 'desc') : (section || settings.section || 'desc'));
    if (create) watchCreatePicture(); else loadGallery({ fresh: true });
    if (window.matchMedia('(max-width: 760px)').matches) S.root.dataset.view = section ? 'main' : 'list';
    recount();
}

export function closeWorkspace() {
    if (!S.open) return;
    flushAlternates();
    S.altRows = {};
    closeMenu();
    picObserver?.disconnect(); picObserver = null;
    tagObserver?.disconnect(); tagObserver = null;
    // put every borrowed element back, newest first
    for (const [el, ph] of S.moved.reverse()) {
        el.classList.remove('cw-native');
        if (ph.isConnected) ph.replaceWith(el); else el.remove();
    }
    S.moved = [];
    S.shell?.remove();
    if (S.form) {
        S.form.classList.remove('cw-form');
        if (S.formHome?.isConnected) S.formHome.replaceWith(S.form);
    }
    S.root?.remove();
    document.documentElement.classList.remove('cw-open');
    Object.assign(S, { open: false, mode: 'edit', root: null, shell: null, form: null, formHome: null, find: { term: '', hits: [], at: -1 } });
}

export const isOpen = () => S.open;

/* ------------------------------------------------------------------ rendering */

function q(sel) { return S.shell?.querySelector(sel); }
function qa(sel) { return S.shell ? [...S.shell.querySelectorAll(sel)] : []; }

function refreshAll() {
    if (!S.open) return;
    if (S.mode === 'create') { refreshCreate(); renderAlternates(); return; }
    const ch = cur();
    if (!ch) return;
    S.avatar = ch.avatar;
    q('.cw-name').textContent = ch.name;
    const img = q('.cw-pic-img');
    const full = `characters/${encodeURIComponent(ch.avatar)}?v=${S.picStamp}`;
    if (img.dataset.src !== full) {
        img.dataset.src = full;
        img.onerror = () => { img.onerror = null; img.src = ctx().getThumbnailUrl('avatar', ch.avatar); };
        img.src = full;
    }
    const fav = $id('favorite_button')?.classList.contains('fav_on') ?? !!ch.fav;
    q('.cw-fav').classList.toggle('is-on', fav);
    q('.cw-fav').setAttribute('aria-pressed', String(fav));
    renderMeta();
    renderAlternates();
    renderLinks();
    renderStatus();
    renderGreetBar();
    renderRange();
}

/** 3.5.0: each field's alternates, as tabs above its text box. */
function renderAlternates() {
    qa('.cw-alt-row').forEach(host => {
        const id = host.dataset.alts, key = ALT_BY_BOX[id];
        if (S.altRows[id]) { S.altRows[id].reload(); return; }
        const av = () => (S.mode === 'create' ? '' : S.avatar);   // asked each time: a rename changes it
        const getText = () => fieldVal(id);
        const setText = v => { const el = $id(id); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
        S.altRows[id] = new AltRow({
            key, host, getText, setText, wait: 400,
            css: { pill: 'cw-pill', on: 'is-on', add: 'cw-pill-add', tool: 'cw-icon-btn cw-small' },
            load: () => readAlternates(av(), key),
            save: v => storeAlternates(av(), key, v),
            focus: () => $id(id)?.focus({ preventScroll: true }),
            window: row => openAlternates({ key, avatar: av(), name: nameOf(), getText, setText, onChange: () => row.reload() }),
        });
    });
}
const flushAlternates = () => Promise.all(Object.values(S.altRows).map(r => r.flush()));

function renderMeta() {
    const ch = cur(); if (!ch) return;
    const total = Object.values(S.tokens).reduce((a, b) => a + b, 0);
    const last = Number(ch.date_last_chat) > 0 ? new Date(Number(ch.date_last_chat)) : null;
    const lastTxt = last ? last.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: last.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '';
    q('.cw-card-meta').innerHTML = `<span>${total ? `${total.toLocaleString()} tokens` : 'Counting tokens…'}</span>${lastTxt ? `<span>Last chat ${esc(lastTxt)}</span>` : ''}`;
}

function loreBooks() {
    const ch = cur();
    if (!ch) return { main: '', extra: [], chat: '' };
    const main = fieldVal('character_world') || ch.data?.extensions?.world || '';
    let extra = [];
    try { extra = world_info?.charLore?.find(e => e.name === getCharaFilename(ctx().characterId))?.extraBooks ?? []; } catch { /* old version */ }
    return { main, extra, chat: chat_metadata?.world_info || '' };
}

function personaCount() {
    const av = cur()?.avatar;
    return Object.values(power_user?.persona_descriptions || {}).filter(d => d?.connections?.some(x => x.type === 'character' && x.id === av)).length;
}

function renderLinks() {
    const { main, extra, chat } = loreBooks();
    const n = (main ? 1 : 0) + extra.length;
    q('[data-count="lore"]').textContent = n ? String(n) : 'none';
    q('[data-count="chatlore"]').textContent = chat ? '1' : 'none';
    const p = personaCount();
    q('[data-count="personas"]').textContent = p ? String(p) : 'none';
    const row = (name, kind) => `<button type="button" class="cw-lore-row" data-book="${esc(name)}">${icon('fa-book', kind === 'main' ? 'cw-acc' : '')}<span class="cw-grow-x cw-ellipsis">${esc(name)}</span><small>${kind}</small></button>`;
    const list = [main && row(main, 'main'), ...extra.map(b => row(b, 'extra')), chat && row(chat, 'chat')].filter(Boolean).join('');
    q('.cw-lore').innerHTML = `${list || '<p class="cw-hint">No lore linked to this character.</p>'}
        <div class="cw-lore-links">
          <button type="button" class="cw-link" data-act="lore">${list ? 'Change links…' : 'Link a lorebook…'}</button>
          ${window.Lorekeeper && list ? '<button type="button" class="cw-link" data-act="lorekeeper">Open in Lorekeeper</button>' : ''}
          ${window.Lorekeeper?.openLoreSets ? '<button type="button" class="cw-link" data-act="loresets">Lore Sets…</button>' : ''}
        </div>`;
}

function renderStatus() {
    const el = q('.cw-status'); if (!el) return;
    const t = S.savedAt ? new Date(S.savedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
    el.textContent = S.mode === 'create' ? (S.status === 'saving' ? 'Creating…' : 'Draft: not created yet')
        : S.status === 'dirty' ? 'Unsaved changes' : S.status === 'saving' ? 'Saving…' : (t ? `Saved ${t}` : 'All changes saved');
    el.classList.toggle('is-dirty', S.status === 'dirty');
}

function renderRange() {
    const el = q('[data-range="talkativeness_slider"]');
    if (el) el.textContent = `${Math.round(Number(fieldVal('talkativeness_slider') || 0.5) * 100)}%`;
}

function showSection(id) {
    if (!S.open) return;
    const sec = secById(id);
    S.section = sec.id;
    if (settings.section !== sec.id) { settings.section = sec.id; saveSettings(); }
    qa('.cw-pane').forEach(p => { p.hidden = p.dataset.pane !== sec.id; });
    qa('.cw-sec-row').forEach(r => {
        const on = r.dataset.sec === sec.id;
        r.classList.toggle('is-current', on);
        if (on) r.setAttribute('aria-current', 'page'); else r.removeAttribute('aria-current');
    });
    const i = SECTIONS.indexOf(sec);
    q('.cw-stepper').hidden = sec === PICTURES;
    q('.cw-crumb').innerHTML = sec === PICTURES ? `Links ${icon('fa-chevron-right')} Pictures` : `The card ${icon('fa-chevron-right')} ${i + 1} of ${SECTIONS.length}`;
    if (sec === PICTURES) loadGallery();
    q('.cw-title').textContent = sec.label;
    q('.cw-explain').textContent = sec.explain(nameOf());
    const prev = SECTIONS[i - 1], next = SECTIONS[i + 1];
    const pb = q('[data-act="prev"]'), nb = q('[data-act="next"]');
    pb.disabled = !prev; nb.disabled = !next;
    pb.querySelector('span').textContent = prev ? prev.short : 'Previous';
    nb.querySelector('span').textContent = next ? next.short : 'Next';
    renderChips();
    q('.cw-main').scrollTop = 0;
    if (S.root) S.root.dataset.view = 'main';
}

function renderChips() {
    const sec = secById(S.section);
    if (sec === PICTURES) {
        const n = (cachedPictures(S.avatar) ?? []).length;
        q('.cw-chips').innerHTML = [`${n} picture${n === 1 ? '' : 's'}`, 'Not sent'].map(c => `<span class="cw-chip">${esc(c)}</span>`).join('');
        return;
    }
    const tok = S.tokens[sec.id];
    const chips = [tok !== undefined ? `${tok.toLocaleString()} tokens` : null, sec.sent];
    if (sec.id === 'greet') chips.push(`${1 + S.alts.length} greeting${S.alts.length ? 's' : ''}`);
    q('.cw-chips').innerHTML = chips.filter(Boolean).map(c => `<span class="cw-chip">${esc(c)}</span>`).join('');
}

/* ------------------------------------------------------------------ greetings */

/** Where the alternate greetings live: the card, or SillyTavern's draft of a new character. */
function altsHome() {
    if (S.mode === 'create') { const d = ctx().createCharacterData; return d ? { get: () => d.alternate_greetings, set: v => { d.alternate_greetings = v; } } : null; }
    const ch = cur();
    return ch ? { get: () => ch.data?.alternate_greetings, set: v => { ch.data ??= {}; ch.data.alternate_greetings = v; } } : null;
}
function loadAlts() {
    const g = altsHome()?.get();
    S.alts = Array.isArray(g) ? [...g] : [];
    if (S.greet > S.alts.length) S.greet = 0;
}
function writeAlts() {
    altsHome()?.set([...S.alts]);
}
function altsChanged() {
    writeAlts();
    markDirty();
    if (S.mode !== 'create') saveCharacterDebounced();
    renderGreetBar();
    recount();
}

function renderGreetBar() {
    const pills = q('.cw-pills'); if (!pills) return;
    const items = [['Main greeting', 0], ...S.alts.map((_, i) => [`Alternate ${i + 1}`, i + 1])];
    pills.innerHTML = items.map(([label, n]) => `<button type="button" role="tab" class="cw-pill${n === S.greet ? ' is-on' : ''}" aria-selected="${n === S.greet}" data-greet="${n}">${esc(label)}</button>`).join('')
        + '<button type="button" class="cw-pill cw-pill-add" data-act="greet-add">+ Greeting</button>';
    const main = q('.cw-greet-main'), alt = q('.cw-greet-alt'), ta = q('#cw_alt_greeting');
    main.hidden = S.greet !== 0;
    alt.hidden = S.greet === 0;
    if (S.greet > 0 && document.activeElement !== ta) ta.value = S.alts[S.greet - 1] ?? '';
    countText(S.greet === 0 ? fieldVal('firstmessage_textarea') : (S.alts[S.greet - 1] ?? '')).then(n => { const el = q('.cw-greet-tok'); if (el) el.textContent = `${n.toLocaleString()} tokens`; });
    if (S.section === 'greet') renderChips();
}

function selectGreeting(n) {
    S.greet = Math.max(0, Math.min(n, S.alts.length));
    renderGreetBar();
    (S.greet === 0 ? $id('firstmessage_textarea') : q('#cw_alt_greeting'))?.focus({ preventScroll: true });
}

function greetMenu(anchor) {
    const n = S.greet;
    const items = [];
    if (n > 0) {
        items.push({ label: 'Make this the main greeting', icon: 'fa-arrow-up-wide-short', run: () => {
            const fm = $id('firstmessage_textarea');
            const t = fm.value; fm.value = S.alts[n - 1]; S.alts[n - 1] = t;
            fm.dispatchEvent(new Event('input', { bubbles: true }));
            altsChanged(); selectGreeting(0);
        } });
        if (n > 1) items.push({ label: 'Move left', icon: 'fa-arrow-left', run: () => { [S.alts[n - 2], S.alts[n - 1]] = [S.alts[n - 1], S.alts[n - 2]]; S.greet = n - 1; altsChanged(); } });
        if (n < S.alts.length) items.push({ label: 'Move right', icon: 'fa-arrow-right', run: () => { [S.alts[n], S.alts[n - 1]] = [S.alts[n - 1], S.alts[n]]; S.greet = n + 1; altsChanged(); } });
        items.push({ label: 'Duplicate', icon: 'fa-clone', run: () => { S.alts.splice(n, 0, S.alts[n - 1]); S.greet = n + 1; altsChanged(); } });
        items.push({ sep: true });
        items.push({ label: 'Delete this greeting', icon: 'fa-trash-can', danger: true, run: async () => {
            const ok = await ctx().callGenericPopup(`Delete Alternate ${n}?`, ctx().POPUP_TYPE.CONFIRM);
            if (!ok) return;
            S.alts.splice(n - 1, 1); S.greet = Math.min(n, S.alts.length); if (S.greet > S.alts.length) S.greet = S.alts.length; altsChanged();
        } });
    } else {
        items.push({ label: 'Copy to a new alternate', icon: 'fa-clone', run: () => { S.alts.push(fieldVal('firstmessage_textarea')); S.greet = S.alts.length; altsChanged(); } });
    }
    openMenu(anchor, items);
}

/* ------------------------------------------------------------------ tokens */

async function countText(text) {
    if (!text) return 0;
    try { return await ctx().getTokenCountAsync(text); } catch { return Math.ceil(text.length / 4); }
}

let recountTimer = 0;
function recount() {
    clearTimeout(recountTimer);
    recountTimer = setTimeout(doRecount, 450);
}
async function doRecount() {
    if (!S.open) return;
    const t = {};
    t.desc = await countText(fieldVal('description_textarea'));
    t.greet = await countText([fieldVal('firstmessage_textarea'), ...S.alts].join('\n'));
    t.greetMain = await countText(fieldVal('firstmessage_textarea'));
    t.persona = await countText(fieldVal('personality_textarea') + '\n' + fieldVal('scenario_pole'));
    t.examples = await countText(fieldVal('mes_example_textarea'));
    t.note = await countText(fieldVal('depth_prompt_prompt'));
    t.prompts = await countText(fieldVal('system_prompt_textarea') + '\n' + fieldVal('post_history_instructions_textarea'));
    t.info = await countText(fieldVal('creator_notes_textarea'));
    const per = {};
    for (const id of TEXT_FIELDS) per[id] = await countText(fieldVal(id));
    if (!S.open) return;
    S.tokens = { desc: t.desc, greet: t.greet, persona: t.persona, examples: t.examples, note: t.note, prompts: t.prompts, info: t.info };

    for (const s of SECTIONS) {
        const el = q(`[data-count="${s.id}"]`);
        if (!el) continue;
        const v = S.tokens[s.id] ?? 0;
        el.textContent = s.id === 'greet' ? `${v.toLocaleString()} · ${1 + S.alts.length}` : (v ? v.toLocaleString() : 'empty');
        el.closest('.cw-row')?.classList.toggle('is-empty', !v);
    }
    for (const [id, v] of Object.entries(per)) { const el = q(`[data-tok="${id}"]`); if (el) el.textContent = `${v.toLocaleString()} tokens`; }

    const every = t.desc + t.persona + t.examples + t.note + t.prompts;
    q('[data-sum="every"]').textContent = every.toLocaleString();
    q('[data-sum="start"]').textContent = t.greetMain.toLocaleString();
    const parts = [['desc', t.desc], ['persona', t.persona], ['examples', t.examples], ['note', t.note], ['prompts', t.prompts], ['greet', t.greetMain]];
    const sum = parts.reduce((a, [, v]) => a + v, 0) || 1;
    const bar = q('.cw-bar');
    bar.innerHTML = parts.filter(([, v]) => v).map(([k, v]) => `<span class="cw-seg cw-seg-${k}" style="flex-grow:${v}" title="${esc(secById(k).label)}: ${v.toLocaleString()}"></span>`).join('');
    bar.setAttribute('aria-label', parts.map(([k, v]) => `${secById(k).label} ${v}`).join(', '));
    renderMeta();
    renderChips();
    renderGreetBar();
    if (S.mode === 'create') refreshCreate();
    void sum;
}

/* ------------------------------------------------------------------ find */

function findAll(term) {
    const hits = [];
    if (!term) return hits;
    const needle = term.toLowerCase();
    const scan = (sec, key, text) => {
        const hay = String(text || '').toLowerCase();
        let i = hay.indexOf(needle);
        while (i !== -1) { hits.push({ sec, key, i }); i = hay.indexOf(needle, i + needle.length); }
    };
    for (const s of SECTIONS) {
        for (const id of s.fields) if (TEXT_FIELDS.includes(id)) scan(s.id, id, fieldVal(id));
        if (s.id === 'greet') S.alts.forEach((a, n) => scan('greet', `alt:${n + 1}`, a));
    }
    return hits;
}
function runFind(term) {
    S.find = { term, hits: findAll(term), at: -1 };
    const by = {};
    for (const h of S.find.hits) by[h.sec] = (by[h.sec] || 0) + 1;
    qa('.cw-sec-row').forEach(r => {
        const n = by[r.dataset.sec] || 0, b = r.querySelector('.cw-hit');
        b.hidden = !n; b.textContent = n ? String(n) : '';
    });
    q('.cw-find-count').textContent = term ? (S.find.hits.length ? `${S.find.hits.length}` : 'none') : '';
}
function findNext(back = false) {
    const f = S.find;
    if (!f.hits.length) return;
    f.at = (f.at + (back ? -1 : 1) + f.hits.length) % f.hits.length;
    const h = f.hits[f.at];
    showSection(h.sec);
    let el;
    if (h.key.startsWith('alt:')) { selectGreeting(Number(h.key.slice(4))); el = q('#cw_alt_greeting'); }
    else { if (h.sec === 'greet') selectGreeting(0); el = $id(h.key); }
    if (!el) return;
    el.focus();
    el.setSelectionRange?.(h.i, h.i + f.term.length);
    q('.cw-find-count').textContent = `${f.at + 1} of ${f.hits.length}`;
}

/* ------------------------------------------------------------------ menus */

let menuEl = null;
function closeMenu() { menuEl?.remove(); menuEl = null; }
function openMenu(anchor, items) {
    closeMenu();
    menuEl = document.createElement('div');
    menuEl.className = 'cw-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML = items.map((it, i) => it.sep ? '<div class="cw-menu-sep"></div>'
        : `<button type="button" role="menuitem" class="cw-menu-item${it.danger ? ' cw-danger' : ''}" data-i="${i}">${icon(it.icon || 'fa-circle')}<span>${esc(it.label)}</span></button>`).join('');
    S.root.append(menuEl);
    const r = anchor.getBoundingClientRect();
    const w = Math.min(300, window.innerWidth - 16);
    menuEl.style.width = `${w}px`;
    let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    menuEl.style.left = `${left}px`;
    const h = menuEl.offsetHeight;
    const top = r.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, r.top - 6 - h) : r.bottom + 6;
    menuEl.style.top = `${top}px`;
    menuEl.addEventListener('click', e => {
        const b = e.target.closest('[data-i]'); if (!b) return;
        const it = items[Number(b.dataset.i)];
        closeMenu();
        Promise.resolve(it.run?.()).catch(err => console.error(LOG, err));
    });
    menuEl.querySelector('button')?.focus();
}

/** Run one of the actions in SillyTavern's "More..." dropdown by the id of its option. */
function stMore(optionId) {
    const sel = $id('char-management-dropdown');
    const opt = $id(optionId);
    if (!sel || !opt) { toastr.warning('That action is not available in this version of SillyTavern.'); return; }
    opt.selected = true;
    $(sel).trigger('change');
}

function moreMenu(anchor) {
    openMenu(anchor, [
        { label: 'Pictures', icon: 'fa-images', run: () => showSection('pictures') },
        { label: 'Upload and crop a new picture', icon: 'fa-crop-simple', run: () => pickPicture() },
        { label: 'Avatar center…', icon: 'fa-crosshairs', run: () => markCenter() },
        { label: 'Rename', icon: 'fa-user-pen', run: () => stMore('renameCharButton') },
        { label: 'Link lorebooks', icon: 'fa-earth-americas', run: () => stMore('set_character_world') },
        { label: 'Import card lore', icon: 'fa-file-import', run: () => stMore('import_character_info') },
        { label: 'Character settings overrides', icon: 'fa-sliders', run: () => stMore('set_chat_character_settings') },
        { label: 'Convert to persona', icon: 'fa-user-tie', run: () => stMore('convert_to_persona') },
        { label: 'Link to source', icon: 'fa-link', run: () => stMore('character_source') },
        { label: 'Replace / update', icon: 'fa-arrows-rotate', run: () => stMore('replace_update') },
        { label: 'Import tags', icon: 'fa-tags', run: () => stMore('import_tags') },
        { label: 'Set / unset as welcome page assistant', icon: 'fa-house', run: () => stMore('set_as_assistant') },
        { sep: true },
        { label: 'Library (closes this chat)', icon: 'fa-book-open', run: () => goToLibrary() },
        { label: "SillyTavern's own panel", icon: 'fa-table-columns', run: () => openDrawer('edit') },
        { label: 'Delete character', icon: 'fa-skull', danger: true, run: () => $('#delete_button').trigger('click') },
    ]);
}

function exportMenu(anchor) {
    openMenu(anchor, [
        { label: 'PNG card', icon: 'fa-image', run: () => $('.export_format[data-format="png"]').trigger('click') },
        { label: 'JSON file', icon: 'fa-file-code', run: () => $('.export_format[data-format="json"]').trigger('click') },
    ]);
}

function pickPicture() { $id('add_avatar_button')?.click(); }

/** A bigger editor in a pop-up, typing straight into the borrowed field. */
async function expandEditor(el, title) {
    if (!el) return;
    const c = ctx();
    const ta = document.createElement('textarea');
    ta.className = 'cw-expand-text text_pole';
    ta.value = el.value;
    ta.addEventListener('input', () => {
        el.value = ta.value;
        S.expanding = true;   // typed by the user, so the lit alternate follows
        try { el.dispatchEvent(new Event('input', { bubbles: true })); } finally { S.expanding = false; }
    });
    const wrap = document.createElement('div');
    wrap.className = 'cw-expand';
    wrap.innerHTML = `<h3>${esc(title)}</h3>`;
    wrap.append(ta);
    const p = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: 'Done', allowVerticalScrolling: false });
    const done = p.show();
    setTimeout(() => ta.focus(), 50);
    await done;
}

/* ------------------------------------------------------------------ pictures */

let galBusy = false;

async function loadGallery({ fresh = false } = {}) {
    const ch = cur(); if (!ch || !S.open) return;
    try { await listPictures(ch, { fresh }); } catch (e) { console.warn(LOG, e); }
    renderGallery();
}

function renderGallery() {
    if (!S.open) return;
    const ch = cur(); if (!ch) return;
    const files = cachedPictures(ch.avatar) ?? [];
    const rec = recordFor(ch.avatar);
    const count = q('[data-count="pictures"]');
    if (count) count.textContent = files.length ? String(files.length) : 'none';
    qa('.cw-pic-step').forEach(b => { b.hidden = files.length < 2; });
    const folder = q('.cw-gal-folder');
    if (folder) folder.textContent = `Folder: user/images/${folderFor(ch)}`;
    const grid = q('.cw-gal-grid'); if (!grid) return;
    grid.classList.toggle('is-busy', galBusy);
    if (!files.length) {
        grid.innerHTML = `<div class="cw-gal-empty">${icon('fa-images')}<p>No pictures yet. Add some, and click one to make it the character's picture. The picture the card has now is kept here as "Original" the first time you change it.</p></div>`;
    } else {
        grid.innerHTML = files.map((f, i) => {
            const isCur = rec.current === f, isOrig = rec.original === f;
            return `<div class="cw-tile${isCur ? ' is-current' : ''}" data-file="${esc(f)}">
              <button type="button" class="cw-tile-img" data-act="gal-use" data-file="${esc(f)}" aria-label="Use picture ${i + 1} as the character's picture" title="${isCur ? 'In use' : 'Use as the picture'}">
                <img src="${esc(imageUrl(ch, f))}" alt="" loading="lazy" decoding="async">
              </button>
              <span class="cw-badges">${isCur ? '<span class="cw-badge cw-badge-on">In use</span>' : ''}${isOrig ? '<span class="cw-badge">Original</span>' : ''}</span>
              <span class="cw-tile-tools">
                <button type="button" class="cw-tile-btn" data-act="gal-view" data-file="${esc(f)}" aria-label="View larger" title="View larger">${icon('fa-magnifying-glass-plus')}</button>
                <button type="button" class="cw-tile-btn" data-act="gal-menu" data-file="${esc(f)}" aria-label="Picture options" title="Picture options">${icon('fa-ellipsis')}</button>
              </span>
            </div>`;
        }).join('');
    }
    if (S.section === 'pictures') renderChips();
}

async function galleryJob(label, fn) {
    if (galBusy) return;
    galBusy = true; renderGallery();
    const el = q('.cw-status'); if (el) { el.textContent = label; el.classList.remove('is-dirty'); }
    try { await fn(); }
    catch (e) { console.error(LOG, e); toastr.error(String(e?.message || e), 'Pictures'); }
    finally { galBusy = false; await loadGallery({ fresh: true }); renderStatus(); }
}

/** Unsaved edits go to disk first: changing the picture rewrites the card file from what is saved. */
async function flushPendingSave() {
    if (S.status === 'dirty') await saveNow();
}

function useGalleryPicture(file) {
    const ch = cur(); if (!ch || !file) return;
    if (recordFor(ch.avatar).current === file) return;
    return galleryJob('Changing picture…', async () => {
        await usePicture(ch, file, { beforeSave: flushPendingSave });
        S.picStamp = Date.now();
        refreshAll();
    });
}

function stepPicture(by) {
    const ch = cur(); if (!ch) return;
    const next = neighbour(ch, by);
    if (next) return useGalleryPicture(next);
}

async function addFiles(files) {
    const ch = cur(); if (!ch) return;
    const list = [...files].filter(f => (f.type || '').startsWith('image/'));
    if (!list.length) return;
    return galleryJob(`Adding ${list.length} picture${list.length === 1 ? '' : 's'}…`, () => addPictures(ch, list));
}

/** 2.9.0: mark what the avatar is centered on (the picture in use). */
async function markCenter() {
    const ch = cur(); if (!ch) return;
    try { if (await editFocus('c', ch.avatar, { file: recordFor(ch.avatar).current })) toastr.success('Avatar center saved', 'Pictures'); }
    catch (e) { console.error(LOG, e); toastr.error(String(e?.message || e), 'Pictures'); }
}
function galleryMenu(anchor, file) {
    const ch = cur(); if (!ch) return;
    const order = cachedPictures(ch.avatar) ?? [];
    const i = order.indexOf(file);
    const rec = recordFor(ch.avatar);
    const items = [];
    if (rec.current !== file) items.push({ label: 'Use as the picture', icon: 'fa-check', run: () => useGalleryPicture(file) });
    items.push({ label: 'Crop and use…', icon: 'fa-crop-simple', run: () => galleryJob('Opening the crop…', () => cropAndUse(ch, file, { beforeSave: flushPendingSave })) });
    if (rec.current === file) items.push({ label: 'Avatar center…', icon: 'fa-crosshairs', run: () => markCenter() });
    items.push({ label: 'View larger', icon: 'fa-magnifying-glass-plus', run: () => viewPicture(file) });
    if (i > 0) items.push({ label: 'Move earlier', icon: 'fa-arrow-left', run: () => { movePicture(ch, file, -1); renderGallery(); } });
    if (i >= 0 && i < order.length - 1) items.push({ label: 'Move later', icon: 'fa-arrow-right', run: () => { movePicture(ch, file, 1); renderGallery(); } });
    items.push({ sep: true });
    items.push({ label: 'Delete from the gallery', icon: 'fa-trash-can', danger: true, run: async () => {
        const extra = rec.original === file ? '<p>This is the picture the card had before the gallery was used.</p>' : '';
        const ok = await ctx().callGenericPopup(`<h3>Delete this picture?</h3>${extra}<p>It is removed from the gallery folder. The card's picture stays as it is.</p>`, ctx().POPUP_TYPE.CONFIRM);
        if (ok) await galleryJob('Deleting…', () => deletePicture(ch, file));
    } });
    openMenu(anchor, items);
}

/** A large view of the gallery, stepping through the pictures, with "Use this picture". */
async function viewPicture(file) {
    const ch = cur(); if (!ch) return;
    const c = ctx();
    const order = cachedPictures(ch.avatar) ?? [];
    let i = Math.max(0, order.indexOf(file));
    const wrap = document.createElement('div');
    wrap.className = 'cw-viewer';
    wrap.innerHTML = `
      <div class="cw-viewer-stage">
        <button type="button" class="cw-viewer-step" data-v="-1" aria-label="Previous">${icon('fa-chevron-left')}</button>
        <img alt="">
        <button type="button" class="cw-viewer-step" data-v="1" aria-label="Next">${icon('fa-chevron-right')}</button>
      </div>
      <div class="cw-viewer-bar"><small class="cw-viewer-n"></small><span class="cw-viewer-tag"></span>
        <button type="button" class="menu_button cw-viewer-use">Use this picture</button></div>`;
    const img = wrap.querySelector('img');
    let popup;
    const show = () => {
        const f = order[i];
        img.src = imageUrl(ch, f);
        wrap.querySelector('.cw-viewer-n').textContent = `${i + 1} of ${order.length}`;
        const rec = recordFor(ch.avatar);
        wrap.querySelector('.cw-viewer-tag').textContent = rec.current === f ? 'In use' : rec.original === f ? 'Original' : '';
        wrap.querySelector('.cw-viewer-use').disabled = rec.current === f;
        wrap.querySelectorAll('.cw-viewer-step').forEach(b => { b.hidden = order.length < 2; });
    };
    wrap.addEventListener('click', e => {
        const st = e.target.closest('[data-v]');
        if (st) { i = (i + Number(st.dataset.v) + order.length) % order.length; show(); return; }
        if (e.target.closest('.cw-viewer-use')) { const f = order[i]; popup?.complete(c.POPUP_RESULT.AFFIRMATIVE); useGalleryPicture(f); }
    });
    wrap.addEventListener('keydown', e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); i = (i + (e.key === 'ArrowRight' ? 1 : -1) + order.length) % order.length; show(); }
    });
    show();
    popup = new c.Popup(wrap, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: 'Close', allowVerticalScrolling: false });
    await popup.show();
}

/* ------------------------------------------------------------------ a new character (2.0.0) */

let picObserver = null;
let tagObserver = null;

/** The picture SillyTavern shows for the draft (after its crop pop-up), mirrored into the hero. */
function watchCreatePicture() {
    const prev = $id('avatar_load_preview');
    const sync = () => { const img = q('.cw-pic-img'); if (img && prev?.src) img.src = prev.src; };
    sync();
    if (prev) { picObserver = new MutationObserver(sync); picObserver.observe(prev, { attributes: true, attributeFilter: ['src'] }); }
}

function refreshCreate() {
    const n = fieldVal('character_name_pole').trim();
    q('.cw-name').textContent = n || 'New character';
    q('.cw-card-meta').innerHTML = `<span>New character</span><span>${S.tokens ? Object.values(S.tokens).reduce((a, b) => a + b, 0).toLocaleString() + ' tokens' : ''}</span>`;
    const oc = q('.cw-openchat span'); if (oc) oc.textContent = 'Create character';
    const sv = q('.cw-save span'); if (sv) sv.textContent = 'Create';
    renderStatus();
    renderGreetBar();
    renderRange();
}

/** Create the card with SillyTavern's own save, then open it here (and its first chat, as SillyTavern does). */
async function createNow() {
    const name = fieldVal('character_name_pole').trim();
    if (!name) { toastr.warning('Give the character a name first.', 'New character'); $id('character_name_pole')?.focus(); return; }
    const before = new Set(ctx().characters.map(c => c.avatar));
    S.status = 'saving'; renderStatus();
    writeAlts();
    await flushAlternates();
    cancelDebounce(saveCharacterDebounced);
    try { await createOrEditCharacter(); }
    catch (e) { console.error(LOG, e); }
    const made = ctx().characters.find(c => !before.has(c.avatar));
    if (!made) { S.status = 'dirty'; renderStatus(); return; }   // SillyTavern said why (no name, busy generating…)
    closeWorkspace();
    const idx = ctx().characters.findIndex(c => c.avatar === made.avatar);
    await ctx().selectCharacterById(idx);
    await openWorkspace('desc');
    toastr.success(`${made.name} was created.`, 'New character');
}

export function createCharacter() { return openWorkspace(undefined, { create: true }); }

/** Close the chat, so the Library (which shows when no chat is open) comes back. */
function goToLibrary() {
    closeWorkspace();
    if (!libRaw().on) { openDrawer('characters'); return; }
    $('#option_close_chat').trigger('click');
    setTimeout(() => { updateLibrary(); document.querySelector('.lrt-lib [data-lib="q"]')?.focus(); }, 400);
}

/* ------------------------------------------------------------------ actions */

function markDirty() {
    if (S.status !== 'dirty') { S.status = 'dirty'; renderStatus(); }
}

async function saveNow() {
    if (!S.open) return;
    if (S.mode === 'create') return createNow();
    S.status = 'saving'; renderStatus();
    writeAlts();
    await flushAlternates();
    cancelDebounce(saveCharacterDebounced);
    try {
        await createOrEditCharacter();
        S.status = 'saved'; S.savedAt = Date.now();
    } catch (e) {
        console.error(LOG, e);
        S.status = 'dirty';
        toastr.error('The card could not be saved.', 'Dossier');
    }
    renderStatus();
}

/** Close the workspace and open SillyTavern's right-hand drawer, on the character list or the classic edit panel. */
function openDrawer(which) {
    closeWorkspace();
    const panel = $id('right-nav-panel');
    if (!panel?.classList.contains('openDrawer')) $id('rightNavDrawerIcon')?.click();   // a script click, so not taken over
    S.internalClick = true;
    try { $(which === 'characters' ? '#rm_button_characters' : '#rm_button_selected_ch').trigger('click'); } finally { S.internalClick = false; }
}

function openChat() {
    closeWorkspace();
    const panel = $id('right-nav-panel');
    if (panel?.classList.contains('openDrawer') && !panel.classList.contains('pinnedOpen')) $id('rightNavDrawerIcon')?.click();
}

async function act(name, btn) {
    switch (name) {
        case 'back':
            if (window.matchMedia('(max-width: 760px)').matches && S.root.dataset.view === 'main') { S.root.dataset.view = 'list'; return; }
            closeWorkspace(); return;
        case 'save': return saveNow();
        case 'openchat': return S.mode === 'create' ? createNow() : openChat();
        case 'rename': return stMore('renameCharButton');
        case 'picture': return pickPicture();
        case 'library': return goToLibrary();
        case 'picture-upload': return pickPicture();
        case 'pictures': if (S.mode === 'create') return pickPicture(); return showSection('pictures');
        case 'pic-prev': case 'pic-next': return stepPicture(name === 'pic-next' ? 1 : -1);
        case 'pic-center': return markCenter();
        case 'gal-add': q('.cw-gal-file')?.click(); return;
        case 'gal-use': return useGalleryPicture(btn.dataset.file);
        case 'gal-view': return viewPicture(btn.dataset.file);
        case 'gal-menu': return galleryMenu(btn, btn.dataset.file);
        case 'fav':
            $('#favorite_button').trigger('click');
            setTimeout(refreshAll, 50);
            return;
        case 'prev': { const i = SECTIONS.findIndex(s => s.id === S.section); if (i > 0) showSection(SECTIONS[i - 1].id); return; }
        case 'next': { const i = SECTIONS.findIndex(s => s.id === S.section); if (i < SECTIONS.length - 1) showSection(SECTIONS[i + 1].id); return; }
        case 'lore': return stMore('set_character_world');
        case 'lorekeeper': { const b = loreBooks(); const name = b.main || b.extra[0] || b.chat; if (name) window.Lorekeeper?.openWorkspace?.(name); return; }
        case 'loresets': {
            // 2.5.0: Lorekeeper's Lore Sets window. It works on the open card, so the links are redrawn when it closes.
            try { await window.Lorekeeper?.openLoreSets?.(); } catch (e) { console.error(LOG, e); }
            if (S.open) renderLinks();
            return;
        }
        case 'chatlore': return assignLorebookToChat({ shiftKey: true, altKey: false });
        case 'personas': return $('#char_connections_button').trigger('click');
        case 'export': return exportMenu(btn);
        case 'dupe': return $('#dupe_button').trigger('click');
        case 'more': return moreMenu(btn);
        case 'expand': return expandEditor($id(btn.dataset.for), FIELDS[btn.dataset.for]?.label ?? 'Edit');
        case 'expand-greet': {
            if (S.greet === 0) return expandEditor($id('firstmessage_textarea'), 'Main greeting');
            return expandEditor(q('#cw_alt_greeting'), `Alternate ${S.greet}`);
        }
        case 'greet-menu': return greetMenu(btn);
        case 'greet-add': S.alts.push(''); S.greet = S.alts.length; altsChanged(); q('#cw_alt_greeting')?.focus(); return;
    }
}

function wire() {
    const sh = S.shell;
    sh.addEventListener('click', e => {
        const t = e.target instanceof Element ? e.target : null;
        if (!t) return;
        const sec = t.closest('[data-sec]');
        if (sec) { showSection(sec.dataset.sec); return; }
        const g = t.closest('[data-greet]');
        if (g) { selectGreeting(Number(g.dataset.greet)); return; }
        const book = t.closest('[data-book]');
        if (book) {
            const name = book.dataset.book;
            if (window.Lorekeeper?.openWorkspace) window.Lorekeeper.openWorkspace(name);
            else openWorldInfoEditor(name);
            return;
        }
        const b = t.closest('[data-act]');
        if (b && sh.contains(b)) { e.preventDefault(); act(b.dataset.act, b).catch?.(err => console.error(LOG, err)); }
    });
    // every edit in the workspace (SillyTavern's own fields included) bubbles up to here
    sh.addEventListener('input', e => {
        const t = e.target;
        if (t?.id === 'cw_alt_greeting') {
            if (S.greet > 0) { S.alts[S.greet - 1] = t.value; writeAlts(); if (S.mode !== 'create') saveCharacterDebounced(); }
        }
        if (t?.closest?.('.cw-find')) { runFind(t.value.trim()); return; }
        if (t?.classList?.contains('cw-gal-file')) return;
        if (ALT_BY_BOX[t?.id]) S.altRows[t.id]?.input(e.isTrusted || S.expanding);
        markDirty();
        if (t?.id === 'talkativeness_slider') renderRange();
        recount();
        if (S.find.term) runFind(S.find.term);
    });
    q('.cw-gal-file').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; addFiles(files); });
    const gal = q('.cw-gal');
    gal.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); gal.classList.add('is-drop'); } });
    gal.addEventListener('dragleave', e => { if (!gal.contains(e.relatedTarget)) gal.classList.remove('is-drop'); });
    gal.addEventListener('drop', e => { e.preventDefault(); gal.classList.remove('is-drop'); addFiles(e.dataTransfer?.files || []); });
    q('.cw-find input').addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); findNext(e.shiftKey); }
        if (e.key === 'Escape') { e.stopPropagation(); e.target.value = ''; runFind(''); }
    });
}

/* ------------------------------------------------------------------ SillyTavern hooks */

function onCharacterEdited() {
    if (!S.open || S.mode === 'create') return;
    const ch = cur();
    if (!ch || ch.avatar !== S.avatar && ctx().characterId !== S.chid) return;
    // a version switch or SillyTavern's own popup can change the greetings; keep what is being typed
    const typing = document.activeElement === q('#cw_alt_greeting') && S.greet > 0;
    const typed = typing ? S.alts[S.greet - 1] : null;
    loadAlts();
    if (typing) { S.alts[S.greet - 1] = typed; writeAlts(); }
    if (S.status !== 'saving') { S.status = 'saved'; S.savedAt = Date.now(); }
    S.picStamp = Date.now();
    if (settlePendingCrop(ch)) renderGallery();
    refreshAll();
    recount();
}

function onChatChanged() {
    if (!S.open || S.mode === 'create') return;
    const c = ctx();
    if (c.groupId || c.characterId === undefined || String(c.characterId) !== String(S.chid)) closeWorkspace();
    else refreshAll();
}

function hookEntryPoints() {
    // 1. the character's name tab at the top of SillyTavern's character panel
    document.addEventListener('click', ev => {
        if (S.internalClick || !settings.takeover || ev.altKey) return;
        const t = ev.target instanceof Element && ev.target.closest('#rm_button_selected_ch');
        if (!t) return;
        const c = ctx();
        if (c.groupId || c.characterId === undefined) return;
        // SillyTavern fills its form first; the workspace opens straight after
        setTimeout(() => openWorkspace(), 0);
    }, true);

    // 1b. the Character Management button in the top bar. Only real clicks: SillyTavern clicks it from code to
    // reopen a pinned drawer at start-up, and that must still work. With no single character chosen (or Alt held),
    // the button opens the drawer as usual, so the character list stays reachable.
    document.addEventListener('click', ev => {
        if (!settings.topButton || !ev.isTrusted || ev.altKey || S.open) return;
        const t = ev.target instanceof Element && ev.target.closest('#unimportantYes, #rightNavHolder > .drawer-toggle');
        if (!t) return;
        if ($id('right-nav-panel')?.classList.contains('openDrawer')) return;   // let it close the drawer
        const c = ctx();
        if (c.groupId) return;
        const noChar = c.characterId === undefined || !c.characters[c.characterId];
        // 3.1.0: the Personas page (over the Library, or in its place) gives way to the characters. Before, it has
        // the Library's class too, so the button only focused the persona search and seemed to do nothing.
        if (noChar && (personaPageOpen() || libRaw().kind === 'personas')) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            if (libRaw().kind === 'personas') setLibRaw({ kind: 'chars' });
            closePersonaPage();
            updateLibrary({ rebuild: true });
            setTimeout(() => document.querySelector('#lrt-lib [data-lib="q"]')?.focus(), 300);
            return;
        }
        if (personaPageOpen()) closePersonaPage();   // from a chat: the persona overlay shouldn't sit over the editor
        if (noChar) {
            // 2.0.0: no character chosen: the Library, if it's showing (it is whenever no chat is open)
            const lib = document.getElementById('lrt-lib');
            if (!lib) return;
            ev.preventDefault();
            ev.stopImmediatePropagation();
            lib.querySelector('[data-lib="q"]')?.focus();
            return;
        }
        ev.preventDefault();
        ev.stopImmediatePropagation();
        openWorkspace();
    }, true);

    // 2. the Library's Edit button calls window.CharacterWorkspace.open() directly (2.0.0, lib/libactions.js)

    // 1c. 2.2.0: the Persona Management button opens the Personas page (Alt: SillyTavern's own drawer)
    document.addEventListener('click', ev => {
        if (settings.personaButton === false || !ev.isTrusted || ev.altKey) return;
        const t = ev.target instanceof Element && ev.target.closest('#persona-management-button > .drawer-toggle');
        if (!t) return;
        if ($id('PersonaManagement')?.classList.contains('openDrawer')) return;   // let it close the drawer
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (isEditorOpen()) return;
        openPersonaLibrary();
    }, true);

    // 3. a button in SillyTavern's own panel
    const row = document.querySelector('#avatar_controls .form_create_bottom_buttons_block');
    if (row && !$id('cw_open_button')) {
        const b = document.createElement('div');
        b.id = 'cw_open_button';
        b.className = 'menu_button fa-solid fa-pen-ruler';
        b.title = 'Open in Dossier';
        b.addEventListener('click', () => openWorkspace());
        row.prepend(b);
    }

    // 4. the wand menu
    const menu = $id('extensionsMenu');
    if (menu && !$id('cw_menu_item')) {
        const it = document.createElement('div');
        it.id = 'cw_menu_item';
        it.className = 'list-group-item flex-container flexGap5 interactable';
        it.tabIndex = 0;
        it.innerHTML = '<div class="fa-solid fa-pen-ruler extensionsMenuExtensionButton"></div><span>Dossier</span>';
        it.addEventListener('click', () => openWorkspace());
        menu.append(it);
    }
    if (menu && !$id('cwsl_menu_item')) {
        const it = document.createElement('div');
        it.id = 'cwsl_menu_item';
        it.className = 'list-group-item flex-container flexGap5 interactable';
        it.tabIndex = 0;
        it.innerHTML = '<div class="fa-solid fa-box-archive extensionsMenuExtensionButton"></div><span>Sections library</span>';
        it.addEventListener('click', () => openSectionLibrary());
        menu.append(it);
    }
    // 3.3.0: the Library over a chat, and Find characters
    if (menu && !$id('cwlib_menu_item')) {
        const it = document.createElement('div');
        it.id = 'cwlib_menu_item';
        it.className = 'list-group-item flex-container flexGap5 interactable';
        it.tabIndex = 0;
        it.innerHTML = '<div class="fa-solid fa-book-bookmark extensionsMenuExtensionButton"></div><span>Library</span>';
        it.addEventListener('click', () => openLibraryOverlay());
        menu.append(it);
    }
    if (menu && !$id('cwfind_menu_item')) {
        const it = document.createElement('div');
        it.id = 'cwfind_menu_item';
        it.className = 'list-group-item flex-container flexGap5 interactable';
        it.tabIndex = 0;
        it.innerHTML = '<div class="fa-solid fa-cloud-arrow-down extensionsMenuExtensionButton"></div><span>Find characters</span>';
        it.addEventListener('click', () => openFind());
        menu.append(it);
    }
    placeLibButton();
    if (menu && !$id('cwp_menu_item')) {
        const it = document.createElement('div');
        it.id = 'cwp_menu_item';
        it.className = 'list-group-item flex-container flexGap5 interactable';
        it.tabIndex = 0;
        it.innerHTML = '<div class="fa-solid fa-users-rectangle extensionsMenuExtensionButton"></div><span>Personas</span>';
        it.addEventListener('click', () => openPersonaLibrary());
        menu.append(it);
    }

    // 5. keys while open
    document.addEventListener('keydown', ev => {
        if (!S.open || isEditorOpen() || isLibraryOpen() || document.querySelector('.muse-panel')?.contains(ev.target)) return;
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveNow(); return; }
        if (ev.key === 'Escape') {
            if (menuEl) { closeMenu(); ev.stopPropagation(); return; }
            if (document.querySelector('dialog[open], .ui-autocomplete:not([style*="display: none"])')) return;
            closeWorkspace();
        }
    }, true);
    document.addEventListener('pointerdown', ev => {
        if (menuEl && !menuEl.contains(ev.target) && !ev.target.closest?.('[data-act="more"],[data-act="export"],[data-act="greet-menu"]')) closeMenu();
    }, true);
}

/** 3.3.0: a Library button in SillyTavern's top bar, next to Character Management (setting: libButton). */
function placeLibButton() {
    const have = $id('cw-lib-top');
    if (settings.libButton === false) { have?.remove(); return; }
    if (have) return;
    const after = $id('rightNavHolder');
    if (!after) return;
    const b = document.createElement('div');
    b.id = 'cw-lib-top'; b.className = 'drawer';
    b.innerHTML = '<div class="drawer-toggle"><div class="drawer-icon fa-solid fa-book-bookmark fa-fw closedIcon interactable" title="Library: browse and edit cards without leaving your chat" tabindex="0" role="button" aria-label="Library"></div></div>';
    b.addEventListener('click', () => (isLibraryOverlay() ? closeLibrary() : openLibraryOverlay()));
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } });
    after.after(b);
}

function registerSlashCommand() {
    const { SlashCommandParser, SlashCommand } = ctx();
    if (!SlashCommandParser || !SlashCommand) return;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'charedit',
        callback: async (_a, value) => { await openWorkspace(String(value ?? '').trim() || undefined); return ''; },
        helpString: 'Open the current character in Dossier. Optionally name a section: desc, greet, persona, examples, note, prompts, info.',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'library',
        callback: async () => { openLibraryOverlay(); return ''; },
        helpString: 'Open the Library (Dossier) over your chat: browse cards, edit them without opening their chat, find new ones.',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'findcards',
        callback: async (_a, value) => { await openFind(); const v = String(value ?? '').trim(); if (v) { const q = document.querySelector('#cw-find .cwf-q'); if (q) { q.value = v; q.form?.requestSubmit(); } } return ''; },
        helpString: 'Find characters (Dossier): search card sites and import. Anything after it is searched.',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'sections',
        callback: async () => { openSectionLibrary(); return ''; },
        helpString: 'Open the Sections library (Dossier): sections you can reuse in any persona.',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'personas',
        callback: async () => { openPersonaLibrary(); return ''; },
        helpString: 'Open the Personas page (Dossier).',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'personaedit',
        callback: async (_a, value) => {
            const name = String(value ?? '').trim();
            const av = name ? findPersonaByName(name) : undefined;
            if (name && !av) { toastr.warning(`No persona called "${name}".`, 'Personas'); return ''; }
            await openPersonaEditor(av);
            return '';
        },
        helpString: 'Open a persona in the persona editor: the one in use, or one by name (or avatar file).',
    }));
}

jQuery(() => {
    try {
        loadSettings();
        adoptFromYggdrasil();
        applyTagClasses();
        initGallery({ ctx, settings: () => settings, saveSettings });
        pruneRecords();
        try { paintFocus(); } catch (e) { console.warn(LOG, 'avatar centers', e); }
        addSettingsPanel();
        initVersions();
        initLibrary();
        initNativeFilterChips();
        // 3.6.0: Too Many Chats, built in; never beside the separate extension
        if (settings.chatList !== false && !separateTmc()) {
            try { ensureCss('cw-chatlist-css', 'css/chatlist.css'); initChatList(); } catch (e) { console.error(LOG, 'chat list', e); }
        }
        ensureCss('cwp-css', 'css/personas.css');
        initPersonaGallery();
        initPersonaEditor();
        initPersonaLibrary();
        setPickerApis(av => openPersonaEditor(av), () => openPersonaLibrary());
        initPicker();
        const startPersonas = async () => {
            try {
                const n = await restoreFromMirror();
                if (n) toastr.info(`Persona versions and sections for ${n} persona${n > 1 ? 's' : ''} were put back from the backup (an older tab had saved over them).`, 'Personas', { timeOut: 9000 });
                loadLibrary().catch(e => console.warn(LOG, 'Sections library', e));
                // 3.0.0: incarnations become versions with a name and picture of their own
                try { const f = await foldOldIncarnations(); if (f) toastr.info(`Incarnations are now versions: ${f} persona${f > 1 ? 's were' : ' was'} changed. Versions can carry their own name and picture (Versions → Name and picture).`, 'Personas', { timeOut: 12000 }); }
                catch (e) { console.error(LOG, 'folding incarnations', e); toastr.warning('Folding incarnations into versions didn\'t finish; it will try again next time.', 'Personas'); }
                const r = autoImport();
                if (r) toastr.info(`Brought over from Persona Library: ${r.sections} persona${r.sections === 1 ? '' : 's'} with sections, ${r.galleries} galler${r.galleries === 1 ? 'y' : 'ies'}${r.templates ? ', your section templates' : ''}.${reviewCount() ? ` ${reviewCount()} alternate descriptions are waiting for review: click here to look at them.` : ''}`, 'Personas', { timeOut: 20000, onclick: () => openReview() });
                refreshPersonas(); updatePersonaLibrary();
                // 2.6.0: a smaller settings.json (lib/slim.js)
                if (migrateReviewDone()) saveSettingsDebounced();
                try { const kb = await archivePersonaLibrary(); if (kb) console.log(LOG, `Persona Library's settings (${kb} KB) moved to user/files/cw-persona-library-archive.json`); }
                catch (e) { console.warn(LOG, 'Persona Library archive: kept in the settings for now', e); }
            } catch (e) { console.error(LOG, 'personas start', e); }
        };
        if (event_types.APP_READY) (eventSource.once ? eventSource.once(event_types.APP_READY, startPersonas) : eventSource.on(event_types.APP_READY, startPersonas)); else setTimeout(startPersonas, 2000);
        hookEntryPoints();
        registerSlashCommand();
        // after the other extensions, so the old Alternate Fields extension keeps its own /altfield while it's on
        if (event_types.APP_READY) eventSource.on(event_types.APP_READY, registerAltCommand); else setTimeout(registerAltCommand, 2000);
        eventSource.on(event_types.CHARACTER_EDITED, onCharacterEdited);
        eventSource.on(event_types.CHAT_CHANGED, onChatChanged);
        if (event_types.CHARACTER_DELETED) eventSource.on(event_types.CHARACTER_DELETED, () => closeWorkspace());
        if (event_types.CHARACTER_RENAMED) eventSource.on(event_types.CHARACTER_RENAMED, (oldAvatar, newAvatar) => {
            if (oldAvatar && newAvatar) moveRecord(oldAvatar, newAvatar);
            setTimeout(() => { S.chid = ctx().characterId; refreshAll(); loadGallery({ fresh: true }); }, 300);
        });
        window.CharacterWorkspace = { open: openWorkspace, create: createCharacter, close: closeWorkspace, isOpen, save: saveNow, updateLibrary, updateVersionBar,
            openLibrary: openLibraryOverlay, closeLibrary, quickEdit: openQuickEdit, findCharacters: openFind,
            openPersonas: openPersonaLibrary, editPersona: openPersonaEditor, createPersona, refreshPersonas, reviewPersonaBlocks: openReview,
            // 3.0.0: for Muse (and anything else): personas with sections, and the Sections library
            openPersonaWith: openPersonaEditorWith, createPersonaFrom, pickPersona,
            sections: { list: () => libSections(), save: saveToLibrary, get: librarySection, update: updateLibrarySection, open: openSectionLibrary, pick: pickFromLibrary, attach: libAttach } };
        document.documentElement.classList.add('cw-dossier-on');
        console.log(LOG, 'ready');
    } catch (e) {
        console.error(LOG, 'failed to start', e);
    }
});
