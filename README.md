# Class Notes 📓

A personal note-taker built for **taking notes in a live class**. It comes with an assistant that knows your course material, so you can ask questions without falling behind.

You link the Google Drive folder that holds a course's slides, readings and e-class files. Then, while you type notes, you can ask questions and get short answers drawn from *your* sources, with clickable citations down to the page or slide. The app can also transcribe the lecturer, catch you up when you zone out, and turn your notes into summaries, quizzes and flashcards after class.

Everything runs in your browser. Your notes, sources and flashcards are stored on your device (and in your Drive if you choose). There is no server.

---

## What it does

**While you take notes (live class)**
- **Fast Markdown editor.** Bullets and numbered lists continue on Enter. Tab indents. Smart symbols turn `->` into →, `!=` into ≠, `>=` into ≥. Math works with `$…$`. Write / Split / Read views.
- **Class timer and timestamps.** Press **▶ Start class**, then **Ctrl ;** stamps `[12:34]` into your notes.
- **One-key markers.** **Alt I** ⭐ important · **Alt Q** ❓ confusing (explain later) · **Alt A** 📌 assignment or exam info · **Alt D** `term :: definition` (becomes a flashcard).
- **Ask without leaving your notes.** **Ctrl K** jumps to the Ask box and brings any selected text along. **Esc** jumps back. **Ctrl E** explains the line you're on while your cursor stays in your notes.
- **Answers grounded in your course.** Answers use your course sources and cite them with numbered chips. Click a chip to see the exact quote, the page or slide, and open the source. If your sources don't cover something, the assistant says so before answering from general knowledge.
- **Quick or Deep answers.** Quick (the default in class) gives a 1–2 sentence answer plus a few bullets. Deep is for studying. Toggle with **Ctrl Shift D**.
- **Live transcript** (Chrome or Edge). The assistant hears the last few minutes of the lecture, so "what did she just say?" works. **Ctrl Shift U** gives a ⏪ *Catch me up* summary of the last few minutes. Click any transcript line to add it to your notes.
- **"Today's material."** Star the sources for the current lecture (today's slides, the reading). They get priority in answers.
- Insert any answer into your notes as a quote block with its citations.

**After class (🧠 Review tab)**
- Summarize lecture · **What did I miss?** (compares your notes with today's material and the transcript) · Explain my ❓ questions · Quiz me (answers hidden until you click) · Clean up my notes (reorganizes them; one click to replace, with undo).
- **Flashcards.** Make them from a lecture with AI, or from your own `term :: definition` lines. Review with spaced repetition (keys 1–4), or cram.

**Quality of life**
- Autosave on every keystroke, version history (⋯ → Restore earlier version), full-text search across lectures, focus mode (**Ctrl \\**), dark mode, adjustable font, resizable panel.
- Save a lecture to Google Drive as a Google Doc in the course's own folder (`<Course folder>/Notes/`), with optional auto-update. See [Where notes are saved in Drive](#where-notes-are-saved-in-drive). Also: download Markdown, print to PDF, export or import a full backup.
- Press **Ctrl /** in the app to see every shortcut.

---

## Setup (about 10 minutes, once)

### 1. Run it

**Option A: host it free on GitHub Pages (recommended, so it works on any of your devices)**
1. Merge this branch into `main`.
2. In the repo, go to **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The workflow in `.github/workflows/deploy.yml` builds and deploys on every push to `main`. Your app will be at `https://<your-username>.github.io/<repo-name>/`.
   *(GitHub Pages on a private repo needs a paid GitHub plan. Otherwise make the repo public: it contains no secrets, because your keys live only in your browser.)*

**Option B: run it locally**
```bash
npm install
npm run dev        # opens http://localhost:5173
```

### 2. Add your Anthropic API key (for the assistant)
1. Create a key at <https://console.anthropic.com> → API Keys. Setting a monthly spend limit there is a good idea.
2. In the app, open **⚙️ Settings**, paste the key, then click **Test**.

The key is stored only in your browser's local storage on that device. Don't use the app on a shared computer without removing the key afterwards.

**Model choice.** The default is **Claude Opus 5.5**, which gives the best answers. In Settings you can switch to Sonnet 5.5 or Haiku 5.5 for faster, cheaper answers. For courses under about 400k characters of material (~100k tokens), the app sends every source with each question and uses prompt caching, so follow-up questions are cheap. Bigger courses switch to "smart search", which sends only the passages most relevant to each question.

### 3. Connect Google Drive (one-time Google Cloud setup)
Google requires every app that reads your Drive to have its own OAuth "client ID". It's free:

1. Go to <https://console.cloud.google.com/>. Create a project (e.g. "Class Notes").
2. **APIs & Services → Library**: search **Google Drive API** and click **Enable**.
3. **APIs & Services → OAuth consent screen** (also called "Google Auth Platform"):
   - User type **External**. Fill in an app name and your email.
   - **Audience / Test users**: add your own Google account.
   - **Data access / Scopes**: add `.../auth/drive.readonly` and `.../auth/drive.file`.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - **Authorized JavaScript origins**: add the address you open the app from, with no path and no trailing slash:
     - `https://<your-username>.github.io` (GitHub Pages), and/or
     - `http://localhost:5173` (local dev)
   - Create it, then copy the **Client ID** (`…apps.googleusercontent.com`).
5. In the app, open **⚙️ Settings → Google Drive**, paste the Client ID, then click **Connect Google Drive**.
   Google will warn that the app is unverified. That's expected for a personal app: click **Continue**.
6. **Turn on the Google folder picker** (needed to save notes inside your course folders):
   - **APIs & Services → Library**: search **Google Picker API** and click **Enable**.
   - Copy your **project number** from the Cloud console dashboard (*Project info* card) into **⚙️ Settings → Google Drive → Cloud project number**.
   - Optional but recommended by Google: **Credentials → Create credentials → API key**, restrict it to the *Google Picker API* and to your site (HTTP referrers, e.g. `https://<your-username>.github.io/*`), and paste it into **Picker API key**.

Then in each course, open **📚 Sources → ＋ Link folder → Pick with Google** and choose the course's folder (for example `Georgetown Courses – Fall 2026/Economics of Development (GHDP 5001)`). It syncs as a source. Click **⟳ Sync now** when new files appear. You can also browse, search or paste a folder link in that dialog; that works for sources but usually not for saving notes (see below).

### Where notes are saved in Drive

Each class has one folder in Drive, shared with the Canvas/Plaud sync:

```
My Drive/
└── Georgetown Courses – Fall 2026/
    └── Economics of Development (GHDP 5001)/   ← the course's linked folder (🏠 home)
        ├── 00 Course Overview, 01 Syllabus, Readings/, Recordings/ …   ← Canvas/Plaud sync
        └── Notes/                              ← this app's lecture notes
            └── 2026-11-25 Lecture 12           ← Google Doc, "<date> <title>"
```

- A course's **first linked folder is its home** (marked 🏠 in Sources; use **Make home** to pick another). Saving a lecture creates or reuses a `Notes` sub-folder there (matching ignores case and punctuation) and saves the lecture as a Google Doc named `<date> <title>`. Saving again updates the same Doc.
- **No linked folder?** Notes go to `Class Notes/<Course>/` in My Drive, as before. The Sources tab shows a hint to link the course's folder in `Georgetown Courses – <Term>/`.
- **"Can't write to this folder"?** The app only asks for `drive.readonly` + `drive.file`, so it can only create things inside folders you have shared with it through **Pick with Google**. A folder linked by browsing, searching or pasting a link is read-only for the app. If saving there is refused, the note goes to `Class Notes/<Course>/` and the Sources tab tells you to re-link the folder with **Pick with Google**. Re-linking clears the warning.
- The app never imports its own notes as sources: the `Notes/` folder in a linked folder and every Doc the app saved are skipped during sync.
- **Older notes** saved under `Class Notes/` stay there. Once a course has a home folder, the Sources tab offers **📦 Move older notes … into <home>/Notes**. It moves only the Docs this app created, and only when you click it. The empty `Class Notes` folders are left for you to delete.
- Everything the app creates in Drive carries a private tag (`appProperties.cnt=1`). The app only edits files it created and never renames or deletes your folders.

**Supported files:** PDF, Google Docs, Google Slides, Google Sheets (first sheet), Word (.docx), PowerPoint (.pptx, including speaker notes), text, Markdown, CSV and HTML. Scanned PDFs without a text layer show ⚠️ "no text". Run them through OCR first (Drive: right-click → Open with Google Docs).

You can also skip Drive entirely: drop files into the Sources tab, or paste text such as an e-class announcement or the syllabus.

---

## A good in-class routine
1. Open the course and click **＋ New lecture** (title it). ⭐ Star today's slides in **Sources**.
2. **▶ Start class** and **🎙️** (Chrome or Edge, allow the microphone).
3. Type in short bullets. Hit **Alt Q** on anything confusing, and keep going.
4. Need an answer now? Press **Ctrl E** on the line, or **Ctrl K** and type. Click **↳ Insert in notes** if it's worth keeping.
5. Zoned out? **Ctrl Shift U**.
6. After class: **Explain my ❓ questions**, then **What did I miss?**, then **🃏 Make flashcards**. Review cards daily from the sidebar.

## Privacy
- Notes, sources, transcripts and flashcards live in your browser's IndexedDB. Use **Settings → Export backup** now and then, or save lectures to Drive.
- When you ask a question, the relevant course material, your current notes and the recent transcript are sent to the Anthropic API to produce the answer.
- Live transcription uses your browser's built-in speech recognition. In Chrome, that sends audio to Google's speech service.
- Google access is read-only for your files. The app can write only the note files and folders it creates itself, and only inside folders you chose with **Pick with Google** (or its own `Class Notes/` folder).

## Development
- `npm run dev` / `npm run build` / `npm run preview`. Vite + vanilla JS, no framework.
- `src/main.js`: UI · `src/editor.js`: editor behaviours · `src/ai.js`: Claude requests (citations via search-result blocks, prompt caching, streaming) · `src/drive.js`: Google Drive · `src/extract.js`: file → text · `src/retrieval.js`: BM25 passage search · `src/speech.js`: live transcript · `src/store.js`: IndexedDB.
