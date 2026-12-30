# Recall (previously Dept. Q. Bank)

A professional, offline-first medical question bank for ZNU Med students.
Built with plain HTML, CSS, and JavaScript, with no build step. It works fully as a guest in the browser. Optional accounts and cloud sync run on Cloudflare Pages Functions, a Cloudflare D1 database and Firebase sign-in (see [Cloud Sync and Accounts](#cloud-sync-and-accounts)).

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Live Demo](#live-demo)
- [Installation](#installation)
- [Deployment](#deployment-to-github-pages)
- [Cloud Sync and Accounts](#cloud-sync-and-accounts)
- [Repository Structure](#repository-structure)
- [Exam Types](#exam-types)
- [Adding Questions](#adding-questions)
- [Crediting a Professor](#crediting-a-professor)
- [Marking a Module as Ongoing](#marking-a-module-as-ongoing)
- [Adding Redline Data Links](#adding-redline-data-links)
- [JSON Question Format](#json-question-format)
- [Adding a New Module](#adding-a-new-module)
- [Adding a New Subject](#adding-a-new-subject)
- [Customisation](#customisation)
- [Interface Standards](#interface-standards)
- [Admin Dashboard](#admin-dashboard)
- [LocalStorage Data](#localstorage-data)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)
- [Licence](#licence)

---

## Overview

Recall is a self-hosted medical question bank platform for practising multiple-choice questions across five medical modules:

| Module | Full Title |
|--------|-----------|
| CPM | Cardio-Pulmonary Medicine |
| GIT | Gastrointestinal Tract |
| CNS | Central Nervous System |
| ENDO & REPRO | Endocrinology & Reproductive |
| Urinary | Urinary System |

Each module has four exam types, listed on the module page in this order: **Final Exam**, **End Module Exam**, **TBL Exam** and **Lecture Questions**. A type only appears on a module page once it has at least one visible question. Each type has the same four subjects (Anatomy, Physiology, Biochemistry, Histology), topics and questions, and behaves the same way (full exam, topic exams, retry, incorrect list, cloud sync).

There are also two **Last Year** types, `final_exam_last_year` (Last Year Final Exam) and `end_module_last_year` (Last Year End Module Exam). Each is **one exam per module**, with no subjects or topics: it is stored as the single topic `exam` (file `data/<MODULE>/<type>/exam/exam.json`). They are not sections: when the exam has a visible question, the module page shows one extra button, "Start Last Year Final Exam" (or "End Module Exam"), directly under the matching "Start Full ..." button, in the same design; it opens that exam's start page. In the admin dashboard use **Add** on the module page, add its questions, then switch it on (it starts hidden). In `config/modules.json` an exam type with `"variantOf": "final_exam"` is a button of that type instead of a section; the code adds the built-in pseudo-subject `exam` itself, so the config needs no entry for it.

All question content lives in plain JSON files. Adding or updating questions requires only editing JSON files — no coding knowledge needed.

---

## Features

- Professional medical Q-bank interface, in the style of UWorld or AMBOSS
- Full exam engine with immediate feedback or end-of-exam review mode
- Question number box: green once answered correctly, red once answered wrongly, a gold ring on saved questions; it scrolls inside the sidebar and keeps its place from question to question
- Save questions (star) for later review
- Incorrect questions automatically saved to a review bank
- Dashboard analytics: questions solved, accuracy, and total study time
- Per-module progress rings with completion count and average score
- Resume card under "Progress" on the dashboard: one tap anywhere on the card continues the exam (the small X abandons it)
- Interface that scales itself to the screen: the same proportions on a phone, a laptop and a 1920px monitor, with nothing to zoom
- Four exam types per module (Final Exam, End Module Exam, TBL Exam, Lecture Questions) plus a one-exam **Last Year** button under the Final and End Module "Start Full ..." buttons; see [Exam Types](#exam-types)
- Admin dashboard (`admin.html`) for owners and admins: overview, content manager (questions, topics, Last Year exams, Redline Data links, visibility), students, retention, system. Edits are staged and saved as one commit, with a bar for Save / Discard / Review on every tab
- Results page: score ring (correct / incorrect / skipped) and how this attempt compares with the previous one of the same exam; **By topic** (multi-topic exams: accuracy per topic, weakest first; tap a topic to review only it); filter chips (All / Incorrect / Skipped / Saved); a quiet list of every question that opens on tap to show your answer, the right answer and the explanation, with a Save button on each
- Results card: **Retry incorrect** (wide button, with the count) and **Retry exam** (compact button beside it) sit at the bottom of the card; a score of 100% says "Excellent" instead of "Exam complete"; on a phone the four numbers are one compact strip. Tapping a question shows every choice with the right one and your wrong pick marked, as on the Incorrect page
- **Retry incorrect** on a topic (from the results page, or from the topic page with a count badge): a practice exam made of that topic's wrong questions. Afterwards you see the results page of the **whole topic, updated** (retried questions take their new result, the score and the topic's last score follow). Several topics at once (custom exam) get a results page of their own
- Topic page: an exam card (question count, the professor's badge in its corner, Start exam; after an attempt "Retry exam" and "Retry incorrect" with a count badge, side by side), a **Continue** card when you left that topic's exam half-way (the dashboard's card with an arrow, the whole card is the button; its own record, so it stays even if you start other exams meanwhile; on a computer it sits above the Stats list), and a **Stats** list (View last attempt, Incorrect, Saved, Last score). Starting over while an unfinished attempt is waiting asks first and then discards it (there is no separate abandon button)
- **View last attempt** (Stats list on a topic page; the chart button on a full-exam page): opens the results page of your last attempt at that topic or exam, kept on this device
- Refreshing the page (or coming back to the tab) in the middle of an exam continues it: answers, flags and the question you were on are kept
- **Full-exam start pages** (a whole subject or a whole module) have the same Stats list and exam card as a topic page (tighter), and a list of the topics included with check marks, **all ticked at first**: untick topics to leave them out (a module exam lists its subjects, each opens to its topics). **View last attempt** there (and on the custom exam page) opens the list of every stored attempt, newest first, each with its score and the topics it covered; tapping one opens that attempt's results
- **Start a custom exam** (Incorrect page) opens a page where you pick which topics with incorrect questions to practise: modules open to subjects, subjects to topics, each topic has a check mark, **nothing ticked until you tick it**. **Master incorrect Qs exam** (Incorrect page of a topic, subject or module) practises exactly those incorrect questions. Answering one correctly does not remove it from the Incorrect list (use "Mark as mastered")
- Drop-down menus (module, subject, order) are the app's own menus: a popover on a computer, a small bottom sheet on a phone
- Incorrect and Saved pages can be ordered: newest first (default), oldest first, or grouped by topic
- In a multi-topic exam the topic of each question is blurred until you press it (so it cannot hint at the answer, but is one tap away when you want to look it up in a textbook)
- Search functionality
- Light and dark themes
- Mobile-first responsive design
- Works without an account (guest mode); progress is saved in browser LocalStorage
- Optional accounts (Google or email) with cloud sync of progress, incorrect questions, saved questions and exam history across devices
- Guest progress can be added to an account when signing in; Reset progress and Delete account are in the account window

---

## Live Demo

After deploying to GitHub Pages, your URL will be:

```
https://<your-username>.github.io/<repository-name>/
```

---

## Installation

### Option 1 — Run Locally

```bash
# 1. Clone the repository
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>

# 2. Serve locally (required — the file:// protocol blocks fetch() calls)
# Python 3:
python -m http.server 8000

# Node.js (npx):
npx serve .

# Then open: http://localhost:8000
```

Note: do not open `index.html` directly from the file system (`file://`). Browsers block `fetch()` on `file://` URLs. Always use a local server.

### Option 2 — Deploy to GitHub Pages (recommended)

See [Deployment to GitHub Pages](#deployment-to-github-pages).

---

## Deployment to GitHub Pages

The question bank itself runs on any static host, including GitHub Pages. **Accounts and cloud sync need Cloudflare Pages** (the `functions/` folder only runs there). The live site is `https://recall-med.pages.dev`, deployed automatically from the `main` branch of `recall-med/recall4`. Cloudflare Pages needs no build step for this project.

1. Fork or push this repository to your GitHub account.

2. Go to your repository on GitHub, then Settings, then Pages.

3. Under Source, select Deploy from a branch.

4. Select the main branch and the / (root) folder, then click Save.

5. After a minute, your site will be live at:
   ```
   https://<your-username>.github.io/<repository-name>/
   ```

6. To update questions, edit the JSON files and push. GitHub Pages will deploy the changes automatically.

---

## Repository Structure

```
/
├── index.html              Single-page app entry point
├── admin.html              Admin dashboard (owners and admins only)
├── _headers                Safe response headers for Cloudflare Pages
├── README.md
│
├── assets/
│   ├── css/
│   │   ├── styles.css      All styles of the app (colours, fonts, the one scale value). Every length is rem
│   │   ├── account.css     Account window, loading cover and notification colours
│   │   ├── ops.css         Maintenance gate, dashboard notice, admin usage meters
│   │   └── console.css     Admin dashboard only (class names start with rc-)
│   └── js/
│       ├── app.js          Main application controller and navigation
│       ├── ops.js          Reads the ops switches in sync-config.json (High-load mode, notice, maintenance gate); loads before sync.js
│       ├── sync.js         Cloud sync engine and account window (loads after exam.js)
│       ├── layers.js       Pop-up windows: open/close motion, Back-button support, the confirmation window
│       ├── auth.js         Firebase sign-in (loaded on demand by sync.js)
│       ├── storage.js      LocalStorage persistence layer
│       ├── exam.js         Exam engine (loading, scoring, state)
│       ├── ui.js           UI rendering functions
│       └── ui-skeletons.js Loading skeletons (adds to UI; loads after ui.js)
│
├── config/
│   ├── modules.json        Site configuration, modules, subjects
│   └── sync-config.json    Cloud sync switch (cloudEnabled), quota switches, and the ops switches (highLoad, notice, maintenance: edit them from the admin System tab)
│
├── functions/              Cloudflare Pages Functions (the /api backend)
│   ├── _lib/               Shared code: auth, database, GitHub (incl. one-commit writes), admin change rules (adminops.js)
│   └── api/                sync, session, account, reset and admin/ (summary, config, question, commit, students, retention)
├── db/schema.sql           Database tables for Cloudflare D1 (db/migrate-*.sql: one-off upgrades; newest migrate-ops-round.sql)
├── backend-tests/          Automated tests for the backend and the sync front end
├── BACKEND_GUIDE.md        How the backend works, how to extend it, project status
│
└── data/
    └── <MODULE>/                       e.g. CPM, GIT, CNS, ENDO_REPRO, URINARY
        ├── <exam_type>/                final_exam, end_module, tbl_exam or lecture_questions
        │   └── <subject>/              anatomy, physiology, biochemistry, histology
        │       └── <topic>.json        one file per topic (sub-subject)
        └── <last_year_type>/exam/exam.json    final_exam_last_year or end_module_last_year: ONE file, no subjects or topics
```

---

## Exam Types

`config/modules.json` lists the exam types in `examTypes`; their order is the order on every module page.

| Id | Shown as | On the module page |
|----|----------|--------------------|
| `final_exam` | Final Exam | A section with its subjects, a "Start Full Final Exam" button and, under it, the Last Year button when that exists |
| `end_module` | End Module Exam | The same, with "Start Full End Module Exam" |
| `tbl_exam` | TBL Exam | A section like the two above |
| `lecture_questions` | Lecture Questions | A section like the two above |
| `final_exam_last_year` | Last Year Final Exam | Not a section: one button under "Start Full Final Exam" |
| `end_module_last_year` | Last Year End Module Exam | Not a section: one button under "Start Full End Module Exam" |

- The first four behave identically (subjects, topics, full exams, retry, incorrect list, saved questions, cloud sync). A section only appears once it has at least one visible question.
- A **Last Year** type is **one exam per module**, with no subjects and no topics. Its questions live in `data/<MODULE>/<type>/exam/exam.json` and it is listed in the config as the single topic `exam` under `subSubjects.<type>.exam`:
  ```json
  "final_exam_last_year": { "exam": [ { "id": "exam", "label": "Last Year Final Exam", "hidden": true } ] }
  ```
  The button appears only when the exam has a visible question, is styled like "Start Full ...", and opens that exam's page (Start, Retry, last attempt). The easiest way to create it is the admin dashboard (Content, open the module, **Add** under the Last Year type, add questions, switch it on). An exam type with `"variantOf": "final_exam"` in `examTypes` is a Last Year type of that parent.
- New topics and new Last Year exams start **hidden**: students see nothing until an admin switches them on (see [Hiding a Module or Topic](#hiding-a-module-or-topic)).
- To add another ordinary exam type: add it to `examTypes` (`id` of letters, digits, `_` and `-`, up to 40 characters; `label`; `description`; `color`), add an entry with an empty list per subject to every module's `subSubjects`, and create `data/<MODULE>/<id>/` folders. Nothing else changes.

---

## Adding Questions

Questions are organised as **module → exam type → subject → topic**. Each topic has its own JSON file and its own entry in `config/modules.json`. A topic only appears in the app once it has at least one question.

### Step-by-step: adding a new topic

1. Create the data file at:
   ```
   data/<MODULE>/<exam_type>/<subject>/<topic_id>.json
   ```
   For example: `data/CNS/end_module/anatomy/spinal_cord.json` (or `data/CNS/tbl_exam/...` and `data/CNS/lecture_questions/...`). For a Last Year exam there is no subject or topic: the file is always `data/CNS/final_exam_last_year/exam/exam.json` (or `end_module_last_year`)

2. Put the questions in it (see [JSON Question Format](#json-question-format)):
   ```json
   {
     "meta": {
       "module": "CNS",
       "examType": "end_module",
       "subject": "anatomy",
       "subSubject": "spinal_cord",
       "totalQuestions": 23
     },
     "questions": [ ... ]
   }
   ```

3. Register the topic in `config/modules.json`. Find the module, then `subSubjects` → exam type → subject, and add an entry:
   ```json
   {
     "id": "spinal_cord",
     "label": "Spinal Cord",
     "icon": "brain",
     "professor": "Prof. Samaa"
   }
   ```
   - `id` must match the JSON file name (without `.json`).
   - `label` is the name shown in the app.
   - `professor` is optional, see [Crediting a Professor](#crediting-a-professor).

4. Push to GitHub.

### Step-by-step: adding questions to an existing topic

1. Open the topic's JSON file, e.g. `data/CPM/final_exam/anatomy/larynx.json`.
2. Add the new question objects at the end of the `"questions"` array.
3. Give each one a unique `"id"` (continue from the last question's id; ids are permanent, so never renumber existing questions).
4. Update `meta.totalQuestions` to the new total.
5. Save and push.

### Single question template

```json
{
  "id": 4,
  "question": "Which structure forms the floor of the fourth ventricle?",
  "options": [
    "Cerebral aqueduct",
    "Rhomboid fossa",
    "Choroid plexus",
    "Tectum"
  ],
  "answer": 1,
  "explanation": "The rhomboid fossa is the diamond-shaped floor of the fourth ventricle, formed by the posterior surfaces of the pons and medulla oblongata. The choroid plexus forms part of the roof."
}
```

### Multiple questions at once

Simply add multiple objects to the array, separated by commas:

```json
{
  "questions": [
    {
      "id": 1,
      "question": "First question?",
      "options": ["A", "B", "C", "D"],
      "answer": 0,
      "explanation": "Explanation for first question."
    },
    {
      "id": 2,
      "question": "Second question?",
      "options": ["A", "B", "C", "D"],
      "answer": 2,
      "explanation": "Explanation for second question."
    }
  ]
}
```

---

## JSON Question Format

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | integer | Yes | Unique identifier within this file. **Permanent:** never renumber or reuse an id, and never move a question to another file, because signed-in students' flags and incorrect answers refer to questions by this id |
| `question` | string | Yes | The question text |
| `options` | string[] | Yes | Exactly 4 answer options (A, B, C, D) |
| `answer` | integer | Yes | Index of the correct option: `0`=A, `1`=B, `2`=C, `3`=D |
| `explanation` | string | Yes | Detailed explanation shown after answering |

Each file is an object with a `meta` block and a `questions` array (the `meta` block records the module, exam type, subject, topic id and `totalQuestions`; keep it up to date when you add or remove questions).

If the source material gives no explanation for a question, use `"Correct answer: C. <option text>"` as the explanation.

### Case-based questions

A question can belong to a clinical case. Write the case at the start of the `question` text, then a blank line, then the question, in exactly this shape (every question of the same case repeats the same case text):

```
Case 2: Collapse after surgery
A 45-year-old woman with known chronic Addison's disease ... drowsy, vomits repeatedly and is cold and clammy.
Examination: BP 70/40 mmHg, pulse 124/min.
Investigations: Na+ 122 mmol/L, K+ 6.6 mmol/L.

Question 1: Which complication has developed?
```

- The first line is `Case <number>: <title>`. Lines after it are the case text; a line that starts with a short label and a colon (`Examination:`, `Investigations:`) is shown as a labelled row under the narrative.
- The exam page shows the case once in a card above the question. It starts open on the first question of a case and folded on the next ones; tapping the card head opens or folds it with the same reveal as a review row (the rules are shared with `.rv__body`, so the two can never drift apart), so the student is not made to re-read it every time.
- Review rows (results page, Incorrect, Saved) show only the question in the row, with `Case N` in front of the meta line; the case card is the first thing inside the opened row, always shown. Search still matches words from the case text.
- A question that does not follow this shape renders exactly as before.

## Crediting a Professor

Every question in this bank comes from a professor's exam guide. To show who wrote a topic's questions, add a `professor` field to the topic's entry in `config/modules.json`:

```json
{ "id": "ventricles", "label": "Ventricles", "icon": "brain", "professor": "Prof. Samaa" }
```

- The text is displayed exactly as written, so include the title yourself (`Prof. Samaa`, `Dr. Hala`).
- It appears as a badge on the topic's card in the topic list and on the topic's start page.
- If the field is missing or empty, no badge is shown.
- Going forward, use this field instead of adding the name to `label`.

---

## Marking a Module as Ongoing

To highlight the module the class is currently studying, add `"ongoing": true` to that module in `config/modules.json`:

```json
{ "id": "CNS", "title": "CNS", "ongoing": true, ... }
```

- The module card shows an **Ongoing** badge.
- An ongoing module is always listed first on the dashboard (the large card on desktop, the first card on phones).
- If the student studies a different module, that module takes the first spot for 1 hour after its last activity, then the ongoing module returns to first. Studying the ongoing module again puts it straight back on top.
- To stop highlighting a module, remove the field or set it to `false`.

---

## Adding Redline Data Links

Each exam section on a module page (Final Exam, End Module Exam, TBL Exam, Lecture Questions) can show a **Redline Data** link that opens the matching data guide in a new tab. Add a `redlineLinks` field to the module in `config/modules.json`, keyed by exam type id:

```json
{
  "id": "CNS",
  "title": "CNS",
  "redlineLinks": {
    "end_module": "https://redlineeducation.pages.dev/guide?id=p7pOoxivzDrBhpoTTq0r",
    "final_exam": "https://redlineeducation.pages.dev/guide?id=XXXXXXXX"
  },
  ...
}
```

- The keys are the exam type ids: `final_exam`, `end_module`, `tbl_exam`, `lecture_questions`. The two Last Year types have no section of their own, so no link.
- Each link appears at the right end of that section's title line, on every screen size.
- Use the full URL, including `https://`.
- If a key is missing or empty, no link is shown for that section. A module with no `redlineLinks` field shows none at all.
- No code changes are needed, and the link is picked up the next time the page loads.
- The admin dashboard edits these links without touching the file: Content, open the module, and each exam type has a **Redline Data link** row with Add link, Edit and Remove (the link must start with `https://`). Like every admin edit it is staged and saved with the Save bar.

---

## Hiding a Module or Topic

Add `"hidden": true` to a module or to a topic entry in `config/modules.json` and students no longer see it; admins still do, with a Hidden badge. Remove the field to show it again. The admin dashboard (Content) does this with switches, and creates new topics and Last Year exams as hidden. This hides items in the app only: the JSON data files remain public web addresses.

---

## Adding a New Module

1. Open `config/modules.json`.

2. Copy one of the existing module objects in the `"modules"` array and add it to the end.

3. Update `id`, `title`, `fullTitle`, `shortTitle`, `description`, `color` and `dataPath`.

4. Create the matching data folder structure:
   ```bash
   mkdir -p data/NEW_MODULE/final_exam data/NEW_MODULE/end_module data/NEW_MODULE/tbl_exam data/NEW_MODULE/lecture_questions
   ```
   (Last Year exams need no folder in advance: the admin dashboard creates `data/NEW_MODULE/<type>/exam/exam.json` when you add one.)

5. Create empty question files for each subject in each exam folder:
   ```json
   { "questions": [] }
   ```

6. Push to GitHub. The new module card will appear automatically on the dashboard.

**Example module object:**
```json
{
  "id": "MSK",
  "title": "MSK",
  "fullTitle": "Musculoskeletal System",
  "shortTitle": "MSK",
  "description": "Musculoskeletal anatomy and pathology questions",
  "color": "#7c3aed",
  "dataPath": "MSK"
}
```

Note: there is no `icon` field. Icons are drawn by the app from the module or subject `id` (`UI.moduleIcon()` and `UI.subjectIcon()` in `assets/js/ui.js`). A new module shows a neutral person icon until you add an SVG for its id to the `moduleIcon` list in `ui.js`. Emoji are not used anywhere on the site.

---

## Adding a New Subject

1. Open `config/modules.json`.

2. Add a new object to the `"subjects"` array:
   ```json
   { "id": "pathology", "label": "Pathology", "color": "#be185d" }
   ```
   (its icon comes from `UI.subjectIcon()` by id, as for modules; until you add one it shows the neutral icon)

3. Add the subject to each module's `subSubjects` list in `config/modules.json` (for every exam type), then add topic files under `data/<MODULE>/<exam_type>/pathology/` as described in [Adding Questions](#adding-questions).

---

## Customisation

### Change the site title

Edit `config/modules.json`:
```json
"siteTitle": "My Q. Bank",
"siteSubtitle": "My Custom Subtitle"
```

Also update `<title>` in `index.html`.

### Change the dashboard heading

The two lines at the top of the students' dashboard are `dashboardTitle` and `dashboardSubtitle` in `config/modules.json`. Easiest: Admin dashboard, System tab, Dashboard heading card. An older file without these keys keeps the old words.

### Change colours

Edit the CSS variables at the top of `assets/css/styles.css`:
```css
:root {
  --primary:       #1d4ed8;  /* main brand colour */
  --success:       #059669;  /* correct answers */
  --danger:        #dc2626;  /* incorrect answers */
  /* ... */
}
```

The same file holds two more colours worth knowing:
```css
--saved:    #A8842C;  /* saved questions: star button, badge, ring in the number box. Dark theme: #D8C58A */
--bar-from: #1B3A6B;  /* every progress bar is one gradient from --bar-from to --bar-to. Dark theme: #203B63 to #3B5B86 (calmer) */
--bar-to:   #3f6dbb;
```

### Interface size

One line near the top of `styles.css` sets the size of the whole interface:
```css
html { font-size: clamp(100%, calc(33.333% + 0.8333vw), 150%); }
```
It is 100% (16px) up to 1280px wide, grows smoothly to 133% at 1920px and stops at 150%. Because every length in the stylesheet is in `rem`, everything (text, spacing, widths) scales together, so a big monitor looks like a phone with the same proportions. The value is a percentage, so a person's own browser text-size setting still applies. To make the interface bigger or smaller everywhere, change the two numbers (`33.333%` is the base, `0.8333vw` the growth).

### Change fonts

Replace the `@import` line at the top of `styles.css` and update the `--font-body` and `--font-mono` variables to your chosen font family names.

### Enable immediate feedback by default

In `config/modules.json`:
```json
"examSettings": {
  "defaultImmediateFeedback": true
}
```

### Enable question randomisation by default

```json
"examSettings": {
  "defaultRandomize": true
}
```

---

## LocalStorage Data

All user progress is stored in the browser's LocalStorage under these keys:

| Key | Contents |
|-----|----------|
| `dqb_stats` | Global statistics (attempted, correct, etc.) |
| `dqb_progress` | Per-subject completion records |
| `dqb_incorrect` | Incorrect questions review bank |
| `dqb_flagged` | Saved questions (the Flag button became Save; the stored name is unchanged) |
| `dqb_exam_history` | Last 100 exam results |
| `dqb_current_exam` | In-progress exam state |
| `dqb_settings` | User preferences |
| `dqb_count_cache` | Remembered question counts per topic, so pages open instantly (not cleared by Reset Progress) |

When cloud sync is on, more keys appear:

| Key | Contents |
|-----|----------|
| `dqb_sync` | Sync bookkeeping for the signed-in account (change versions, queued uploads) |
| `dqb_device_id` | Random id for this browser, used so the server can tell devices apart |
| `dqb_cloud_preview` | Set by opening the site with `?cloud=1`; shows the sign-in button on this device only |
| `dqb_backup_guest` | Copy of progress made before signing in, kept until it is added to an account |
| `dqb_backup_guest_prev` | The previous guest copy, kept as a safety net |
| `dqb_backup_guest_imported` | The guest copy after it was added to an account (never deleted automatically) |
| `dqb_backup_account_<id>` | Leftovers of a different account that was signed in on this device |

Cloud sync is controlled by `config/sync-config.json`. While `cloudEnabled` is `false`, nobody sees a Sign in button. To try it on one device first, open the site once with `?cloud=1` added to the address (`?cloud=0` turns that off again).

To **reset all data** (for development), open the browser console and run:
```javascript
Storage.resetAll(); location.reload();
```

---

## Links and Sharing

Every page has its own address, so a link can be copied, shared or opened in a new tab. The address holds only the public ids that are already in the question files, never anything personal.

| Page | Address |
|---|---|
| Dashboard | `#/` |
| Module | `#/m/CPM` |
| Subject | `#/m/CPM/final_exam/anatomy` |
| Topic | `#/m/CPM/final_exam/anatomy/larynx` |
| Full exam start | `#/m/CPM/final_exam/start?scope=examtype` or `.../anatomy/start?scope=subject` |
| Incorrect, Saved (also per module, subject or topic) | `#/incorrect`, `#/saved`, `#/incorrect/m/CPM/...` |
| Custom exam, Search | `#/custom`, `#/search` |
| A running exam, a result, the list of attempts | the page they belong to plus `/exam`, `/results`, `/attempts` |

- Opening someone else's link shows the public page and only your own data. A link to a result or an exam that is not on your device opens the page it belongs to with a short message. A link never starts an exam.
- Refreshing during an exam continues it in the same tab. Opening the exam address anywhere else opens the topic page, where the Continue card is.
- The app no longer remembers the last page: a fresh visit opens the dashboard. Old links such as `#module` open the dashboard.
- Never put a name, e-mail, score or search text in an address, and never add a `next=` style parameter.

### Back, Forward, scroll and focus (round N2)

- **The Back arrow and the breadcrumbs go up without adding a history entry.** If the parent page is the entry just before, the app steps back to it (`history.back()`); if it is an earlier entry of this tab, it steps back that far (`history.go(-n)`); otherwise (a deep link, a fresh tab, blocked history) it replaces the current entry with the parent page. After an in-app Back, browser Forward returns to the page that was left and browser Back does not return to it. The header brand (it goes to the dashboard) and the Reset progress and Abandon exam confirmations behave the same way: they step back to the dashboard and never add an entry. Cards and buttons that open a page are forward links and add one.
- **Every Back press does something.** A pop-up (the account window, Reset progress, Start a new attempt, Submit with unanswered questions) adds a history entry while it is open and gives it up the moment it starts to close, so the page change that follows adds no hidden extra entry. Submitting an exam replaces the finished exam's entry with the results (one Back press to the page before the exam). A page that cannot be shown steps back to the page it should have led to instead of leaving a duplicate. An entry that an older build left behind is stepped over. The admin page (`admin.html`) follows the same rules: its breadcrumbs go up without adding an entry and creating a topic leaves no drawer entry behind.
- **How the app knows its own entries:** each entry carries `{ v: 2, s, i }` in `history.state` (`s` a random id of this tab's numbering, `i` the entry number) and `sessionStorage` key `dqb_nav` holds the address and the saved scroll position of each entry. Both survive a reload and a duplicated tab. Pop-up windows (`layers.js`) add an entry that shares the number and address of the page under it and are never counted. If `sessionStorage` is blocked the same list lives in memory until the page is reloaded; if a history call throws, Back replaces.
- **Scroll:** `history.scrollRestoration = 'manual'`. The scroll position is saved only when the person leaves a page (a new entry, Back or Forward, the page being hidden or closed), never from scroll events and never with `replaceState` (Safari limits history calls). Back, Forward and a reload restore it once the page is tall enough (up to about 0.7 s of waiting); a forward move starts at the top.
- **Leaving an exam** with Back, a swipe or the Back arrow pauses it and shows "Exam paused. Your answers are saved." on the page that opens. No dialog. The exam screen's Back arrow leads to the page the exam belongs to (topic, full exam start, custom exam or review).
- **Focus:** after each page change focus moves to the page heading (`h1`, `tabindex="-1"`) or, on the exam screen, to the content area. No ring is drawn on the heading or content area (code set that focus, and phone browsers would draw it); links, buttons and fields keep their ring. A pop-up window that is open keeps its focus.

## Interface Standards

Rules the interface follows. Keep them when you change anything.

- **No emoji anywhere.** Icons are inline SVG (`UI.examIcon()`, `UI.moduleIcon()`, `UI.subjectIcon()` in `ui.js`). A test fails if an emoji appears in any file the site serves.
- **Sizes are in `rem`, never `px`** (except 1 to 2px borders and the two `@container` thresholds). That is what lets the one root value above scale everything. Media-query breakpoints stay in px (600, 768, 840, 1024).
- **Page height uses `dvh`**, not `vh`, so phones and tablets get no false scroll space under the address bar.
- **Pressing:** rows, cards and chips do not shrink when pressed. A soft tint fades in over exactly the element and follows its own corner radius (the `Pressing` block at the end of `styles.css`). Only stand-alone buttons keep a small press.
- **One progress bar.** The exam sidebar, module cards and subject rows all use the same 0.375rem track and the same navy gradient.
- **Saved is sand gold, not green.** Green means correct and red means wrong, and nothing else uses them. That includes the Saved page (header, icon, stripe) and the phone dashboard badge; the count badges on the two phone dashboard buttons (Incorrect and Saved) are the same blue `--quick-badge` #2a5298 with a semibold (600) white number in both themes.
- **Topic rows:** a topic with a professor reads `14 Qs · Prof. Samaa` (plain text, one grey, no badge; the professor is cut with an ellipsis if the row is narrow). A topic without one keeps the full `14 Questions`. The short form exists only to save space.
- **No "Done" badge** on subject rows in the module page; the full bar and `N/N topics` already say it.
- **Header buttons** (Sign in, bin, theme) are all 2.25rem tall with the same border, fill and corner.
- **Number box** with fewer than 6 questions must stay one normal row of square cells (grid columns are `minmax(0,1fr)`, rows never stretch).
- **Motion is short and quiet:** moving between questions slides the new question in from the side you are heading to (220ms, never from fully transparent); an explanation grows open inside its own wrapper (360ms); pop-ups fade and rise.
- **Pages v7 (2026-11-19, last block of `styles.css`).** Drop-down menu `.csel` (built by `UI.enhanceSelect(selectEl)` around a hidden native `<select>`, which keeps the value and fires `change`; popover from 640 px, bottom sheet below), `.exam-card` / `.resume-banner--topic` / `.tstats` (topic page; the stats list is drawn twice, in the rail from 768 px and as `.tstats-phone` under the card below it), `.cx-*` (custom exam page: accordion of modules > subjects > topics with check marks), `.wide-action` (the wide row under the Incorrect header, same look as the subject page's full-exam row), `.res-retries` (retry buttons inside the results card, container query `res` for the 4-up / 2 x 2 stats and stacked buttons below 280 px of card content).

**Pages share three pieces** (`styles.css`, last block, "Pages v6"): the **launch card** (`.launch`: what the exam is, how many questions, one Start button, an optional "Last attempt" line; used by the topic page and the full-exam start page), the **review row** (`.rv`: status mark, small meta line, question cut to two lines, tap to open; used by the results page and the Incorrect and Saved pages, drawn by `UI.rvRow` / `UI.reviewItem` so a search result looks exactly like the first draw), and the **scope list** (`.scope-list`: what a full exam covers, with question counts). A page that needs one of these uses it; it does not invent a new look.
- **Topic badge in an exam** (`UI.topicVeil`, `App._revealTopic`): closed, it is a fixed-width pill with a dashed edge, a small eye and a blurred stand-in ("Reveal topic"), never the real name, so neither the words nor their length give the topic away. Pressing it swaps the real name in, which sharpens out of the blur while the pill grows to fit. It stays open for that question for the rest of the attempt; the next question starts closed. Single-topic exams have no badge.
- **Phone vs desktop:** on phones the topic and full-exam pages show Incorrect / Saved as a short "Review" list under the card; from 768px they live in the rail instead (`.scope-review` is hidden). Results: stats in a 2x2 grid on phones, four across from 640px.
- **Admin page** classes start with `rc-`. Never use `ad-` or words like banner or sponsor in class names: ad blockers hide them.
- **Admin save bar** (`#savebar`, `.rc-savebar`): fixed at the bottom of every admin tab, above the phone navigation, shown only while there are unsaved changes (message, Review, Discard, Save). The toasts and the page padding move up while it is shown. Admin rows keep to the console's own controls: `rc-link` for text buttons (`rc-link--warn` for destructive ones), `icon-btn` for icon actions, `toggle` for switches. A row that belongs to an exam type's list (such as the Redline Data link) is a row inside that list, never a separate card between the header and the list.
- **Admin dark mode:** `console.css` re-declares `--accent-text` in `:root[data-theme="dark"]` as a brighter blue, because the app's dark accent is too dim for titles, subject names and links on the console's dark panels. Use `--accent-text` or `--text-2` for admin text, never a fixed colour.
- **Dark mode** must keep working after every change: colours come from the variables, never hard-coded.

---

## Admin Dashboard

`admin.html` is for owners (`ADMIN_UIDS`) and admins made by an owner. Tabs: Overview, Content (modules, exam types, subjects, topics and questions, with Edit and Add and Remove, visibility switches and the Ongoing switch), Students (search, Remove, Unblock, make admin), Retention and System. **Edits are staged, not sent one by one.** Every change (a question edit, add or remove, a topic name, visibility, new topic or removal of a topic, a module's Ongoing and Visible switches, a Redline Data link) is added to a draft that is kept in this browser, so a refresh does not lose it. While the draft is not empty, a bar at the bottom of every tab says "Unsaved changes" with **Review**, **Discard** and **Save**. Review lists each change in words with an Undo each. **Save** sends the whole draft to `/api/admin/commit`, which records it as **one** commit on `main` (Cloudflare redeploys once). Discard asks first and throws everything away. Removing a topic (or a Last Year exam) deletes its data file in the same commit. Each exam type of a module has a "Redline Data link" row (Add, Edit, Remove; must start with `https://`). The dashboard re-reads the configuration and the list of files on GitHub every 15 seconds, marks a topic whose file was deleted there as "File missing" (with a Remove button), and drops unsaved changes for things that no longer exist. Closing or reloading the tab with unsaved changes shows the browser's leave warning. If another admin changed the same question in the meantime, the save is refused with a plain message and nothing is committed; your draft stays. It needs the encrypted Cloudflare variable `GITHUB_TOKEN`. The full setup, the D1 `ALTER TABLE` lines to run before uploading, the roles and the limits are in [BACKEND_GUIDE.md](BACKEND_GUIDE.md). The summary is read from small rollup tables and cached for 30 minutes; an "Updated N min ago" label sits next to Refresh, and during the 10 minutes after a recount the Refresh button shows a countdown (clicking it then only reloads the site content). Coming back to the tab does not redraw or re-download anything unless the content on GitHub really changed. The Students list is cached for 2 minutes and shows lifetime exam totals kept on each account. The question statistics in the Content tab load when that tab opens and are cached for an hour.

---

### System tab: usage, High-load mode, notice, maintenance

- **Usage card**: database reads and writes today, function requests today, builds this month, against the free limits (green under 50%, amber to 70%, red above). Needs the three Cloudflare variables in BACKEND_GUIDE 5n; without them it says what is missing.
- **High-load mode** (slow or off) for the nights before exams: students keep studying, progress stays on their device and uploads afterwards.
- **Dashboard notice**: replaces the dashboard heading with a short message, optionally ending by itself.
- **Maintenance mode**: a full-screen page for students and a server stop, admins exempt. Scheduled or now; preview and a confirmation before it goes live. Do not use it during exam week unless you must.
- Changes reach students about 2 minutes after the site updates (the settings file is part of the site).

## Install as an app

Recall can be installed from Chrome or Brave (menu, "Install app" or "Add to Home screen"). It opens in its own window without the browser bar. Remove any old shortcut first, or the old icon stays.

- Files: `manifest.webmanifest` and `icons/`. `assets/images/Offical logo.png` is the source art and is never edited.
- To change an icon, export it under a new version name (`-v2`) and update the manifest, so caches cannot keep the old one.
- The status bar follows the app theme (light or dark).
- There is no service worker: the app still needs a connection.

## Bad-file protection and the watchdog

Every setting file (`config/*.json`) and question file (`data/**/*.json`) is checked by one shared schema (`functions/_lib/schema.mjs`):
- the admin pages refuse to save a change that would leave a file invalid;
- `node scripts/validate-config.mjs` is the Cloudflare Pages build command, so a bad file fails the build and the previous deployment stays live (to switch it off in an emergency, clear the Build command in Pages settings);
- `.github/workflows/watchdog.yml` runs on every push and every 3 hours, checks the live site, API, settings, question files, the maintenance switch and D1 usage, and emails (GitHub failed-run email, optional Telegram) only when something new goes wrong.

Setup steps are in `BACKEND_GUIDE.md` section 5o. Tests: `cd backend-tests && node watchdog.mjs`.

## Troubleshooting

**Questions don't load / "No questions available"**
- Make sure the JSON file exists at the correct path.
- Check the JSON is valid (use [jsonlint.com](https://jsonlint.com)).
- Ensure you're running via a local server, not opening the file directly.

**New questions don't show up straight away**
- Question counts are remembered in the browser so pages open instantly. After you add questions, the next visit shows the old count for a moment, then the page refreshes by itself once it notices the change. A hard-refresh is not needed.

**Changes don't appear after pushing to GitHub Pages**
- GitHub Pages can take 1–2 minutes to rebuild. Hard-refresh the page (`Ctrl+Shift+R`).

**Progress was lost**
- Check that browser LocalStorage is enabled (not blocked by private mode or extensions).
- If you were signed in, sign in again: your progress is stored in your account.

**Sign in says it cannot reach the account, or sync is paused**
- Your progress is safe on the device and uploads automatically when the connection or the daily service limit recovers. Use Sync now in the account window to retry.
- Google sign-in can fail inside in-app browsers (Telegram, Instagram). Open the site in Chrome or Safari, or use email sign-in.

---

## Cloud Sync and Accounts

Accounts are optional. Guests keep using the app exactly as before, with progress in the browser.

- **Sign in:** Google or email and password, from the header. No approval step and no university-email restriction.
- **Email links page:** the links in the verification and password-reset emails open `auth-action.html` (a page in the app's own look, English, light and dark, with the Recall logo) instead of Firebase's plain page. It confirms the email, or lets the person choose a new password. **Not switched on:** Firebase currently refuses to save a custom action URL from the console (error EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED, a security restriction), so Firebase's own page is still used and this page sits unused.
- **Password reset email and 1-hour links:** the reset email has the same look; links in Recall's emails work for 1 hour; after 3 emails in a day (the 3rd Resend) or on any failure Firebase's email is sent instead. Needs `db/migrate-email-links.sql` run once.
- **Branded verification email (off by default):** when switched on (`customVerifyEmail` in `config/sync-config.json`, plus three Cloudflare secrets), the verification email is sent from Recall's own Gmail in Recall's look (a navy logo header over a card that follows light and dark mode, the Recall logo, one big button; English only) and the button opens Recall's own page (or Firebase's page, a one-word setting in `config/sync-config.json`). Any problem falls back to Firebase's own email.
- **Email verification:** a new email and password account must verify its address (a link is emailed by Firebase) before cloud sync starts. Until then the person studies exactly like a guest: progress stays on the device, nothing is uploaded, the Account window shows a banner ("Verify your account to enable cloud sync") with *I have verified*, *Resend email* (60 second wait), *Sign out* and *Delete account*, and a pop-up with the same buttons opens once after each sign-in (never over an exam). The app notices the verification by itself (every 4 seconds while the pop-up is open, and when the tab comes back to the front). Signing out or deleting an unverified account does not erase the progress on the device. Google accounts arrive verified and are not affected.
- **What syncs:** per-topic progress, incorrect questions, flagged questions and exam history. Statistics are calculated from exam history on the server, so a resent exam is never counted twice.
- **Guest progress:** signing in to a brand-new account adds the progress made as a guest. Signing in to an account that already has data keeps the account's data and offers "Add it to this account" in the account window. Nothing is overwritten.
- **Reset progress:** once signed in it moves from the header to the account window and clears scores, progress and incorrect questions on all devices (flagged questions are kept).
- **Delete account:** in the account window. It asks for your password (or Google), then permanently deletes your cloud data and your sign-in.
- **Privacy:** an unverified account stores nothing on the server (the server refuses its requests before any database use). Once verified, the server stores question ids, exam results, the display name and the email address from the verified sign-in (so admins can list students and remove an account). Admins see per-student exam counts and accuracy in the dashboard; the questions a student saved are their own review list and are shown to admins only as a combined count.
- **Light on the free limits:** a device that is up to date asks "has anything changed?" and gets a tiny answer instead of all its data; totals are kept as running numbers rather than recounted; the admin dashboard reads small summaries and caches them. Extra switches in `config/sync-config.json` (`lowLoadMode`, `conditionalPull`, `pullGapSeconds`, `fullPullHours`, and the admin cache values) are explained in BACKEND_GUIDE section 5k.
- **Switch:** while `cloudEnabled` in `config/sync-config.json` is `false`, nobody sees a Sign in button. Open the site once with `?cloud=1` to try it on one device (`?cloud=0` turns that off).

How it works, the API, the database, how to add features and the project status are in [BACKEND_GUIDE.md](BACKEND_GUIDE.md).

---

## Privacy

The same notice is in the account window ("What Recall stores about you"). Change both together.

**Stored for a verified account**
- Display name and email address.
- Exam attempts, including the chosen answers, scores and times.
- Progress, incorrect and saved questions, and settings.
- Unfinished (saved) exam sessions, resumable on another device for up to 14 days.

**Who can see it**
- Admins: name, email, account id, join date, last exam date, number of exams and percentage correct. Question statistics are combined.
- The person who runs Recall also has direct access to the database.

**Deleting**
- *Delete account* (account window) removes the account record, attempts, progress and saved sessions, and the sign-in.
- The database's point-in-time history can still hold a copy for up to 7 days (Cloudflare free plan).
- Daily totals that carry no name or id stay. The project mailbox keeps the emails it has sent.
- *Reset progress* hides old exams. It does not erase them.
- When an admin removes a student, the study data is deleted, but the name and email stay on a blocked record.

Google Firebase handles sign-in; Recall's server never receives a password. Without an account, study data stays on the device.

## Roadmap

Recently added:

- Optional accounts and cloud sync (Google or email), guest progress import, Reset progress and Delete account in the account window
- Email verification for email sign-ups (unverified accounts study locally and do not sync)
- Admin dashboard: Overview, Content editor, Students, Retention, System
- Interface refresh: one fluid scale for every screen, one-tap resume card, correct/wrong colours in the number box, gold Saved, unified progress bars, directional question transitions, no emoji
- Navy notifications that match the app in light and dark mode

- Redesigned dashboard stats (questions solved, accuracy, study time)
- Per-module progress rings with average score
- Resume banner for continuing an in-progress exam
- Light and dark themes

Planned:

- [ ] Timed exam mode
- [ ] Question difficulty tags
- [ ] Notes on individual questions
- [ ] PDF export of results
- [x] Install as an app (manifest and icons; see "Install as an app")
- [ ] Offline support (service worker)
- [ ] Resume an in-progress exam on another device
- [ ] Past-attempt review

---

## Licence

MIT — free to use, modify, and distribute.

**Text formatting:** question, option, explanation and title text is shown exactly as typed. HTML tags such as `<b>` or `<sub>` appear as text; use plain characters (for example H₂O).

## Sync limits
One exam can hold up to 2000 questions. Large upload queues are split automatically; an exam the server refuses is set aside on the device so it cannot block the rest.

On a second device the app downloads the account's exam history in pages after sign-in (newest first), and rebuilds the newest results from it.

## Corrected answer keys
When an admin changes a question's correct answer, the save also records it in `config/corrections.json`. Exam reviews, the Incorrect list and Saved then show the new answer with a violet flag and a short note, and a result is scored against the new answer.

## Where the history is kept
The attempt history and detailed results are kept in IndexedDB when the browser supports it (larger limits, with one-time automatic move from the older storage); otherwise they stay in localStorage as before. Small, instantly-saved data always stays in localStorage.

## Cross-device resume (2026-12-29)
- Saved only when a student leaves an unfinished exam (tab hidden, page close, leaving the exam). Unchanged exams are skipped. High-load mode: no saves.
- D1 table `sessions` (one row per topic, plus `current`), 14 days, at most 10 rows. A save writes 2 rows (the row and `users.data_version`).
- The pull sends summaries only. The answers are fetched with `POST /api/session` when Resume is tapped. No key appears in a URL.
- Cleared by: the attempt upload, abandon, reset, account delete, admin removal. Sign-out clears the device only.
- Code: `assets/js/resume.js`, `functions/api/session.js`. Test: `node fe/part-resume.mjs`.
- Deploy order: run `db/migrate-sessions.sql` in the D1 console FIRST, then upload the files. The other way round breaks sync.
- Not yet checked on a phone.

- Fix: a finished or abandoned exam leaves a closed row in `sessions` (payload `{}`), so an older copy from a closed tab cannot bring the card back. No new SQL. Costs 2 writes per finished exam.
