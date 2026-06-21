# Languages & Performance — what's actually fast, and what each language is for

This document has an opinion. The opinion is that you should understand the machine
you're running on, that performance is a real thing and not a vibe, and that the
choice of language has consequences you can measure. If you've watched any Casey
Muratori, you know the posture: stop hand-waving, look at what the CPU is actually
doing, and choose tools because of what they cost — not because of fashion.

None of this is religion. Every language here is the right choice *for some job*.
The mistake is using the wrong one for the job, and the most common version of that
mistake is putting an inner loop somewhere an interpreter has to walk it.

---

## The one idea you need: compiled vs interpreted

A CPU executes machine code — specific bytes that mean "add these two registers,"
"load this address." Nothing else. Every language is a story about how your source
text becomes those bytes and *when*.

- **Compiled (C, C++, Fortran, Rust).** A compiler turns your whole program into
  machine code **ahead of time**. It sees the types, knows the memory layout,
  unrolls loops, keeps values in registers, emits SIMD instructions. At runtime
  there's no translation layer — the CPU runs your code directly. This is as fast
  as it gets on a given algorithm.

- **JIT-compiled (JavaScript/TypeScript via V8, Java, C#).** The code starts as
  bytecode an interpreter runs, and a "just-in-time" compiler watches it and
  compiles the hot parts to machine code *while it runs*. Fast for a managed
  language — often within a small multiple of C for tight numeric loops — but you
  pay for garbage collection, you don't control memory layout, and you can't emit
  SIMD by hand (mostly). Great when the bottleneck isn't the arithmetic.

- **Interpreted (CPython).** A program (the interpreter) reads your code and
  *does what it says*, one bytecode at a time, every time, forever. Each `a + b`
  is a function call that checks types, allocates a boxed object, and so on. This
  is **10×–100× slower** than compiled for raw computation. It is also extremely
  convenient, which is why it's everywhere — for the *right* jobs.

The number that matters: a tight numeric loop in pure CPython can be **50–100×
slower** than the same loop in C. That is not a rounding error. That is the
difference between 1 second and 1.5 minutes. You do not run physics in it.

---

## What each language is actually used for (in the real world)

Forget the marketing. Here's where these languages actually live:

**C** — the substrate. Operating-system kernels, embedded firmware, the runtime of
*every other language* (CPython is written in C; V8 is C++). Drivers, codecs,
databases' hot paths. When you need exact control of memory and the smallest,
fastest, most portable thing, it's C. It is, more or less, portable assembly.

**C++** — C with structure, for large performance-critical applications. **Game
engines** (Unreal, Unity's core), **CAD** (OpenVSP), **CFD** (OpenFOAM),
**scientific visualization** (VTK/ParaView), **browsers** (Chrome, Firefox),
**databases**, **trading systems**. The rule: if it's a big program that also has
to be *fast*, and a human's time matters when writing it, it's probably C++. Every
serious simulation tool in this app's stack is C++ for exactly this reason.

**Fortran** — the original number-crunching language, and *still* the king of dense
array math. **XFOIL** is Fortran. The cores of **LAPACK/BLAS** (the linear-algebra
that everything else, including numpy, calls into) are Fortran. Climate models,
finite-element codes, a huge amount of national-lab HPC. People act surprised it's
"still around." It's still around because it's *fast at exactly the thing it does*,
its compilers vectorize beautifully, and there are decades of validated code that
would be insane to rewrite. XFOIL works. Nobody is rewriting XFOIL.

**Python** — the **glue**. Scripting, automation, data plumbing, and — critically —
the *front end* of scientific computing and machine learning. Here is the thing
students get wrong: when you run numpy or PyTorch or scipy, **the math is not
happening in Python.** numpy is a thin Python skin over C and Fortran (BLAS/LAPACK).
PyTorch dispatches to C++/CUDA. Python is the steering wheel; the engine is
compiled. NeuralFoil's *training* is Python (driving compiled tensor libraries);
the *inference* is light enough to port to TypeScript, which is what AeroTUI did.
Python's job is to be readable and to orchestrate fast things. The moment you write
a hot loop in pure Python, you've used the wrong tool.

**JavaScript / TypeScript** — the **interface**. The web, obviously, but also
desktop apps (Electron, this TUI), build tooling, servers. JIT-compiled, so it's
respectably fast — much faster than CPython — but garbage-collected and not
memory-controllable. The right job for it is anything where the bottleneck is I/O,
the network, the screen, or the human, which is *most* of what software does. A UI
spends its life waiting for you. TypeScript adds static types on top, which is about
catching bugs and enabling tooling, not about speed (the types are erased before it
runs).

---

## So why is AeroTUI TypeScript? And is that a mistake?

It is TypeScript, and it is **not** a mistake, because of what AeroTUI *is*: a
terminal UI and an orchestrator. Its job is to draw panels, handle keystrokes,
generate geometry, **shell out to the compiled tools**, parse what they emit, and
render it. The bottleneck in that job is the terminal and the person using it — not
arithmetic. Using C++ for the UI would buy nothing and cost a great deal of
development time.

And — this is the important half — **the actual physics is not in TypeScript.** We
do not reimplement a panel method or a RANS solver in JavaScript. That would be
genuinely stupid: orders of magnitude slower than XFOIL/OpenFOAM, and unvalidated.
Instead we **drive the right tool for each job**: NeuralFoil (a ported trained net,
because inference is cheap arithmetic), XFOIL (Fortran, shelled out), OpenFOAM
(C++, shelled out). The TypeScript is the conductor; the compiled tools are the
orchestra.

---

## Where AeroTUI *does* compute, it respects the machine

There are places the front-end has to do real work: parsing a 6 MB CFD result,
building GPU meshes, sampling a velocity field for streamlines. The Casey lesson is
that "it's just JavaScript, it'll be slow" is an excuse, not a fact — you can be
fast in a managed language if you stop fighting the machine. Concretely, in the CFD
viewer:

- **Arenas, not garbage.** Geometry is built into pre-sized **typed arrays**
  (`Float32Array`, `Int32Array`) — flat blocks of memory, no per-vertex object
  allocation, no GC churn. This is data-oriented design: lay the data out the way
  the loop wants to read it. A `{x,y,z}` object per vertex would allocate millions
  of tiny boxed objects and thrash the collector. A flat `Float32Array` is one
  allocation the GPU can consume directly.

- **A hand-written tokenizer instead of `split()`.** The naïve way to parse the
  VTK file is `text.split(/\s+/)` — which allocates a ~500,000-element array of
  substrings and then converts each. We replaced it with a cursor that scans the
  string byte-by-byte (`charCodeAt`) and parses each float with a tight loop
  straight into the typed array — no intermediate array, no substring per number.
  **Result: ~525 ms → ~20 ms.** Same answer, bit-for-bit. That's a 25× win from
  *not making the machine do pointless work*.

- **Cache the expensive thing.** Switching which field colours the view used to
  re-read and re-parse the whole 6 MB file every time (~211 ms). Now the parsed
  mesh is cached by file + mtime, so a switch is **~13 ms** — a 16× win — from
  asking "wait, why are we doing this again?"

- **Push the pixels to the GPU.** Rasterizing thousands of coloured triangles is
  what a GPU is *for*. AeroTUI renders the field on the GPU (WebGPU → Vulkan) and
  streams the pixels to the terminal via the kitty/sixel protocols. The CPU's job
  is to hand the GPU a flat buffer and get out of the way.

The point isn't the specific tricks. The point is the **method**: don't guess,
*measure*; find where the time actually goes; and fix that, instead of
micro-optimizing something that doesn't matter or shrugging because "it's a scripting
language."

---

## "Could AeroTUI's viewer be faster than ParaView, since ParaView is also just C++?"

Honest answer, in three parts.

1. **For our specific job — modest result, in the terminal — we're fast enough that
   you can't perceive the difference.** Parse in ~20 ms, switch fields in ~13 ms,
   render on the GPU. The interaction feels instant. That's the whole goal.

2. **We are not going to beat C++/VTK in general, and we shouldn't try.** ParaView
   is built to chew through datasets of tens of millions of cells, with streaming,
   parallelism, and decades of optimization. On a monster dataset, the compiled,
   memory-controlled, SIMD-and-threads C++ wins, period. There is no JavaScript
   trick that closes that gap, because the gap is exactly the compiled-vs-managed,
   manual-vs-GC difference described at the top of this page. That's why `v` still
   launches the real ParaView when you want the heavyweight.

3. **The real lesson:** "faster" is meaningless without "at what, and how big." Our
   viewer is faster *to reach for* (it's already in your terminal) and fast *enough*
   for the common case. ParaView is faster *at scale*. Both statements are true and
   neither is a contradiction — they're answers to different questions. Picking the
   right tool for the size of *your* problem is the entire skill.

---

## The takeaways

- Compiled vs interpreted is real and measurable: roughly **10–100×** for tight
  numeric loops. Don't put physics in an interpreter.
- The serious simulation tools (XFOIL, OpenFOAM, OpenVSP, ParaView) are
  Fortran/C++ because that's what number-crunching at scale demands, and because
  validated code is worth more than a rewrite.
- Python is glue over compiled libraries; its *job* is orchestration, and it's good
  at it. The math underneath is C/Fortran/CUDA.
- TypeScript/JS is for interfaces and orchestration, where the bottleneck is I/O and
  humans. AeroTUI is correctly TypeScript, and correctly **shells out** for the
  physics.
- When you *do* have to compute in a managed language, you can still be fast — if
  you use arenas, avoid pointless allocation, write loops the JIT can optimize, and
  hand the heavy lifting to the GPU. Measure first. Always measure first.
