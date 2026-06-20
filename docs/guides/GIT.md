# Version Control in AeroTUI (Git, briefly)

AeroTUI stores airfoils, polars and analysis results as plain files in a project
folder. That makes them perfect for **version control** — a system that records
the history of your files so you can see what changed, go back to any earlier
state, and share or back up your work. The de-facto standard is **git**.

You do **not** have to be a git expert to use AeroTUI. This page is a short,
practical primer plus how the **Git tab** (tab **6**) fits in.

---

## What git actually does (the 30-second model)

- A **repository** ("repo") is your project folder once git is tracking it.
  AeroTUI's Git tab can create one for you with **`i`** (`git init`).
- A **commit** is a labelled snapshot of all your files at a moment in time. You
  build history by making commits as you go ("added NACA 2412 polar at Re=1M").
- A **branch** is a movable line of commits — work on an experiment without
  disturbing your main line, then merge it back.
- A **remote** is a copy of your repo somewhere else — usually **GitHub** — so
  your work is backed up and others can collaborate.

History → snapshots (commits) → optionally on branches → pushed to a remote.
That's the whole mental model.

---

## From the Git tab (tab 6) — no commands needed

| Key | Does |
|-----|------|
| `i` | Initialise a git repo in the current project (`git init`) |
| `d` | **View the working-tree diff in-terminal** — colourised, scrollable, never leaves AeroTUI. `Esc` closes it. |
| `g` | Launch **hunk**, a review-first diff viewer (same OpenTUI stack as AeroTUI), if installed |
| `r` | Refresh the git status (branch, staged / modified / untracked) |

The `d` diff is the everyday "what did I change?" view. It renders natively —
there's no second program taking over your terminal — so it's fast and glitch-free.

**hunk** (optional) is a richer review UI. Install it with:

```bash
npm i -g hunkdiff          # or: brew install modem-dev/tap/hunk
git config --global core.pager "hunk pager"   # use it as git's diff pager too
```

> AeroTUI itself is built with [OpenTUI](https://github.com/sst/opentui); hunk is
> built with the same stack, which is why it slots in so cleanly.

---

## From the command line (the five you actually need)

Run these in your project folder (or type `! <cmd>` inside AeroTUI to run one
without leaving the session):

```bash
git init                       # start tracking this folder
git status                     # what changed
git add .                      # stage everything (or: git add <file>)
git commit -m "message"        # snapshot the staged changes
git log --oneline             # see the history
```

To back up / collaborate, add a **remote** (GitHub, GitLab, Codeberg, …) and push:

```bash
git remote add origin git@github.com:you/your-project.git
git push -u origin main
```

We **strongly recommend** keeping your work on a remote (GitHub or any host you
like) — it's free, it's an off-machine backup, and it makes sharing airfoil
studies trivial.

---

## Prefer something simpler? Try jj (Jujutsu)

[Jujutsu (`jj`)](https://github.com/jj-vcs/jj) is a newer, friendlier
version-control system that is **git-compatible** (it reads/writes the same
repos, so you can push to GitHub all the same). Many people find its model easier
than raw git. It's entirely optional — AeroTUI's Git tab speaks plain git — but
if git's staging area trips you up, `jj` is worth a look.

---

## Learn git properly (free tutorials)

- **[Learn Git Branching](https://learngitbranching.js.org/)** — interactive, visual, the best starting point
- **[git-scm.com Book (Pro Git)](https://git-scm.com/book/en/v2)** — the official, thorough reference
- **[GitHub: Hello World](https://docs.github.com/en/get-started/quickstart/hello-world)** — your first repo + remote in 10 minutes
- **[Oh Shit, Git!?!](https://ohshitgit.com/)** — how to undo common mistakes

Ten minutes with the first link covers everything you need for day-to-day AeroTUI work.
