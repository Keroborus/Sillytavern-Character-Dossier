# Dossier

A SillyTavern extension that gives characters and personas their own full-screen editors, adds a card Library, and lets you keep named versions of character cards and personas.

**Version:** 2.7.1 · **Author:** Keroborus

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

### Card versions
- Save a character card as named versions and switch between them.
- Optional: each chat remembers its version and switches the card back to it when you open the chat.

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
- **Muse:** if the Muse extension is installed, its button in the persona editor and the Sections library opens the writing assistant on what you're working on.
- **Galleries** for each persona. Change the persona's picture from the gallery, and the original is kept. A picture can also be used only in the version in use.
- **Quick persona picker** on the message bar. It lists personas and their versions, with search and keyboard controls (Enter, arrow keys, Esc).
- Chats remember which persona version they used.

### Moving over from Persona Library
- On first start, Dossier copies sections, templates, favourites and galleries from Persona Library.
- Variants and Additional Descriptions go on a review list. For each one, choose to make it a version that replaces the description, a version that adds to it, a section, or to throw it away.
- Persona Library's own data in settings is left untouched.

## Installation

1. In SillyTavern, open **Extensions → Install extension**.
2. Paste the repository URL:
   ```
   https://github.com/Keroborus/Sillytavern-Character-Dossier
   ```
3. Reload SillyTavern.

Install only one copy. Two copies of Dossier loaded together will get in each other's way.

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

- Settings, persona sections and versions: `extension_settings.CharacterWorkspace` in SillyTavern's `settings.json`.
- Backup copy of persona data: `user/files/cw-personas.json`. Dossier restores it at start-up if it's newer than settings, which protects you from an old browser tab saving over newer changes.
- Persona galleries: `user/images/persona-<avatar>`.
- Sections library: `user/files/cw-sections.json`.

## Tips

- **After updating, fully reload SillyTavern on your phone** or clear its cache. Phone browsers can keep the old script files.
- If you open SillyTavern over plain `http`, everything still works. Dossier makes its own IDs and doesn't need the browser's secure-only ones.
