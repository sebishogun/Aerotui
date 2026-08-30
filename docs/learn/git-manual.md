# Manual — Git

> Version control from zero: a safety net and a time machine for your work

_intro · 8 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="what"></a>

## What Git is and why you want it

_A history of every change — undo anything, try anything, collaborate._

In plain terms: Git is an unlimited, perfect undo for an entire project — plus a logbook of who changed what and why. You take 'snapshots' of your work as you go, and you can return to any of them, compare any two, branch off to try a wild idea, and merge several people's work together. Created by Linus Torvalds in 2005 (to manage the Linux kernel), it's now the standard everywhere. For a student it's a lab notebook that never loses a page — and the single most useful non-aerodynamics skill in this whole app.

- Repository ('repo'): a project folder Git is tracking. Git stores all the history in a hidden .git directory inside it.
- Commit: one saved snapshot, with a short message. The atom of history — small and frequent is good.
- Branch: a parallel line of work. Try things on a branch; merge it back when happy, or throw it away.
- Remote: a copy elsewhere (GitHub, GitLab) you push your commits to and pull others' from.
- HEAD: a pointer to 'where you are' — the commit your working files are based on.

> [!TIP]
> Why it's worth 20 minutes: once you trust Git, you stop being afraid to change things. Delete a whole section, rewrite an analysis, refactor — if it goes wrong, `git restore` or `git checkout` puts it back exactly. Fearlessness is the real feature.

Git: distributed version control.

- Wikipedia contributors, *Git*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Git>

<a id="three-areas"></a>

## The three areas (this is the key idea)

_Working directory → staging area → repository. Everything else makes sense once this does._

Git confuses beginners for one reason: a change lives in one of three places, and the commands just move it between them. Get this picture and Git stops being magic.

![The three local areas + the remote. `add` stages a change, `commit` records it into history, `push` shares it; `restore`/`checkout` and `pull` go the other way.](diagrams/gitFlow.png)

_The three local areas + the remote. `add` stages a change, `commit` records it into history, `push` shares it; `restore`/`checkout` and `pull` go the other way._

<details>
<summary>ASCII version</summary>

```text
  WORKING DIR --add--> STAGING --commit--> REPO --push--> REMOTE
   your files          picked            history (HEAD)    |
      ^                                       |            |
      +--------- git restore / checkout ------+            |
      +------------------ git pull / fetch ----------------+

  edit  ->  stage  ->  commit  ->  share
```
</details>

- Working directory — the actual files you edit. Changes here are 'unstaged'.
- Staging area (the 'index') — a holding pen for the changes you've picked to go in the next commit (git add). This lets you commit some changes but not others.
- Repository (.git) — the permanent history of commits. `git commit` moves the staged changes into it as a new snapshot.
- Remote — a shared copy (e.g. GitHub). `git push` sends your commits up; `git pull` brings others' down.

> [!NOTE]
> So a typical change makes the journey: edit a file (working dir) → `git add` it (staging) → `git commit` it (repository) → `git push` it (remote). Three hops to save, one more to share.

- Wikipedia contributors, *Git*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Git>

<a id="workflow"></a>

## The everyday workflow & what each command does

_init/clone, status, add, commit, pull, push, log — the 90% you'll actually use._

```bash
git init                 # start tracking a new project (creates .git)
git clone <url>          # copy an existing repo (e.g. from GitHub) to your machine

git status               # the most useful command: what changed, what's staged
git add <file>           # stage a change for the next commit  (working -> staging)
git add -p               # stage CHUNK BY CHUNK — review each hunk before staging
git commit -m "message"  # record the staged changes as a snapshot (staging -> repo)

git pull                 # fetch others' commits and merge them in (remote -> repo)
git push                 # send your commits up to the remote (repo -> remote)

git log --oneline        # browse the history, newest first
git restore <file>       # discard an unstaged change (back to last commit)
```

_The everyday Git loop — what each command actually does._

> [!TIP]
> Run `git status` constantly — before and after every add/commit. It tells you exactly which area each change is in and even suggests the command you probably want next. It's impossible to get lost if you keep checking status.

> [!WARNING]
> Commit messages: write what and why, in the imperative ('fix stall detection at high alpha'), not 'stuff' or 'asdf'. Future-you reading the log will be grateful. Commit small and often — each commit should be one coherent change.

Everyday Git workflow.

