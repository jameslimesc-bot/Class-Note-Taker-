# Class Notes 📓

An all-in-one note-taker built for **students in a live class**: typed notes, handwriting and drawing, lecture recording with a live transcript, live AI summaries, and study tools. Its assistant knows your course material from Google Drive, so you can ask questions without falling behind.

You link the Google Drive folder that holds a course's slides, readings and e-class files. Then, while you type notes, you can ask questions and get short answers drawn from *your* sources, with clickable citations down to the page or slide. The app can also transcribe the lecturer, catch you up when you zone out, and turn your notes into summaries, quizzes and flashcards after class.

Everything runs in your browser. Your notes, sources and flashcards are stored on your device (and in your Drive if you choose). There is no server.

---

## What it does

**Two ways to write**
- **✏️ Draw view (freehand).** Handwrite and sketch with a stylus, mouse or finger: pen with pressure, highlighter, stroke eraser, 6 colors, lined / grid / dotted / blank paper, undo and redo. **Paste or drop a slide screenshot or photo** of the whiteboard and annotate on top of it. **Pen-only mode** (✍️) ignores your palm so only the stylus draws. The page grows as you write.
- **✨ To text** turns your handwriting into typed Markdown notes (math becomes LaTeX). The assistant also reads your sketch page when you summarize, quiz yourself or make flashcards, and when you ask a question from the Draw view.
- **Formatted notes, like Word or Pages.** What you see is what you get: paragraph styles (Title, Heading, Subheading, Quote, Code), fonts and sizes (the **Aa** menu), bold, italic, underline, strikethrough, text colour, highlight, alignment, bulleted, numbered and checklist items, indent, links, tables, equations (rendered with KaTeX; click one to edit it), superscript, subscript, dividers and clear formatting. Lecture templates per course (Cornell, outline, lab, problem class, reading).

