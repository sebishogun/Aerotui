# Student release acceptance protocol

**Status:** prepared protocol; no student trials have run. Tracked in #426.
The sample and acceptance targets below remain proposed, as in R11. Confirm
them before recruitment. Automated UI checks and developer walkthroughs are
technical evidence, not participants in this study.

## Instructor readiness

Before scheduling the positive CFD exercise, record the exact candidate commit,
executable/archive digest, OS/architecture, terminal version and grid size,
installer route, and the digest of its shipped guidance. Record the selected
solver/Gmsh identities and the reviewed qualification entry used by the exercise.
An installed solver or successful diagnostic solve does not satisfy this check.
There are currently zero qualified CFD configurations, so this part is not ready.

Prepare a clean account or a recorded lab image for each advertised platform.
Prove its installation, optional-tool setup, interruption/recovery and saved-work
reopening first. Record network/proxy restrictions, measured download/storage
requirements and the tested offline state. Do not give a student an untested
platform route. Keep a reviewed installer/artifact available for recovery.

Select the exact versioned CFD exercise and a retained deliberately unconverged
case, including their input/output hashes and expected interpretation. An
instructor must first complete each exercise using only the shipped guidance.
Select an independently checked wing-to-section example for the follow-on
exercise; do not invent numerical acceptance ranges for the classroom.

## Participants and conduct

Recruit at least five students who have not previously used AeroTUI, covering
Linux, Windows and macOS wherever the release advertises support. Recruitment
and the sample must be confirmed separately; this protocol sends no invitations.
Use participant IDs, not names or account credentials, in technical evidence.

Give participants the same candidate and shipped instructions. Ask them to work
independently and explain what they believe their results mean. Start timing
each task when it is presented; stop when it is completed or abandoned. Record
every hint or intervention verbatim. Reading the shipped help is allowed;
developer instructions, shell repairs or selecting controls for a participant
count as intervention. Record hardware/network delays separately from time
spent finding or understanding controls. Agree any observation/recording method
with participants; no screenshots of credentials or unrelated applications.

## Task cards

| Task | Give the student this instruction | Retain as evidence |
|---|---|---|
| Install and first launch | Install the supplied AeroTUI candidate using its instructions and open it. | Route, elapsed time, errors and interventions; candidate hash |
| First section analysis | Choose the basic section exercise. Generate its NACA 2412 polar and explain which analysis method produced it. | Saved polar, conditions, engine identity and explanation |
| Save, reopen and export | Save the result, close and reopen AeroTUI, then find it and export data or a report figure. | Reopened result identity, exported file and student's interpretation of units |
| Qualified CFD workflow | Follow the supplied qualified CFD exercise, set up its tools, run the case and export the requested result. | Exact support entry, run ID, retained inputs/history/fields, exported artifact and interventions |
| Interpret a failed result | Open the supplied unconverged case. Explain whether you would use it to make an engineering claim, and what you would check next. | Explanation; whether the student identifies failed convergence and avoids treating coefficients as established trustworthy output |
| Wing-to-section follow-on | Follow the supplied wing example and explain what its section result tells you about the three-dimensional aircraft. | Geometry/section identity, result provenance and explanation of 2D versus 3D limits |

The positive CFD card stays **not run** until qualification is available. Do not
substitute a diagnostic run or change the expected outcome to produce a pass.
The wing card likewise requires its technical acceptance and reviewed exercise.

## Blank results sheet

| ID | Platform / candidate digest | Install | Basic analysis | Save / reopen / export | Qualified CFD setup / run / export | Failed-convergence interpretation | Wing follow-on | Times / interventions / evidence |
|---|---|---|---|---|---|---|---|---|
| P01 | Not assigned | Not run | Not run | Not run | Not run | Not run | Not run | None |
| P02 | Not assigned | Not run | Not run | Not run | Not run | Not run | Not run | None |
| P03 | Not assigned | Not run | Not run | Not run | Not run | Not run | Not run | None |
| P04 | Not assigned | Not run | Not run | Not run | Not run | Not run | Not run | None |
| P05 | Not assigned | Not run | Not run | Not run | Not run | Not run | Not run | None |

Use `completed independently`, `completed with intervention`, `failed` or
`not run`, with a link to each task record. Never fill an unrun cell from a
developer's expectation. Store a short explanation beside every failed or
intervened task, including the student's interpretation where relevant.

## Decision and follow-up

The proposed R11 target is at least four of five completing the basic exercise
and CFD setup/run/export without developer intervention, and all five correctly
identifying the deliberately unconverged result as unsuitable for an established
engineering claim. Record actual times; no new time threshold is assumed here.
This small sample is an acceptance check, not proof of universal usability.

Create a ticket for every blocking error, missing instruction, misleading result
or necessary intervention. Correct it and rerun the affected task against the
new candidate. UI changes require scoped interaction checks and relevant real
terminal screenshots; backend-only changes do not require repeated desktop
captures. Close each owned test window immediately after driving it, before
reviewing images. Link final participant evidence and remaining limitations from
the release execution record before changing R11's status.