- Wikipedia contributors, *Git*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Git>

<a id="branches"></a>

## Branches & merging — trying ideas safely

_A branch is a parallel universe for your repo; merge brings it back._

A branch lets you work on something — a new feature, a risky refactor — without touching the main line. You switch to a new branch, make commits there, and the main branch stays exactly as it was. If the idea works, you merge it back; if not, you delete the branch and nothing was harmed. This is how teams (and this project) work: one branch per change, reviewed, then merged.

```bash
git switch -c my-idea    # create + switch to a new branch 'my-idea'
#   ...edit, git add, git commit on the branch...
git switch main          # go back to the main line (your branch is untouched)
git merge my-idea        # bring the branch's commits into main
git branch -d my-idea    # delete the branch once merged
```

_Branch → work → merge → delete. The whole collaborative loop._

> [!NOTE]
> On GitHub this becomes a Pull Request: you push your branch, open a PR, others review the diff, and it's merged. AeroTUI itself is built exactly this way — every change is a branch + PR, gated on tests passing.

- Wikipedia contributors, *Git*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Git>

<a id="diff-hunks"></a>

## Reading a diff — old vs new, and what a 'hunk' is

_A diff shows the lines that changed; a hunk is one localized block of changes._

A DIFF compares two versions and shows only what's different — the previous lines (removed, marked −) and the new lines (added, marked +), with a few unchanged 'context' lines around them so you can see where you are. `git diff` shows your unstaged changes; `git diff --staged` shows what you've staged.

```text
  diff --git a/wing.py b/wing.py        <- which file
  --- a/wing.py   (the OLD version)
  +++ b/wing.py   (the NEW version)
  @@ -10,6 +10,7 @@ def lift(...)   <- HUNK header
      (old: 6 lines from line 10; new: 7 lines from 10)
       q = 0.5 * rho * V**2              (context: unchanged)
   -   CL = 0.1 * alpha                  (OLD line, removed)
   +   CL = 0.11 * alpha                 (NEW line, added)
   +   CL = min(CL, CL_max)              (NEW line, added)
       return q * S * CL                 (context: unchanged)
```

_A unified diff. The @@ line is a hunk header (where in the file); −/+ are old/new lines; plain lines are unchanged context._

A HUNK is one contiguous block of changes within a file — the lines around a single edit, bundled with their context. A file with edits in three different places has three hunks. Hunks matter because you can stage, review or revert them individually (`git add -p` walks you through each one), so a single commit can be exactly the change you mean.

> [!TIP]
> The @@ -10,6 +10,7 @@ reads as: in the OLD file, 6 lines starting at line 10; in the new file, 7 lines starting at line 10 (one line was added). You rarely need to decode it by hand — but now you can.

Unified diff format & hunks.

- Wikipedia contributors, *Git*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Git>

<a id="aerotui-git"></a>

## AeroTUI's Git tab

_A native in-terminal diff + hunk viewer — read changes without leaving the app._

Press 8 for the Git tab. It shows your working-tree diff rendered natively in the terminal (no handing the screen to an external pager), colorized the way this manual describes: file headers, hunk @@ markers, removed lines in red, added lines in green, context in gray. It lists staged, unstaged and untracked (brand-new) files — and for new files it shows their full content as added lines, so nothing is invisible.

- j / k · ↑/↓ · space/PgDn · g/G — scroll the diff.
- Staged, unstaged and untracked sections are labelled; new files show their content as + lines.
- An optional `hunk` reviewer (a review-first, hunk-by-hunk viewer in the same OpenTUI stack) integrates here if installed — page through one hunk at a time.
- It's the fast way to inspect what you — or a tool, or an AI agent — changed in an airfoil/analysis project before you commit.

> [!WARNING]
> Installing Git — Windows: `winget install Git.Git` (or git-scm.com). Git Bash ships with it and gives you the Unix shell these manuals assume. In WSL2/Linux: `sudo apt install git`; macOS: `brew install git`.

**Learn more:**

- [Pro Git book (free, official — the definitive guide)](https://git-scm.com/book)
- [GitHub — Git cheat sheet (PDF)](https://education.github.com/git-cheat-sheet-education.pdf)
- [Learn Git Branching (interactive, visual)](https://learngitbranching.js.org/)
- [Wikipedia — Git](https://en.wikipedia.org/wiki/Git)

- Wikipedia contributors, *Git*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Git>
