/**
 * Tool manual: Git.
 *
 * Version control is a core engineering skill, not just a programmer's tool —
 * it's how you keep a history of your work, try ideas without fear, and
 * collaborate. The 90%/10% command set, plus AeroTUI's built-in Git tab.
 */

import type { Module } from "../types";

export const GIT_MANUAL: Module = {
	id: "git-manual",
	title: "Manual — Git",
	subtitle: "Version control: a safety net and a time machine for your work",
	level: "intro",
	minutes: 9,
	sections: [
		{
			id: "what",
			title: "What Git is and why you want it",
			summary: "A distributed history of every change — undo anything, try anything, collaborate.",
			blocks: [
				{
					kind: "prose",
					text: "Git (created by Linus Torvalds in 2005, written in C) is a distributed version-control system: it records snapshots of your project over time. That sounds dry, but it changes how you work — you can try a risky change knowing you can return to any earlier state, see exactly what changed and when, and merge work from several people. For a student it's a lab notebook that never loses a page.",
				},
				{
					kind: "list",
					items: [
						"Repository: a project folder Git is tracking (it lives in a hidden .git directory).",
						"Commit: a saved snapshot with a message — the atom of history.",
						"Branch: a parallel line of work you can develop and later merge.",
						"Remote: a copy elsewhere (e.g. GitHub) you push to and pull from.",
					],
				},
				{ kind: "citation", sources: ["wiki_git"], note: "Git: distributed version control." },
			],
		},
		{
			id: "core",
			title: "90% with 10% of the commands",
			summary: "clone, status, add, commit, push, pull, branch, log, diff.",
			blocks: [
				{
					kind: "code",
					lang: "bash",
					code: [
						"git clone <url>          # copy a repo to your machine",
						"git status               # what changed / is staged",
						"git add <files>          # stage changes for the next commit",
						"git commit -m \"message\"  # save a snapshot",
						"git pull                 # fetch + merge others' changes",
						"git push                 # send your commits to the remote",
						"git log --oneline        # browse history",
						"git diff                 # see unstaged changes",
						"git switch -c my-idea    # make + switch to a new branch",
					].join("\n"),
					caption: "The everyday Git loop. 90% of real use is these nine commands.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "AeroTUI has a Git tab (press 8): a native diff + hunk viewer so you can read changes without leaving the app. Great for inspecting what you (or a tool) changed in an airfoil project.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Windows: install via  winget install Git.Git  (or git-scm.com). Git Bash comes with it and gives you the Unix shell these manuals assume. Inside WSL2, use  sudo apt install git.",
				},
				{
					kind: "links",
					items: [
						{ label: "Pro Git book (free, official)", url: "https://git-scm.com/book", note: "the definitive, free guide" },
						{ label: "GitHub — Git cheat sheet", url: "https://education.github.com/git-cheat-sheet-education.pdf" },
						{ label: "Wikipedia — Git", url: "https://en.wikipedia.org/wiki/Git" },
					],
				},
				{ kind: "citation", sources: ["wiki_git"], note: "Everyday Git workflow." },
			],
		},
	],
};
