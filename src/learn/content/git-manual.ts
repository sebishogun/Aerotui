/**
 * Tool manual: Git — written for someone who has never used it.
 *
 * Version control is a core engineering skill, not just a programmer's tool —
 * it's how you keep a history of your work, try ideas without fear, and
 * collaborate. This manual builds it from zero: what it is, the three areas,
 * the everyday workflow, branches, how to READ a diff and what a hunk is, and
 * AeroTUI's built-in Git tab.
 */

import type { Module } from "../types";

export const GIT_MANUAL: Module = {
	id: "git-manual",
	title: "Manual — Git",
	subtitle: "Version control from zero: a safety net and a time machine for your work",
	level: "intro",
	minutes: 14,
	sections: [
		{
			id: "what",
			title: "What Git is and why you want it",
			summary: "A history of every change — undo anything, try anything, collaborate.",
			blocks: [
				{
					kind: "prose",
					text: "In plain terms: Git is an unlimited, perfect undo for an entire project — plus a logbook of who changed what and why. You take 'snapshots' of your work as you go, and you can return to any of them, compare any two, branch off to try a wild idea, and merge several people's work together. Created by Linus Torvalds in 2005 (to manage the Linux kernel), it's now the standard everywhere. For a student it's a lab notebook that never loses a page — and the single most useful non-aerodynamics skill in this whole app.",
				},
				{
					kind: "list",
					items: [
						"Repository ('repo'): a project folder Git is tracking. Git stores all the history in a hidden .git directory inside it.",
						"Commit: one saved snapshot, with a short message. The atom of history — small and frequent is good.",
						"Branch: a parallel line of work. Try things on a branch; merge it back when happy, or throw it away.",
						"Remote: a copy elsewhere (GitHub, GitLab) you push your commits to and pull others' from.",
						"HEAD: a pointer to 'where you are' — the commit your working files are based on.",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Why it's worth 20 minutes: once you trust Git, you stop being afraid to change things. Delete a whole section, rewrite an analysis, refactor — if it goes wrong, `git restore` or `git checkout` puts it back exactly. Fearlessness is the real feature.",
				},
				{ kind: "citation", sources: ["wiki_git"], note: "Git: distributed version control." },
			],
		},
		{
			id: "three-areas",
			title: "The three areas (this is the key idea)",
			summary: "Working directory → staging area → repository. Everything else makes sense once this does.",
			blocks: [
				{
					kind: "prose",
					text: "Git confuses beginners for ONE reason: a change lives in one of three places, and the commands just move it between them. Get this picture and Git stops being magic.",
				},
				{
					kind: "ascii",
					diagramId: "gitFlow",
					caption: "The three local areas + the remote. `add` stages a change, `commit` records it into history, `push` shares it; `restore`/`checkout` and `pull` go the other way.",
					art: [
						"  WORKING DIR        STAGING (index)      REPOSITORY (.git)     REMOTE (GitHub)",
						"  your live files  --git add-->  picked  --git commit-->  saved  --git push-->  shared",
						"      ^                                history (HEAD)                |",
						"      |________________ git restore / checkout ____________________| ",
						"                                          <----- git pull / fetch -----",
						"",
						"  edit  ->  stage  ->  commit  ->  share",
					].join("\n"),
				},
				{
					kind: "list",
					items: [
						"Working directory — the actual files you edit. Changes here are 'unstaged'.",
						"Staging area (the 'index') — a holding pen for the changes you've PICKED to go in the next commit (git add). This lets you commit some changes but not others.",
						"Repository (.git) — the permanent history of commits. `git commit` moves the staged changes into it as a new snapshot.",
						"Remote — a shared copy (e.g. GitHub). `git push` sends your commits up; `git pull` brings others' down.",
					],
				},
				{
					kind: "callout",
					tone: "note",
					text: "So a typical change makes the journey: edit a file (working dir) → `git add` it (staging) → `git commit` it (repository) → `git push` it (remote). Three hops to save, one more to share.",
				},
				{ kind: "citation", sources: ["wiki_git"] },
			],
		},
		{
			id: "workflow",
			title: "The everyday workflow & what each command does",
			summary: "init/clone, status, add, commit, pull, push, log — the 90% you'll actually use.",
			blocks: [
				{
					kind: "code",
					lang: "bash",
					caption: "The everyday Git loop — what each command actually does.",
					code: [
						"git init                 # start tracking a new project (creates .git)",
						"git clone <url>          # copy an existing repo (e.g. from GitHub) to your machine",
						"",
						"git status               # the most useful command: what changed, what's staged",
						"git add <file>           # stage a change for the next commit  (working -> staging)",
						"git add -p               # stage CHUNK BY CHUNK — review each hunk before staging",
						"git commit -m \"message\"  # record the staged changes as a snapshot (staging -> repo)",
						"",
						"git pull                 # fetch others' commits and merge them in (remote -> repo)",
						"git push                 # send your commits up to the remote (repo -> remote)",
						"",
						"git log --oneline        # browse the history, newest first",
						"git restore <file>       # discard an unstaged change (back to last commit)",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Run `git status` constantly — before and after every add/commit. It tells you exactly which area each change is in and even suggests the command you probably want next. It's impossible to get lost if you keep checking status.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Commit messages: write what and WHY, in the imperative ('fix stall detection at high alpha'), not 'stuff' or 'asdf'. Future-you reading the log will be grateful. Commit small and often — each commit should be one coherent change.",
				},
				{ kind: "citation", sources: ["wiki_git"], note: "Everyday Git workflow." },
			],
		},
		{
			id: "branches",
			title: "Branches & merging — trying ideas safely",
			summary: "A branch is a parallel universe for your repo; merge brings it back.",
			blocks: [
				{
					kind: "prose",
					text: "A branch lets you work on something — a new feature, a risky refactor — WITHOUT touching the main line. You switch to a new branch, make commits there, and the main branch stays exactly as it was. If the idea works, you MERGE it back; if not, you delete the branch and nothing was harmed. This is how teams (and this project) work: one branch per change, reviewed, then merged.",
				},
				{
					kind: "code",
					lang: "bash",
					code: [
						"git switch -c my-idea    # create + switch to a new branch 'my-idea'",
						"#   ...edit, git add, git commit on the branch...",
						"git switch main          # go back to the main line (your branch is untouched)",
						"git merge my-idea        # bring the branch's commits into main",
						"git branch -d my-idea    # delete the branch once merged",
					].join("\n"),
					caption: "Branch → work → merge → delete. The whole collaborative loop.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "On GitHub this becomes a Pull Request: you push your branch, open a PR, others review the diff, and it's merged. AeroTUI itself is built exactly this way — every change is a branch + PR, gated on tests passing.",
				},
				{ kind: "citation", sources: ["wiki_git"] },
			],
		},
		{
			id: "diff-hunks",
			title: "Reading a diff — old vs new, and what a 'hunk' is",
			summary: "A diff shows the lines that changed; a hunk is one localized block of changes.",
			blocks: [
				{
					kind: "prose",
					text: "A DIFF compares two versions and shows only what's different — the PREVIOUS lines (removed, marked −) and the NEW lines (added, marked +), with a few unchanged 'context' lines around them so you can see where you are. `git diff` shows your unstaged changes; `git diff --staged` shows what you've staged.",
				},
				{
					kind: "ascii",
					caption: "A unified diff. The @@ line is a hunk header (where in the file); −/+ are old/new lines; plain lines are unchanged context.",
					art: [
						"  diff --git a/wing.py b/wing.py        <- which file",
						"  --- a/wing.py   (the OLD version)",
						"  +++ b/wing.py   (the NEW version)",
						"  @@ -10,6 +10,7 @@ def lift(...)        <- HUNK header: old lines 10..15, new 10..16",
						"       q = 0.5 * rho * V**2              (context: unchanged)",
						"   -   CL = 0.1 * alpha                  (OLD line, removed)",
						"   +   CL = 0.11 * alpha                 (NEW line, added)",
						"   +   CL = min(CL, CL_max)              (NEW line, added)",
						"       return q * S * CL                 (context: unchanged)",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "A HUNK is one contiguous block of changes within a file — the lines around a single edit, bundled with their context. A file with edits in three different places has three hunks. Hunks matter because you can stage, review or revert them INDIVIDUALLY (`git add -p` walks you through each one), so a single commit can be exactly the change you mean.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "The @@ -10,6 +10,7 @@ reads as: in the OLD file, 6 lines starting at line 10; in the NEW file, 7 lines starting at line 10 (one line was added). You rarely need to decode it by hand — but now you can.",
				},
				{ kind: "citation", sources: ["wiki_git"], note: "Unified diff format & hunks." },
			],
		},
		{
			id: "aerotui-git",
			title: "AeroTUI's Git tab",
			summary: "A native in-terminal diff + hunk viewer — read changes without leaving the app.",
			blocks: [
				{
					kind: "prose",
					text: "Press 8 for the Git tab. It shows your working-tree diff rendered NATIVELY in the terminal (no handing the screen to an external pager), colourised the way this manual describes: file headers, hunk @@ markers, removed lines in red, added lines in green, context in grey. It lists staged, unstaged AND untracked (brand-new) files — and for new files it shows their full content as added lines, so nothing is invisible.",
				},
				{
					kind: "list",
					items: [
						"j / k · ↑/↓ · space/PgDn · g/G — scroll the diff.",
						"Staged, unstaged and untracked sections are labelled; new files show their content as + lines.",
						"An optional `hunk` reviewer (a review-first, hunk-by-hunk viewer in the same OpenTUI stack) integrates here if installed — page through one hunk at a time.",
						"It's the fast way to inspect what you — or a tool, or an AI agent — changed in an airfoil/analysis project before you commit.",
					],
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Installing Git — Windows: `winget install Git.Git` (or git-scm.com). Git Bash ships with it and gives you the Unix shell these manuals assume. In WSL2/Linux: `sudo apt install git`; macOS: `brew install git`.",
				},
				{
					kind: "links",
					items: [
						{ label: "Pro Git book (free, official — the definitive guide)", url: "https://git-scm.com/book" },
						{ label: "GitHub — Git cheat sheet (PDF)", url: "https://education.github.com/git-cheat-sheet-education.pdf" },
						{ label: "Learn Git Branching (interactive, visual)", url: "https://learngitbranching.js.org/" },
						{ label: "Wikipedia — Git", url: "https://en.wikipedia.org/wiki/Git" },
					],
				},
				{ kind: "citation", sources: ["wiki_git"] },
			],
		},
	],
};