**🏠 Student hub: your whole school life in one place**
Click **Home** in the sidebar (**Ctrl Alt H**). The app opens here each morning (Settings → Hub & calendar to open your last lecture instead).
- **Today.** What's on now and next, with **Record class** and **Open notes** one click away (when a class starts, the app offers to open that course's lecture). Today's timeline, everything due this week (including the 📌 and ☐ to-dos in your notes), exams and events in the next two weeks, flashcards due across all courses, recent lectures and your GPA. Type anything into the quick-add box: *"Chem quiz Fri 2pm"*, *"Lab report due Mar 14"*, *"Career fair next Tue 10-3 sign up"*. It works out the date, time, type and course.
- **Schedule.** Set the term dates and each course's class times (lectures, labs, tutorials). You get a weekly timetable, clashes are flagged, and the week number of the term shows on Today.
- **Calendar.** Month, week and agenda views of classes, activities, exams, deadlines, sign-ups, to-dos and your Google Calendar. Double-click a day or time to add an event.
- **✨ Ask Claude.** One assistant that sees the whole hub: your class times, Google calendars, deadlines and to-dos, the campus event lists, every lecture's notes across all courses, grades, activities and registration plans. Open it with **Ask Claude** at the top of Home, or just type a question into Today's box (*"what's due this week?"*); anything that isn't a question is still added as an event. Try *"find career or economics events I could go to on Thursday"*, *"plan study time for my next exam"*, *"where did we cover the Solow model?"* or *"what do I need on the final for an A−?"*. It can add events and study blocks to your calendar (and Google Calendar), add campus events or hide ones you don't want, but only after you approve them on a card in the chat (untick anything you don't want). The same tools work in the lecture's Assistant tab. It uses your Anthropic API key; nothing is sent anywhere else.
- **🧠 Lecture Brain (Plaud and other recorders).** Point it at the Google Drive folder where Plaud saves your transcripts (**Settings → Hub & calendar → Lecture Brain**, or Ctrl P → *Lecture Brain*). New transcripts show up on Today; click **Turn into notes** and each becomes a lecture in the right course (guessed from the file name or from which class was on when it was recorded; you can change it) with the full transcript and Claude's notes: summary, key concepts, readings mentioned, likely exam topics and any logistics announced. Ask Claude then searches every lecture's notes and transcript across the semester: *"what did the professor say about conditional cash transfers?"*. **Skip** hides a file for good. Each lecture is one request with your Anthropic key.
- **🗓️ Sunday Planner.** From Friday afternoon, Today offers to **Plan my week** (or Ctrl P → *Plan my week* any time). Set your study hours, the longest block, how many blocks a day and anything else ("no work Friday nights"), and Claude reads your classes, calendar, deadlines, Canvas and email (when they're connected), then suggests focus blocks around what's due. You approve the blocks on a card before anything is added, and they sync to Google Calendar like any other event. The week in brief stays on Today (**Day by day** opens the full plan), and when a block is about to start, Today shows **Start focus timer**.
- **✍️ Reading-response drafter.** Ctrl P → *Draft a reading response* (or the example in Ask Claude). Pick the reading from Google Drive, a file, or the course's material, paste the prompt (remembered per course), set the length and, if you like, your angle. Under **Your writing style**, paste a past response or add one of your Google Docs so the draft sounds like you. Claude writes a first draft, quotes only what's in the reading with page numbers, links it to your lectures, and leaves the judgment calls to you as **🤔 Your turn** questions. It opens as a note in the course, with quotes to check and what the prompt asks for that's still missing. It's a starting point to rewrite, not something to hand in.
- **📄 Syllabus import.** In **Home → Schedule** or **Grades → Import a syllabus** (or Ctrl P), choose the syllabus (PDF, Word or text, or a file already in the course) and Claude lists the class times, grading weights, exams, due dates, days off and term dates it found. Tick what to keep and click **Add**: dates go to your calendar (and Google Calendar), weights to Grades, days off out of your timetable. Past dates and ones already in your calendar start unticked.
- **✉️ Gmail (read-only).** Connect it in **Settings → Hub & calendar → Gmail** and Ask Claude can search and read your email: *"anything from my professors this week?"*, *"did the career center send the fair details?"*. It can't send, delete or change anything, and it treats what emails say as information, not instructions. Deadlines it finds go on an approval card like everything else.
- **🎓 Canvas.** What's due (with submitted / missing status), new announcements and your current grade in each course, in Home, the calendar and Grades, and Ask Claude can read them (*"what's due on Canvas this week?"*, *"what's my grade breakdown in Econ?"*). Tick things off in Due soon. It only reads Canvas; it never submits anything. Setup takes about 5 minutes, once: see [Canvas](#6-canvas-optional).
- **Events.** All your event lists on one page: the campus calendar, your school's and department's event pages, clubs, the career center. Paste a page or its iCal / RSS link (university Localist calendars and pages with event data work too). **Georgetown is built in:** the university calendar (events.georgetown.edu) and HoyaLink clubs are added on first open, and *Calendars & feeds* has one-click lists for Student events, Careers, Lectures, Social, Registrar dates, SFS, McCourt and GHD. An event that's in more than one list shows once. Search them, filter by list, add the ones you want to your calendar in one click (they sync to Google Calendar), or hide them. The next few days also show on Today, and the calendar can show them all (tick *Event lists*).
- **Activities.** Clubs, teams, a job or volunteering, each with its regular times, a to-do list and its events. **Events and sign-ups** tracks talks, fairs and trips: whether you're going, and the date to register by.
- **Registration.** Plan next term: list course options with their sections and times, mark them wishlist / planned / registered / waitlisted, see clashes, your week and your credits against a goal. Keep registration dates (they go on the calendar). Once registered, **Turn registered courses into my courses** creates them with their class times.
- **Grades.** Weighted categories from the syllabus, every graded piece of work, the running percentage and letter per course, term and cumulative GPA, and *"what do I need on the rest for an A?"*.
- **Two-way Google Calendar sync** (optional, see setup step 4). Events, exams, deadlines and sign-ups you add go into your Google Calendar, and changes you make there come back. Your Google events show in the hub. Optionally your timetable is added as weekly events until the term ends.

**📕 Closed or 🌐 Open assistant (your choice, per course)**
- **Closed** answers only from your course sources, your notes, sketch and transcript. If your material doesn't cover something, it says so instead of guessing. Good for exam prep and courses with their own notation.
- **Open** uses your course material first, then adds general knowledge, clearly labelled. Optionally (Settings) it can also **search the web**, with 🌐 citations to the pages it used.
- Switch with the toggle in the Ask panel or **Ctrl Alt O**. The choice applies to answers, review tools, live summaries and the Study hub.

**While you take notes (live class)**
- **Charts, diagrams and pictures.** **Insert → Chart** makes a bar, line or pie chart: type or paste "label, value" rows, or describe it and the AI draws it from your notes and course material. **Insert → Diagram** makes flowcharts, cycles, mind maps, timelines and sequence diagrams: describe it, start from a template, or edit the code. Click **Edit** on any chart or diagram to change it. Paste, drop or insert pictures and screenshots straight into your notes, and send a Draw page to your notes with **To notes**. Diagrams are stored as [Mermaid](https://mermaid.js.org) text, so the assistant can read them.
- **Resize pictures, charts and diagrams.** Hover over one and drag the blue handle on its right edge; the size is shown as a percentage of the page while you drag. Double-click the handle to go back to the natural size. Sizes are kept when you reload, export or rewrite.
- **Rewrite and standardize.** ⋯ → Rewrite and standardize notes (also in the / menu and the command palette). The AI reads the lecture's notes and rewrites them in one format: **Standard** (the same layout for every lecture: overview, topics, bullets, key terms, takeaways, to-dos), **Outline**, **Cornell**, **Concise** or **Tidy only** (keeps your wording). Add your own instructions, optionally let it fill small gaps from the course material (marked *(added)*), compare with the original, then replace your notes or save the result as a new lecture. The old version stays in ⋯ → Restore earlier version.
- **The assistant draws too.** When a picture makes things clearer (a process, cycle, hierarchy, timeline or numbers), answers and the live AI notes include a diagram or chart. Hover over it and click **Add to notes** to keep it.
- **Writes the way you type.** Lists continue on Enter, Tab indents, `- ` starts a bullet, `1. ` a numbered list, `[ ] ` a checkbox, `## ` a heading. Smart symbols turn `->` into →, `!=` into ≠, `>=` into ≥. Type `/` for a quick insert menu. Your notes are also kept as Markdown behind the scenes, so the assistant, search, flashcards and exports read them cleanly.
- **Class timer and timestamps.** Press **▶ Start class**, then **Ctrl ;** stamps `[12:34]` into your notes.
- **One-key markers.** **Alt I** ⭐ important · **Alt Q** ❓ confusing (explain later) · **Alt A** 📌 assignment or exam info · **Alt D** `term :: definition` (becomes a flashcard).
- **Ask without leaving your notes.** **Ctrl K** jumps to the Ask box and brings any selected text along. **Esc** jumps back. **Ctrl E** explains the line you're on while your cursor stays in your notes.
- **The assistant reads your Google Drive.** Once Google Drive is set up (Settings → Google Drive), the assistant can search your whole Drive and read Google Docs, Slides, Sheets, PDFs, Word and PowerPoint files while it answers, not only the course's linked folders. Ask about "my study guide" or paste a Docs link into your question. What it reads is cited like your sources; a citation's **Add to course sources** keeps that file with the course. You can also add single Drive files to a course in the Sources tab (**＋ Add a file**); they stay up to date when you sync.
- **Answers grounded in your course.** Answers use your course sources and cite them with numbered chips. Click a chip to see the exact quote, the page or slide, and open the source. If your sources don't cover something, the assistant says so before answering from general knowledge.
- **Quick or Deep answers.** Quick (the default in class) gives a 1–2 sentence answer plus a few bullets. Deep is for studying. Toggle with **Ctrl Shift D**. Settings → Assistant → *Model for Quick answers* can give Quick answers a faster model (for example Haiku) so they arrive sooner in class; Deep answers and study tools keep the main model.
- **The assistant knows the whole lecture.** It always sees the last few minutes of the lecture (also after class, counted back from the end of the recording), the words being spoken right now, and the earlier passages that match your question, so "what did she say about osmosis at the start?" works an hour later. Short lectures are sent in full. Follow-ups like "why?" use your previous question to find the right passage. The summary and other lecture tools read the whole lecture.
- **Faster, cheaper long chats.** Earlier questions and answers are replayed as plain text, without their old snapshots of your notes and transcript, so a long conversation stays quick.
- **Questions remember when you asked them.** While recording, each question shows the lecture time; click it to open the transcript there and play the recording from just before. In an empty Ask box, **↑** brings back your last question.
- **🎙️ Record + live transcript.** One button records the lecture audio (saved on your device) and transcribes it live, in **any browser**. Chrome and Edge can use their built-in speech service; every other browser (Safari, Firefox, Brave, Arc, iPad) uses the **on-device engine**: the Whisper speech model running privately in your browser, a few seconds behind the speaker. The model downloads once (≈80 MB) and is cached. If the built-in service fails, the app switches engines by itself and the recording never stops. Choose the engine and model size in ⚙️ Settings. The assistant hears the last few minutes, so "what did she just say?" works. **Ctrl Shift U** gives a ⏪ *Catch me up* summary.
- **A transcript you can read.** Phrases are grouped into paragraphs with one time each, tidied (capital letters, full stops, no "the the"), and repeats from the speech service are dropped. **Search the transcript** above it (Enter jumps to the next match), and click any sentence to add it to your notes.
- **Replay any moment.** Click a paragraph's time in the transcript, or a `[12:34]` timestamp in the Read view, to play the recording from there (**Ctrl Alt P** plays the timestamp on your current line). Playback at 1–2×, download the audio.
- **Mine, Split and Combined.** Switch at the top of the page. **Mine** is just your own notes. **Split** shows your notes on the left and the AI's notes on the right: while you record, the AI writes formatted notes there about every 30 seconds (adjustable in Settings), with a heading per topic and its timestamp, bullets, **key terms**, `term :: definition` lines that become flashcards, formulas, diagrams and ⭐ / 📌 markers, and your own page stays yours. **Combined** merges both into one set of notes, keeping everything you wrote in your own words; it updates when either side changed, and you can copy it or save it as a new lecture. If you prefer the AI to write straight into your page (with a thin blue bar), choose that in Settings → AI notes go.
- **Move older AI parts.** In Split view, **Move AI parts here** moves anything the AI wrote into your page earlier over to the AI pane. A lecture that has a separate AI notes page can still be merged into one page from the AI pane's ⋯ menu.
- **Tables you can edit.** Click into a table for a small bar: add rows above or below, add columns left or right, delete a row or column, header row on/off, merge or split cells, reset widths, delete the table. Drag a column's edge to resize it.
- **Brief, Balanced or Detailed AI notes.** Choose how much the AI writes, next to *AI writes notes with me* in the Lecture tab or in Settings → AI notes. Brief (the default) keeps to the main points.
- **A cheaper model for live work.** The AI notes and live summaries written every few seconds during class use their own model, **Claude Haiku 5.5** by default: fast and much cheaper for a long lecture. Answers, study tools, Finish lecture and the Combined notes keep using your main model. Change it in Settings → AI notes → Model for live notes.
- **✨ Live summaries.** Every few minutes while you record (or when you press *Summarize* in the **Lecture** tab), the live summary adds a short summary of what was just covered, the **key terms** (one click → flashcard), **points missing from your notes** (one click → added), and a question worth asking.
- **View your sources in a window.** In the Sources tab, the eye button (or a citation chip's *Open*) shows a source in a floating window you can move and resize while you keep writing. Uploaded PDFs show their pages as they look, pictures as pictures, Drive files through Drive's preview, and every source as searchable text. (Files added before this update show as text; add them again to see the original.)
- **"Today's material."** Star the sources for the current lecture (today's slides, the reading). They get priority in answers.
- Insert any answer into your notes as a quote block with its citations.

**After class**
- **Finish lecture** (⋯ menu, or the command palette) wraps up the lecture in one step: it stops the recording, writes the last AI notes, builds the Combined notes, writes a study summary (one click puts it at the top of your notes), suggests flashcards from your `term :: definition` lines and the lecture, and lists the lecture's to-dos and 📌 items. Each step runs on its own, so one failing doesn't stop the rest. When you pause a class that ran for more than 15 minutes, the app offers it.
- **Clean transcript from the recording.** The live transcript is written in a hurry. After class, **Make clean transcript** (under Recordings in the Lecture tab) transcribes the saved recordings again on your device with the Whisper model, with the whole audio and no rushing, which is usually more accurate. Times stay linked to the audio, so clicking a passage still plays that moment. The live version is kept: **Back to live transcript** switches back. Nothing leaves your device.
- From the command palette (**Ctrl P**): Summarize lecture · **What did I miss?** (compares your notes with today's material and the transcript) · Explain my ❓ questions · Quiz me (answers hidden until you click) · Clean up my notes (reorganizes them; one click to replace, with undo).
- **Flashcards.** Make them from a lecture with AI, or from your own `term :: definition` lines. Review with spaced repetition (keys 1–4), or cram.

**🎓 Study hub (across lectures)**
- Open it from **Home → Today → Study hub** or the command palette. Pick any set of lectures, then: **Study guide**, **One-page cheat sheet** or **🧪 Practice test** (interactive multiple choice, scored instantly with explanations; missed questions become flashcards in one click). For anything else, ask the assistant.

**Design**
- The side panel has three tabs: **Assistant** (chat; results of summaries and other tools show here too), **Lecture** (recording, live transcript and live summary) and **Sources**. Alt+1, Alt+2 and Alt+3 switch between them.
- A quiet, Apple-inspired interface: system font, neutral greys, one accent colour, line icons instead of emoji, a translucent sidebar and a centred, page-like writing area. Light and dark mode.

**Quality of life**
- **⏺ Record class**: one button starts the class timer, the recording and the live transcript together, and shows the elapsed time. (Prefer the timer alone? Settings → Lecture capture.)
- **Resize everything**: drag the edge of the sidebar, the assistant panel, the line between your notes and the AI notes in Split view, and the bar above the transcript. Sizes are remembered; double-click an edge to reset it, or Settings → Appearance & layout → Reset all.
- **Your colours**: Settings → Appearance & layout picks the Record button's colour and the app's accent colour (presets or any colour), the notes page width (Normal, Wide, Full) and the transcript text size.
- **Settings** are grouped into sections with a search box, and every change saves at once.
- **Search everything (Ctrl+P)**: type to run any command, jump to any lecture in any course, or search your notes, the AI notes and the **transcripts** of every lecture in every course. A notes match opens the lecture at that line; a transcript match opens the transcript at that moment, highlights it and plays the recording from there.
- **"/" menu**: type `/` at the start of a line to insert a heading, checkbox, definition (→ flashcard), deadline, timestamp, math, table, quote or code block.
- **Lecture list**: a preview line for each lecture, grouped into This week / Last week / by month; pin lectures to the top; ⋯ (or right-click) to rename, duplicate, move to another course or delete, with **Undo**.
- **Picks up where you left off**: each lecture remembers your cursor and scroll position.
- **Next setup step** in one line in the sidebar until you're set up; 📴 offline indicator (notes keep saving; online features pause).
- **📌 Deadlines & to-dos** (Home → Today, or the command palette): every 📌 line and unchecked `- [ ]` box from all lectures in one list, with dates detected automatically ("due Mar 14", "by Friday", "5/3"), overdue / this-week badges, and 📅 *Add to Google Calendar*.
- **🍅 Focus timer** (Pomodoro, adjustable) with a chime and notification.
- **Installable app (PWA)**: install it from the browser (address bar → Install) on a laptop, tablet or phone; it opens offline for reading and writing notes.
- Autosave on every keystroke, version history (⋯ → Restore earlier version), full-text search across lectures, focus mode (**Ctrl \\**), dark mode, adjustable font, resizable panel.
- Save a lecture to Google Drive as a Google Doc (`Class Notes/<Course>/`), with optional auto-update. Also: download Markdown, print to PDF, export or import a full backup.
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

Then in each course, open **📚 Sources → ＋ Link folder**, pick the course folder (or paste its Drive link), and it syncs. Click **⟳ Sync now** when new files appear.

**Whole folders, not single files.** Link a Drive folder and every readable file inside it is read, sub-folders included; **Sync now** picks up new and changed files. No Drive setup? In **Sources → Add from this computer**, click **Choose folder** (or drop a folder) to read a whole folder from your computer, for example your Google Drive for desktop folder. Google Docs, Slides and Sheets in that folder are only shortcuts on your computer, so link those through Drive instead.

**Supported files:** PDF, Google Docs, Google Slides, Google Sheets (first sheet), Word (.docx), PowerPoint (.pptx, including speaker notes), text, Markdown, CSV and HTML. Scanned PDFs without a text layer show ⚠️ "no text". Run them through OCR first (Drive: right-click → Open with Google Docs).

You can also skip Drive entirely: drop files into the Sources tab, or paste text such as an e-class announcement or the syllabus.

### 4. Google Calendar (optional, for two-way sync)
Uses the same Google Cloud project and Client ID as Drive:
1. **APIs & Services → Library**: search **Google Calendar API** and click **Enable**.
2. **OAuth consent screen → Data access / Scopes**: add `.../auth/calendar.events` and `.../auth/calendar.readonly`.
   **Audience / Test users**: add every Google account you'll sign in with (e.g. your personal and your school account).
   If you just enabled the API, give it a few minutes; the app's error message has a button that opens the right page.
3. In the app: **Home → Google Calendar** (top right), or **⚙️ Settings → Hub & calendar → Connect Google Calendar**. Allow calendar access when Google asks.

**More calendars and accounts.** In **Calendar → ⚙️ (Calendars & event lists)** tick any calendar your account can see (shared or subscribed ones too), and **Add another Google account** to show a second account's calendars read-only. School accounts sometimes block apps their IT hasn't approved; if yours does, share that calendar with your personal account in Google Calendar (Settings → the calendar → Share with specific people) and tick it instead.

**Event lists from sites that block other pages.** Most event lists are read straight from your browser. A site that doesn't allow that can be added to `feeds.json` in this repository: the GitHub Pages build fetches those every 4 hours and publishes a copy next to the app, which the app uses automatically.

The hub writes to your main (primary) calendar. It only changes events it created itself (they say "Added from Class Notes"); your other events are shown read-only. To add your class times as weekly events, set the term dates in **Home → Schedule** and tick **Add my timetable to Google Calendar**.

### 5. Gmail (optional, read-only)
Uses the same Google Cloud project and Client ID:
1. **APIs & Services → Library**: search **Gmail API** and click **Enable**.
2. **OAuth consent screen → Data access**: add `.../auth/gmail.readonly`. Google marks this scope as restricted: while your app is in *Testing* with yourself as a test user, it works, with a one-time "unverified app" warning.
3. In the app: **Settings → Hub & calendar → Connect Gmail**, and tick the Gmail box when Google asks.

It reads the Google account you're signed in with. School accounts often block this: forward your school mail to a personal Gmail and connect that one instead.

### 6. Canvas (optional)
Canvas doesn't let web apps read it from the browser, so you make a small **bridge**: a Google Apps Script in your own Google account that reads Canvas with your Canvas access token and hands the data to the app. Your token stays in your script; the app only stores the script's address and a private key.
1. In the app: **Home → Calendar → ⚙️ → Connect Canvas** (or Settings → Hub & calendar, or Ctrl P → *Canvas*). Type your Canvas address.
2. In Canvas: **Account → Settings → Approved integrations → + New access token**. Copy the token.
3. Click **Copy the script**, then **Open Apps Script** (a new project). Paste the script over everything, paste your token after `CANVAS_TOKEN =`, and save. (Optional: pick `testSetup` and press ▶ Run to check it.)
4. **Deploy → New deployment → Web app**, *Execute as* **Me**, *Who has access* **Anyone**. Allow access (Google says it hasn't verified the app because it's your own script: Advanced → Go to …). Copy the **Web app URL** (it ends in `/exec`) and paste it into the app.

Use your personal Google account for the script; school accounts usually can't choose *Anyone*. The dialog lets you link each Canvas course to your course here (it guesses by name and course code). If your school has turned off access tokens, use Canvas → Calendar → **Calendar feed** instead: add that link in Google Calendar (Other calendars → From URL) and connect Google Calendar here.

If you change the script later (a new token, say), use **Deploy → Manage deployments → ✎ → New version** so the address stays the same.

---

## A good in-class routine
1. Open the course and click **＋ New lecture** (title it). ⭐ Star today's slides in **Sources**.
2. **▶ Start class** and **🎙️** (allow the microphone). Only record where your school and lecturer allow it.
3. Type in short bullets, or switch to **✏️ Draw** to handwrite and annotate pasted slides. Hit **Alt Q** on anything confusing, and keep going. Glance at **✨ Live** for summaries and missed points.
4. Need an answer now? Press **Ctrl E** on the line, or **Ctrl K** and type. Click **↳ Insert in notes** if it's worth keeping.
5. Zoned out? **Ctrl Shift U**.
6. After class: **Explain my ❓ questions**, then **What did I miss?**, then **🃏 Make flashcards**. Review cards daily from the sidebar.
7. Before the exam: **🎓 Study hub** → study guide, cheat sheet and practice tests.

## Privacy
- **Where your data lives.** There is no server behind this app. Notes, drawings, pictures, sources, transcripts, recordings and flashcards live in your browser's IndexedDB on this device; settings (including your API key) in its local storage. AI requests go straight from your browser to Anthropic with your key.
- **Keep your library in Google Drive (recommended).** Click the cloud icon at the bottom left, or Settings → Google Drive → *Keep my library in my Google Drive*. Your courses, lectures (with pictures and drawings), course files, flashcards and, if you like, recordings are saved to **Class Notes/App library** in your own Drive and kept in sync on every device where you open the app and sign in (add the same Google Client ID there). It syncs every few minutes while you're signed in and when you leave the page; the cloud icon shows the state (green: synced, grey: click to sign in, red: a problem). If the same lecture was edited on two devices, the newer version is kept and the other is in ⋯ → Restore earlier version. Your API key and settings are not uploaded.
- You can also use **Settings → Your data → Export backup** for a single backup file (everything except audio recordings).
- **Protected storage and weekly backups.** The app asks the browser to mark its storage as persistent, so it isn't cleared when the disk runs low (installing the app helps; Settings → Your data shows whether it worked). Once a week, if your library isn't already kept in Drive, the app saves a backup to **Class Notes/Backups** in your Drive when you're signed in (the newest 6 are kept), or otherwise reminds you once with a one-click **Back up now**.
- **Something not working?** Settings → Your data → **Copy diagnostics** (or the command palette) copies a short report of recent errors and your setup to paste into a message. It never includes your API key, notes or transcripts.
- With **Web** switched on in the Assistant (the globe button next to Closed / Open), your question is used to search the web through the Anthropic API, and answers cite the pages. It works in Closed courses too, for the questions you ask while it's on. Web search must be enabled for your Anthropic account (Console, organization settings); if it isn't, the app tells you and answers without it.
- When you ask a question, the relevant course material, your current notes and the recent transcript are sent to the Anthropic API to produce the answer.
- Live transcription uses your browser's built-in speech recognition. In Chrome, that sends audio to Google's speech service.
- Google access is read-only for your files. The app can write only the note files it creates itself.
- **Gmail**: emails are read only when you ask Ask Claude something that needs them, and the parts it reads are sent to Anthropic with your question. Nothing is stored.
- **Canvas** data goes from Canvas to your own Apps Script and from there to your browser, and is cached on this device. Disconnecting clears it and the key; delete the Apps Script project too (and the token in Canvas) if you won't reconnect.

## Development
- `npm run dev` / `npm run build` / `npm run preview`. Vite + vanilla JS, no framework.
- `src/main.js`: start-up, shared state and DOM references · `src/app/*.js`: the interface, one module per area (`lectures`, `transcript`, `chat`, `sources`, `settings-ui`, `ainotes`, `audio`, `palette`, `finish`, `wire`…) · `src/diag.js`: diagnostics log · `src/safety.js`: persistent storage and backups · `src/ondevice.js` + `src/stt-worker.js`: on-device Whisper (live and after class) · `src/ink.js`: freehand drawing · `src/recorder.js`: lecture audio · `src/editor.js`: editor behaviours · `src/ai.js`: Claude requests (citations via search-result blocks, prompt caching, streaming) · `src/drive.js`: Google Drive · `src/extract.js`: file → text · `src/retrieval.js`: BM25 passage search · `src/speech.js`: live transcript · `src/store.js`: IndexedDB.

## Ideas for later
Things that would fit well next, roughly in order of usefulness:
- **Speaker labels** in the clean transcript (lecturer vs. questions from the room).
- **Annotate PDF slides directly**: open a Drive PDF page by page in Draw view instead of pasting screenshots.
- **Shared course notebooks** with classmates (merge notes, compare what each person caught).
- **Calendar import**: pull your timetable from Google Calendar so the right course and lecture open automatically when class starts.
- **Equation and diagram tools** in Draw view (shape recognition, straight lines, LaTeX stamps).
