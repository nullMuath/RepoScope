<div align="center">

<img src="assets/logo.svg" width="520" alt="RepoScope">

**Paste a GitHub repo. See every file, how it connects, and ask AI about the code.**

Built by [@Muath](https://github.com/nullMuath) & [@Osama](https://github.com/MeCaveman)

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black) ![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white) ![D3.js](https://img.shields.io/badge/D3.js-7-F9A03C?logo=d3dotjs&logoColor=white) ![Supabase](https://img.shields.io/badge/Supabase-3ECF8E?logo=supabase&logoColor=white) ![Gemini](https://img.shields.io/badge/AI-Gemini-8E75B2?logo=googlegemini&logoColor=white) ![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white)

<img src="assets/screenshots/landing.png" width="760" alt="RepoScope landing page with interactive repository radar">

[Features](#features) • [Screenshots](#screenshots) • [How it works](#how-it-works)

</div>

RepoScope turns any public GitHub repository into an interactive workspace. Paste a link to browse the full file tree, explore an interactive star graph of how files import each other, scrub back through commit history, compare two repositories head to head, and ask AI questions about the codebase.

<p align="center"><img src="assets/divider.svg" alt="" /></p>

## Features

| Feature | Description |
|---|---|
| **Dependency Star Graph** | Interactive constellation map showing entry points, most-connected files, and how modules link together |
| **Commit History Slider** | Press play or drag back to day one to watch a repository's structure evolve over time |
| **Repository Overview** | Instant repo brief, language breakdown, key stats, and GitHub-style README rendering |
| **Code Viewer** | Fast file tree, instant path search, syntax highlighting, and one-click AI explanations |
| **Repo Chat & Guided Tours** | Ask questions about the whole repository or highlighted code, or follow a step-by-step tour |
| **Head-to-Head Compare** | Pit two GitHub repositories against each other with metric wins, charts, and an AI verdict |
| **Live Explore Hub** | Browse trending, most-starred, and breakout repositories filtered by topic or timeframe |

<p align="center"><img src="assets/divider.svg" alt="" /></p>

## Screenshots

<div align="center">

**Dependency Star Graph**: click any star to inspect its links, follow a guided tour, ask the repo a question, or scrub through commit history below.
<img src="assets/screenshots/graph.png" width="760" alt="RepoScope interactive star graph and commit timeline">

<br><br>

**Repository Overview**: key stats, language breakdown, AI brief, and the rendered README side by side.
<img src="assets/screenshots/overview.png" width="760" alt="RepoScope repository overview for pmndrs/zustand">

<br><br>

| Code Viewer | Head-to-Head Compare |
|:---:|:---:|
| <img src="assets/screenshots/code.png" width="420" alt="RepoScope syntax-highlighted code viewer"> | <img src="assets/screenshots/compare.png" width="420" alt="RepoScope side-by-side comparison"> |
| Browse any file with syntax highlighting and ask AI about selected lines | Compare two repos across metrics with a quick read and AI verdict |

<br>

**Explore Hub**: discover breakout launches and trending repositories ranked live from GitHub.
<img src="assets/screenshots/explore.png" width="760" alt="RepoScope Explore page showing trending GitHub repositories">

</div>

<p align="center"><img src="assets/divider.svg" alt="" /></p>

## How it works

1. **Open any repository** — paste a GitHub URL, pick a trending project from **Explore**, or jump straight into the live **Demo**.
2. **See the big picture** — switch between **Overview**, the interactive **Graph**, and the **Code** viewer without losing your place.
3. **Trace & ask** — click a node on the graph, scrub the history slider back through past commits, or ask AI how a file or feature works.
4. **Compare & save** — stack two repos side by side in **Compare**, and sign in to save favorites to your **Library**.

<p align="center"><img src="assets/divider.svg" alt="" /></p>

## Run it

Open the project folder in a terminal and run:

```
npm install
npm run dev
```

For sign-in and AI, copy `.env.example` to `.env` and add your own keys.

---

## License

All rights reserved © 2026 nullMuath
