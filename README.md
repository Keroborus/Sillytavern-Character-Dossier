# Dossier

A SillyTavern extension that gives characters and personas their own full-screen editors, adds a card Library, and lets you keep named versions of character cards and personas.

**Version:** 3.6.0 · **Author:** Keroborus

> Dossier was called **Character Workspace** before 2.5.0. Its settings are still saved under `CharacterWorkspace`, so updating from an older version keeps everything.

## Features

### Character editor
- A full-screen editor that replaces SillyTavern's character panel (you can turn this off).
- Open it at a specific section: description, greetings, personality, examples, creator's note, prompts or info.
- A gallery for each character.
- Links to the character's lorebooks, including a **Lore Sets…** link when [Lorekeeper](#works-with) is installed.

### Library
- Shown in place of SillyTavern's welcome screen when no chat is open.
- Character cards with search, sorting, folders, views and tags.
- Optional filter sidebar on the left.
- Character details either in a side column or in a wide panel over the cards.
- Tag colours from SillyTavern's tag manager, or picked automatically from each tag's name, in several styles.
- A **Characters | Personas** switch at the top.
- **Duplicates** view: look-alike cards found by their description and first message (so renamed copies are found too), sorted into:
  - **Exact copies**: both the same; usually a card imported twice.
  - **Edited copies**: one part the same and the other rewritten or added to (one text containing the other counts).
  - **Same character, different first message** and **Same first message, different description**: may be on purpose.
  - Each group shows when each card was made and last chatted, how big its chats are, tokens, extra greetings and lorebook, and marks the one chatted most recently.
  - **Compare** shows two cards side by side with the words only one has marked. **Keep one…** deletes the others (SillyTavern asks once more) and can give the kept card their tags. **Not duplicates** stops showing a group; "Show them again" at the bottom brings them back.

### While you're in a chat (3.3)
- **Library over your chat:** the book button in the top bar (next to Character Management; can be turned off in settings), the wand menu's **Library**, or `/library`. Browse, search, open details, Find characters. **Open chat** is the only thing that leaves your chat; the back arrow or Esc returns to it.
- **Quick edit:** a card's **Edit** button (here and on the Library page) edits it without opening its chat: description, greetings (add and delete alternates), personality, scenario, examples, character's note, prompts, creator's notes, creator, version and tags. Save with the button or Ctrl+S; closing asks about unsaved changes. Name, picture, versions and lorebook links stay in the full editor ("Full editor" opens it, which opens the chat). The character whose chat is open always goes to the full editor.
- **Find characters** from anywhere: the wand menu or `/findcards [search]`.

### Chat list (3.6)
SillyTavern's full chat list ("Manage chat files") with the features of **Too Many Chats**, now built in:
- **Folders** per card, with colours, and **pins**.
- **Families:** a chat and its branches together.
- **Sorting** by when you last used a chat, by last message, name, size or message count.
- **Select** several to move or delete. Right-click a chat (⋮ on phones) to pin, rename, delete, put it in a folder, or copy or move it to another card.
- The target button scrolls to the chat you have open.
- Folders and pins stay with a chat when it's renamed, and with a card when it's renamed.
- Folders also show in the chat menu of a card's Library details, and in Archivist.
- If the separate Too Many Chats extension is on, Dossier leaves the list to it. Turn the list off under **Extensions → Dossier → Chat list**.

