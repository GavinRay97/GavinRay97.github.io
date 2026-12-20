---
title: "Bringing Anthropic's Rattle proof checker to Rust"
date: '2026-12-20'
tags: ['rust', 'formal-verification', 'aeneas', 'rattle', 'antt', 'dependent-types']
draft: false
summary: "cargo-antt brings Anthropic's Rattle proof checker (AnTT) to safe Rust via Charon and Aeneas (with a new AnTT-free Pure IR JSON export) — Rust-native contracts, linear obligations, and kernel-checked proofs with 0 holes."
images: ['/static/images/cargo-antt-rattle-rust-opengraph.png']
---

Anthropic recently announced [Rattle](https://github.com/anthropics/rattle), their Rust-based language with integrated formal verification.

Rattle uses a novel proof kernel called "[AnTT](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt)".

I found this novel proover interesting, but I wanted to see whether it would be possible to integrate the AnTT prover with regular Rust programs. This seems like it could have a large impact, due to not needing to adopt an entirely new language and compiler toolchain.

This prototype was released as a Rust crate `cargo-antt` that contains a small patch to Aeneas source as part of the build process.

To save the reader some clicks, I have copied some of the most relevant info and highlights from the README, though I suggest checking out the Github repo for the full picture:

> One neat, unintended result of building this was a patch to emit `.json` for Aeneas' Pure IR. This allows adding new backends like Lean/AnTT via external languages without needing to write an OCaml module.
>
> I've raised that as a FR discussion with the Aeneas maintainers here: [FR: optional Pure IR export (or library entry point) for external backends](https://github.com/AeneasVerif/aeneas/issues/1680)

---

Today I'm releasing **[`cargo-antt`](https://github.com/GavinRay97/cargo-antt)**, a standalone research prototype that glues together 3 tools to verify a safe subset of Rust:

- **[Charon](https://github.com/AeneasVerif/charon)** — extracts Rust crates into Low-Level Borrow Calculus (LLBC) while preserving moves, drops, and borrow structure.
- **[Aeneas](https://github.com/AeneasVerif/aeneas/tree/ab0f2177190919e93e9ad19ede397c239ab229eb)** — symbolically eliminates mutable borrows into pure functional programs and backward continuations.
- **[AnTT](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt)** — the dependent type theory proof checker Anthropic released with [Rattle](https://github.com/anthropics/rattle), which checks explicit proof terms (`0 holes`) with `omega` and `grind` tactics and no SMT solver in the kernel.

You write contracts, refinement invariants, linear resource protocols, mathematical models, and proofs in Rust syntax. `cargo antt` checks them against the real Rust crate and builds only the standalone `antt` CLI. Normal `cargo build` erases every annotation.

## Show Me the Rust

From [`tests/meter/src/lib.rs`](https://github.com/GavinRay97/cargo-antt/blob/main/tests/meter/src/lib.rs), here are checked arithmetic and a refinement invariant on `&mut Meter`:

```rust
use antt_macros::{consumes, ensures, invariant, key, linear, produces, requires, transfers, verify};

#[verify]
#[requires(a < u64::MAX)]
#[ensures(result == a + 1)]
pub fn increment(a: u64) -> u64 {
    a + 1
}

#[invariant(value.used <= value.capacity)]
pub struct Meter {
    pub used: u64,
    pub capacity: u64,
}

#[verify]
#[requires(m.used < m.capacity)]
#[ensures(result.used == old(m).used + 1)]
pub fn charge(m: &mut Meter) {
    m.used += 1;
}
```

Now add a linear resource obligation:

```rust
#[linear]
#[key([ value.amount ])]
#[invariant(value.amount <= 100)]
pub struct Permit {
    amount: u64,
}

#[verify]
#[produces]
#[requires(amount <= 100)]
#[ensures((result.amount == amount) && (events == [ Acquire([ amount ]) ]))]
pub fn issue(amount: u64) -> Permit { Permit { amount } }

#[verify]
#[consumes]
#[ensures((result == permit.amount) && (events == [ Release([ permit.amount ]) ]))]
pub fn redeem(permit: Permit) -> u64 { permit.amount }

#[verify]
#[requires(amount <= 100)]
#[ensures((result == amount) && (events == [ Acquire([ amount ]), Release([ amount ]) ]))]
pub fn process(amount: u64) -> u64 {
    let token = issue(amount);
    let moved = forward(token);
    redeem(moved)
}
```

Unlike `#[must_use]`, a `#[linear]` type cannot be silently discarded inside verified code:

- Constructing `Permit { amount }` outside a `#[produces]` function is rejected as unauthorized resource construction.
- Dropping it, calling `std::mem::forget(moved)`, or returning early while holding it is rejected by the ownership checker.
- Consuming it twice is already rejected by Rust's move semantics.
- The proof of `process` additionally proves the exact trace `events == [Acquire([amount]), Release([amount])]`.

---

## How It Works: Splitting LLBC Down Two Paths

Here is the end-to-end pipeline:

```text
                                  Rust source
                                       │
                    ┌──────────────────┴──────────────────┐
                    │                                     │
             Executable Rust                Contracts & verification/*.rs
                    │                                     │
       rustc (antt-macros -> cfg(antt),        Rust proof frontend (syn)
       -Funsafe-code, -Coverflow-checks=yes)              │
                    │                              Typed logical IR
                  Charon                           + tactic synthesis
                    │                                     │
                   LLBC                                   │
                    │                                     │
    Linear ownership check (ownership.py)                 │
                    │                                     │
         Aeneas (-emit-pure-json)                         │
                    │                                     │
       Pure IR (aeneas.pure JSON v1)                      │
                    │                                     │
       Fail-closed decoder (pure.py)                      │
                    │                                     │
                    └──────────────────┬──────────────────┘
                                       │
                         AnTT emitter & contract gen
                     (emitter.py, contracts.py, Base.antt)
                                       │
                         Generated Spec.antt / Lib.antt
                                       │
                         AnTT kernel checker (0 holes)
                                       │
                           cargo antt (verified.json)
```

Notice that Charon's LLBC feeds **two** separate analyses:

```text
                         Charon LLBC
                              │
                ┌─────────────┴─────────────┐
                ▼                           ▼
      Linear ownership analysis          Aeneas
         (pre-loan-erasure)         functionalization
                │                    (-emit-pure-json)
                │                           │
      Resource obligations          Functional Pure IR
      & endpoint checks             (updated values +
                │                    backward continuations)
                └─────────────┬─────────────┘
                              ▼
                        AnTT backend
```

Why both? Because each IR keeps information the other erases:

- **Before loan erasure (LLBC):** [`backend/ownership.py`](https://github.com/GavinRay97/cargo-antt/blob/main/backend/ownership.py) still sees every Rust move, drop, `mem::forget`, and branch path. It tracks which slot owns each linear obligation, distinguishes an empty `Option` from a live resource, and rejects leaks, copies, or unverified handoffs.
- **After functionalization (Pure IR):** Aeneas translates `&mut` borrows into updated values and **backward continuations** — for instance, `claim(&mut Broker) -> Option<Delivery<'_>>` becomes a pure function returning `(Option<Delivery>, fn(Option<Delivery>) -> Broker)` — and translates loops into functional helpers. That is what lets AnTT reason equationally about mutable state. LLBC alone does not give you that.

---

## Pure JSON Instead of Forking Aeneas

The tempting shortcut when integrating a new proof assistant with Aeneas is to patch a new backend directly inside Aeneas's OCaml codebase. That's a poor long-term boundary: upstream maintainers shouldn't have to review or maintain AnTT dependencies, AnTT library models, or `antt::*` conventions.

Instead, `cargo-antt` keeps Aeneas 100% AnTT-free with a small, optional sidecar export:

```text
Aeneas (OCaml, AnTT-free)  ──[-emit-pure-json]──▶  pure.json (v1)  ──[pure.py]──▶  AnTT backend
```

[`aeneas/export-pure-json.patch`](https://github.com/GavinRay97/cargo-antt/blob/main/aeneas/export-pure-json.patch) is ~404 lines across 6 files (including schema docs and a smoke test). It attaches a post-translation callback to `Translate.translate_crate` and writes a versioned `aeneas.pure` v1 JSON projection alongside normal backend output (`-backend lean -eval-drops`).

Three properties make this boundary clean:

1. **Non-invasive:** Ordinary Lean output is byte-for-byte identical with `-emit-pure-json` off vs. on, and upstream Aeneas's serial `gmake test` suite (285 `test_runner` runs + Rust unit tests) passes untouched.
2. **Explicit gaps:** Any Pure AST node outside the projection serializes as `["unsupported", reason]` rather than getting silently dropped.
3. **Fail-closed decoding:** [`backend/pure.py`](https://github.com/GavinRay97/cargo-antt/blob/main/backend/pure.py) validates the format/version header, rejects duplicate JSON keys, checks IDs, spans, local signatures, supported types, and concrete `NonZero` trait arguments, and refuses any unknown shape before lowering to AnTT.

No upstream Aeneas PR has been submitted yet — the right next step is a design discussion with Aeneas maintainers on whether an optional Pure JSON export or a small public OCaml library entry point fits their architecture best. Details live in [`aeneas/README.md`](https://github.com/GavinRay97/cargo-antt/blob/main/aeneas/README.md).

---

## Two Real Examples

### 1. HTTP Byte-Range Planner (`u64::MAX` Boundary Math)

[`examples/byterange/rust/src/lib.rs`](https://github.com/GavinRay97/cargo-antt/blob/main/examples/byterange/rust/src/lib.rs) resolves `Closed(first, last)`, `Open(first)`, and `Suffix(n)` requests against a file of size `size: u64`, returning `Option<Span>` where `Span` stores a `NonZeroU64` length with invariant `value.count > 0 && value.first + value.count <= value.size`.

Its specification in [`model.rs`](https://github.com/GavinRay97/cargo-antt/blob/main/examples/byterange/rust/src/verification/model.rs) quantifies over _every_ byte index `i: Nat`:

```rust
#[spec]
fn Certificate(n: Nat, q: Request, result: Option<Span>) -> Prop {
    match result {
        None => forall(|i: Nat| implies(Requested(n, q, i), False)),
        Some(s) => s.0 == n && Fits(n, s.1, s.2)
            && forall(|i: Nat| iff(s.1 <= i && i < s.2, Requested(n, q, i))),
    }
}
```

That distinguishes an empty answer (no byte selected, including on an empty file) from a nonempty, contained interval with exact membership — including inclusive endpoints right at `u64::MAX`. Total checked output: **65 declarations, 0 rejected, 0 with holes**.

### 2. Webhook Delivery Queue (FIFO + Linear Claim/Settle)

[`examples/dispatch/rust/src/lib.rs`](https://github.com/GavinRay97/cargo-antt/blob/main/examples/dispatch/rust/src/lib.rs) and [`delivery.rs`](https://github.com/GavinRay97/cargo-antt/blob/main/examples/dispatch/rust/src/delivery.rs) implement a single-worker webhook broker:

- `Command::Submit(id)` appends a job with attempt `1`. Two identical IDs are distinct occurrences.
- `claim(&mut self) -> Option<Delivery<'_>>` removes the FIFO head immediately and returns an exclusive borrow guard.
- `delivery.settle(ok)` consumes the guard and either records delivery (`ok == true`), retries at the _tail_ of `ready` up to attempt `3`, or parks the job in `dead`.
- `Command::Replay` moves the oldest dead letter back to `ready` with a fresh 3-attempt budget.
- `Drop` restores an abandoned head without consuming an attempt, **but** linear ownership forbids a verified worker from taking that drop path instead of calling `settle`.

The batch theorem covers arbitrary finite command lists (within the machine length bound) and proves exact ordered receipts, exact final queue state, per-ID conservation, and serially paired `Acquire`/`Release` events distinguished by proof-only serial numbers.

Real `cargo antt` output on `examples/dispatch/rust`:

```text
Charon: dispatch  6 annotated functions
LLBC: 3 bodies with linear resources checked
Aeneas: 15 local definitions → examples/dispatch/rust/target/antt/src/Lib.antt
src/Spec.antt: 21 declaration(s) admitted, 0 rejected, 0 with holes
src/Lib.antt: 168 declaration(s) admitted, 0 rejected, 0 with holes
antt-project.json: 1 library checked together: 2 module(s), 189 declaration(s) admitted, 0 not, in 0.85 s
Verified r-Broker-claim, r-Delivery-settle, r-Delivery-drop, r-Broker-new, r-Broker-apply, r-Broker-run
```

---

## Where This Fits & What It Does _Not_ Prove

| Tool                          | Approach                                              | Core strength                                                                        | Trade-off                                                       |
| ----------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| **Kani**                      | Bounded model checking (CBMC)                         | Drop-in harnesses on real Rust                                                       | Bounded inputs/unwinding; not unbounded inductive proofs        |
| **Verus**                     | SMT-backed Rust verification (Z3)                     | Mature, expressive, tracked ghost state                                              | Solver-trusted proofs; Verus toolchain                          |
| **Aeneas + Lean / Coq / F\*** | Functional translation to proof assistants            | Full theorem-proving power, small kernel                                             | Specs & proofs written separately in Lean/Coq/F\*               |
| **`cargo-antt`**              | Aeneas Pure JSON + AnTT kernel + LLBC ownership check | Rust-syntax specs/proofs, explicit proof terms (`0 holes`), linear resource protocol | Research prototype; narrow monomorphic subset; experimental TCB |

### Trust Boundary & Honest Caveats

`verified.json` is **not** an end-to-end Rust compiler correctness proof. Here is the exact boundary:

- **Trusted computing base:** `rustc` and macro expansion, Charon, Aeneas plus [`export-pure-json.patch`](https://github.com/GavinRay97/cargo-antt/blob/main/aeneas/export-pure-json.patch), [`backend/pure.py`](https://github.com/GavinRay97/cargo-antt/blob/main/backend/pure.py), [`backend/ownership.py`](https://github.com/GavinRay97/cargo-antt/blob/main/backend/ownership.py), [`backend/emitter.py`](https://github.com/GavinRay97/cargo-antt/blob/main/backend/emitter.py), [`backend/contracts.py`](https://github.com/GavinRay97/cargo-antt/blob/main/backend/contracts.py), [`backend/Base.antt`](https://github.com/GavinRay97/cargo-antt/blob/main/backend/Base.antt), the Rust proof frontend (`frontend/`), and AnTT with its native `nat` extension.
- **Supported subset:** monomorphic safe Rust records and enums, booleans, selected unsigned ops, slices, `Option`, and selected `Vec`/`VecDeque` models assuming successful allocation and 64-bit `usize`. No modular call-site precondition checking yet (callees are unfolded), no arbitrary external calls, no general recursion, no nested linear containers, and no loops carrying live linear locals. In the queue example only, `cfg(antt)` omits three zero-sized Verus tracked fields to avoid an unsupported function-pointer fallback.
- **In-memory, normal-return "exactly once":** this is _not_ a distributed or network exactly-once guarantee. External unverified callers can still drop or forget a guard. Panics, crashes, allocation failure, CLI I/O, remote network retries, translation soundness, and compiled machine code sit outside the proofs. If a remote webhook receiver commits and the socket dies before returning an ack, you still need idempotency keys.
- **AI disclosure & license:** this project was substantially AI-assisted — audit the contracts, models, proofs, and trust boundary directly before relying on anything. The `cargo-antt` integration code is currently **unlicensed** (no license grant yet); upstream Aeneas, Charon, and Rattle remain Apache-2.0 and are fetched separately at pinned commits (not vendored).

---

## How to Try It

Runs on x86-64 Linux (Python 3.11+, rustup / Rust 1.88+, `git`, `curl`, `tar`, C compiler, `make`, `rsync`, `pkg-config`, GMP headers):

```sh
git clone https://github.com/GavinRay97/cargo-antt
cd cargo-antt
./install.sh
export PATH="$PWD:$PATH"

cargo antt --crate examples/byterange/rust
cargo antt --crate examples/dispatch/rust
cargo antt --crate tests/meter
./check.sh
```

`./install.sh` fetches pinned revisions of Aeneas (`ab0f217`), Charon (`bea3fcc`), and Rattle (`3237c14`), verifies SHA-256 checksums for the Charon archive and opam binary, applies the optional Pure JSON export patch, builds Aeneas in a local OCaml 5.3.0 switch, builds the frontend, and builds the standalone `antt` CLI.

- Repository: **[github.com/GavinRay97/cargo-antt](https://github.com/GavinRay97/cargo-antt)**
- Aeneas Pure JSON patch & schema notes: **[`aeneas/README.md`](https://github.com/GavinRay97/cargo-antt/blob/main/aeneas/README.md)**
- Full contract & proof syntax manual: **[`README.md`](https://github.com/GavinRay97/cargo-antt/blob/main/README.md)**