### Find characters (3.2)
The Library's cloud button (Alt+click for SillyTavern's own link box) opens a full page:
- **Search sites:** Chub, CharacterTavern, Pygmalion, Wyvern, DataCat, Botbooru and RisuRealm, one at a time or all at once, with Popular/Newest, NSFW and "Hide ones I have". Each result shows its site, creator, tokens, and whether you have a card with the same name and creator.
- **Preview** shows the card's description, first message, greetings and lorebook, and whether it looks like a card in your library.
- **Import** in one click. Imports can get tags you pick (and optionally the card's own tags). Before importing, the card is compared with your library; if it looks like one you have, Dossier asks, skips it, or imports anyway (your choice).
- **Paste links:** one link or ID per line from any of those sites, or JanitorAI, JannyAI, AICharacterCards, Perchance or a PNG on an allowed host. JanitorAI/JannyAI links fall back to DataCat's copy when SillyTavern can't get them. JanitorAI/JannyAI search comes later.
- Needs the **Dossier Cards** server plugin, which comes with Dossier (see [Installation](#dossier-cards-plugin)). Without it, only Chub can be searched, and only links SillyTavern already knows can be imported.

### Card versions
- Save a character card as named versions and switch between them.
- Optional: each chat remembers its version and switches the card back to it when you open the chat.

### Alternates for one field (3.4, tabs since 3.5)
- The description, personality, scenario, example dialogue, main prompt and post-history instructions can each have alternates, shown as tabs above the text box, like the greetings (character editor and Quick edit).
- Click a tab to put that text in the card. The lit tab is the text in the card, and typing changes that alternate too.
- **+ Alternate** starts a new one from a copy of the text. If the card's text isn't an alternate yet, it shows as **Current text**; it's kept as one when you pick another tab.
- Rename and delete are beside the tabs. The list button shows them all, with compare.
- In Quick edit, everything is saved when you press Save.
- `/altfield field=scenario name="Savior"` switches from a Quick Reply or script (no name: a random one).
- **Replaces the Alternate Fields extension** (SillyTavern-AlternateDescriptions). Dossier reads and writes the same place in the card (`extensions.alternate_fields`), so everything saved with it is already there and that extension can be removed.
- Alternates change one field; card versions change the whole card.

### Personas
- **Personas page:** one card per persona. Search covers every name its versions use.
- **Persona editor** with Details, Edit, Preview and Gallery tabs:
  - The description is split into sections and fields. Drag fields within their section, and reorder sections.
  - Text boxes grow to fit their text. Every field has a button that opens a bigger editor.
  - Save (Ctrl+S) writes the persona and checks that the save went through.
  - Also: rename, tags, lorebook, duplicate, delete, find, and a warning before you leave with unsaved changes.
- **Versions:** different text for the same persona (description, sections, title, position, depth, role, lorebook). The name and picture stay the same.
- **A version's own name and picture** (Versions → Name and picture). While that version is in use, the persona goes by that name and wears that picture. Useful for a character who starts as one person and turns out to be someone else. (Incarnations from before 3.0.0 became versions like this.)
- **Sections library** (wand menu or `/sections`): sections saved on their own and edited outside any persona. Copy one into a persona with **From the library…**, or save a persona's section there from its ⋯ menu. Copies are separate.
- **Muse:** if the Muse extension is installed, its button in the persona editor and the Sections library opens the writing assistant on what you're working on. A persona that Muse reworked or condensed opens here as unsaved changes in place of the old description; sections you had switched off are kept, and nothing is replaced until you Save.
- **Galleries** for each persona. Change the persona's picture from the gallery, and the original is kept. A picture can also be used only in the version in use.
- **Quick persona picker** on the message bar. It lists personas and their versions, with search and keyboard controls (Enter, arrow keys, Esc).
- Chats remember which persona version they used.

### Moving over from Persona Library
- On first start, Dossier copies sections, templates, favourites and galleries from Persona Library.
- Variants and Additional Descriptions go on a review list. For each one, choose to make it a version that replaces the description, a version that adds to it, a section, or to throw it away.
- Persona Library's own data in settings is left untouched.

## Recent changes

### 3.6.0 (2026-12-30)
- **Too Many Chats is built in** (`lib/chatlist.js`, `css/chatlist.css`), with the same folders and pins.

### 3.5.0 (2026-12-30)
- Alternates are tabs above each text box instead of a window behind a button.

### 3.4.0 (2026-12-30)
- **Alternates** for single fields, in place of the Alternate Fields extension. New file: `lib/altfields.js`.

### 2026-12-29 (after 3.3.0)
- **The Dossier Cards server plugin is now part of Dossier.** Its code is in `server/dossier-cards.mjs`, so it's backed up and updated with the extension. `plugins/dossier-cards/index.mjs` is now only a small loader that starts it. What it does hasn't changed.

### 2026-12-26 (after 3.3.0)
- **Muse can replace a persona's description,** not only add sections to it. This is for Muse 2.0's "condense" and "rework" requests.
- For developers: `CharacterWorkspace.openPersonaWith(avatar, { sections, core, replace })` has a new option, `replace` (default `false`). With `replace: true`, the sections that are switched on are taken out of the draft before the new ones go in. Switched-off sections stay. `core` sets the main description as before. The result is an unsaved draft. Calls without `replace` work as they did.
- File changed: `lib/peditor.js` (`openPersonaEditorWith`).

## Installation

1. In SillyTavern, open **Extensions → Install extension**.
2. Paste the repository URL:
   ```
   https://github.com/Keroborus/Sillytavern-Character-Dossier
   ```
3. Reload SillyTavern.

Install only one copy. Two copies of Dossier loaded together will get in each other's way.

### Dossier Cards plugin

Only **Find characters** needs this. Browsers can't read most card sites directly, so this small server plugin fetches them for Dossier. It only fetches from Chub, CharacterTavern, Pygmalion, Wyvern, DataCat, Botbooru and RisuRealm (and the hosts they keep cards and pictures on), and saves nothing to disk.

SillyTavern only starts plugins from its own `plugins` folder, so it needs a one-time setup:

1. In SillyTavern's main folder, make the folder `plugins/dossier-cards`.
2. Copy `server/plugin-loader/index.mjs` from Dossier's folder into it.
3. In `config.yaml`, set `enableServerPlugins: true`.
4. Restart the SillyTavern server (reloading the page isn't enough).

The console says `[dossier-cards] ready` when it's running.

| File | What it is |
|---|---|
| `server/dossier-cards.mjs` | The plugin itself. Make changes here. |
| `server/plugin-loader/index.mjs` | The loader to copy into `plugins/dossier-cards`. It finds Dossier and starts the plugin from there. |

Updating Dossier updates the plugin too; restart the server afterwards. If you remove Dossier, delete `plugins/dossier-cards` as well.

## Opening Dossier

| What | How |
|---|---|
| Character editor | Character Management button (top bar), the wand menu, a button in SillyTavern's character panel, or `/charedit` |
| Library | Close the chat, or the Character Management button when no character is chosen |
| Personas page | Persona Management button (top bar), the wand menu, the Library's Characters \| Personas switch, or `/personas` |
| Persona editor | From the Personas page, or `/personaedit` |
| Quick persona picker | The persona button on the message bar |

**Alt+click** the Character or Persona Management button to get SillyTavern's own panel.

### Slash commands

| Command | Does |
|---|---|
| `/charedit [section]` | Opens the current character in the editor. Optional section: `desc`, `greet`, `persona`, `examples`, `note`, `prompts`, `info` |
| `/altfield field=… [name=…]` | Puts one of a field's alternates in the open character's card |
| `/personas` | Opens the Personas page |
| `/personaedit [name]` | Opens a persona in the editor: the one in use, or one by name (or avatar file) |

## Settings

Under **Extensions → Dossier**:

- **Library**
  - Show the Library when no chat is open.
  - Character details: side column or wide.
  - Filter sidebar.
- **Tags:** tag colours and tag style.
- **Card versions**
  - Turn card versions on or off.
  - Chats follow their version.
- **Editor**
  - Open the editor instead of SillyTavern's character panel.
  - The Character Management button opens the editor (or the Library).
- **Personas**
  - The Persona Management button opens the Personas page.
  - Show the quick persona picker.
  - Buttons: **Personas**, **Review alternate descriptions**, **Bring over from Persona Library**.

## Works with

- **Lorekeeper:** Lore Sets link in the character editor's lorebook links.
- **Yggdrasil:** Yggdrasil keeps its "Character drawer as cards", "Character panels restyled" and favourite mark settings (Customize → Library).
- **Mode Switcher:** Dossier can be switched on and off per mode like any other extension.

## Where data is kept

- Chat folders, pins and last-used times: `extension_settings.chat_folders`, shared with Archivist.
- Card versions and alternates: in the card itself (`extensions.yggdrasil_versions`, `extensions.alternate_fields`), so they travel with exports.
- Settings, persona sections and versions: `extension_settings.CharacterWorkspace` in SillyTavern's `settings.json`.
- Backup copy of persona data: `user/files/cw-personas.json`. Dossier restores it at start-up if it's newer than settings, which protects you from an old browser tab saving over newer changes.
- Persona galleries: `user/images/persona-<avatar>`.
- Sections library: `user/files/cw-sections.json`.

## Credits

- The chat list is [Too Many Chats](https://github.com/kristalium/SillyTavern-Too-Many-Chats) 0.17.0 by chaaruze, Kristalium and brucestarkallen, under the MIT licence (`licenses/Too-Many-Chats-LICENSE.txt`).

## Tips

- **After updating, fully reload SillyTavern on your phone** or clear its cache. Phone browsers can keep the old script files.
- If you open SillyTavern over plain `http`, everything still works. Dossier makes its own IDs and doesn't need the browser's secure-only ones.
