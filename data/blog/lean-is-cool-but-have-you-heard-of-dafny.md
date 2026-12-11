---
title: 'Lean is cool, but have you heard of Dafny?'
date: '2026-12-11'
tags: ['programming', 'llms', 'ai', 'formal-verification']
draft: false
summary: 'Lean gets the headlines for AI math. But if what you want is "make sure the code the agent wrote does what it says on the tin", Dafny has been doing that for over a decade, and LLMs are much better at it.'
images: ['/static/images/dafny-vs-lean-opengraph.png']
---

<TOCInline toc={props.toc} indentDepth={2} asDisclosure />

Lean is having a moment.

AlphaProof got IMO silver with it. Harmonic got gold with it. Terence Tao livestreams in it. Every other week there's a new "LLM + Lean" paper on the front page.

All of that is deserved. But it's created a weird blind spot: when people say "AI + formal verification", they almost always mean Lean, and they almost always mean _math_.

Meanwhile, the authorization engine behind AWS IAM (~1 billion requests per second) was rewritten in Dafny, proved equivalent to the old one, and shipped in 2024. [0]

If your goal is _**"make sure the code the agent wrote does what it says on the tin"**_, Dafny is the tool I'd reach for first. And LLMs are much, MUCH better at it than they are at Lean. [1]

# Some context

I've now written two posts that boil down to "I wish this existed":

- [Design by Contract and effects are essential for LLM-generated code](https://gavinray97.github.io/blog/design-by-contract-and-effects-for-llms)
- [Optimize Programming Languages for Verifying Code, Not Writing It](https://gavinray97.github.io/blog/optimize-languages-for-verifying-code-not-writing-it)

The short version: if generating an implementation is now the cheap part, and establishing that it's correct is the expensive part, we want languages where specs are first-class and a machine checks them.

The embarrassing part is that a very good version of this already exists, and has since ~2009.

# What is Dafny?

Dafny is a "verification-aware" programming language. It was created by Rustan Leino at Microsoft Research, and these days is developed mostly at AWS.

It looks like a fairly boring C#/TypeScript-ish language: classes, traits, generics, algebraic datatypes, mutable arrays, `while` loops.

The difference is that method signatures carry contracts:

- `requires`: preconditions
- `ensures`: postconditions
- `invariant`: loop invariants
- `decreases`: termination measures
- `modifies` / `reads`: framing (which heap state a method is allowed to touch)

The compiler translates your program + contracts into verification conditions (via an intermediate language called Boogie), and hands those to the Z3 SMT solver. If Z3 can't prove something, you get an error pointing at the exact clause that failed.

Once it verifies, Dafny compiles to C#, Java, JavaScript, Go, or Python (with C++ and Rust backends in varying states of completeness).

(Fun bit of trivia: Z3 was created by Leonardo de Moura, who went on to create Lean. So in some sense, these two are siblings.)

# Suppose we have a sorted array...

Below is a "lower bound" search, the kind of thing you'd write for looking up a key in a sorted index page:

```dafny
predicate Sorted(a: seq<int>) {
  forall i, j :: 0 <= i < j < |a| ==> a[i] <= a[j]
}

method LowerBound(a: array<int>, key: int) returns (idx: int)
  requires Sorted(a[..])
  ensures 0 <= idx <= a.Length
  ensures forall i :: 0 <= i < idx ==> a[i] < key
  ensures forall i :: idx <= i < a.Length ==> a[i] >= key
{
  var lo, hi := 0, a.Length;
  while lo < hi
    invariant 0 <= lo <= hi <= a.Length
    invariant forall i :: 0 <= i < lo ==> a[i] < key
    invariant forall i :: hi <= i < a.Length ==> a[i] >= key
  {
    var mid := lo + (hi - lo) / 2;
    if a[mid] < key {
      lo := mid + 1;
    } else {
      hi := mid;
    }
  }
  idx := lo;
}
```

```sh-session
$ dafny verify lb.dfy

Dafny program verifier finished with 3 verified, 0 errors
```

That's it! There is no proof here.

The `ensures` clauses are the spec: "everything left of `idx` is less than `key`, everything from `idx` onward is at least `key`."

The loop invariants are the only "help" the verifier needed, and they're just the comment you'd write anyway to explain why the loop is correct. Z3 does the rest.

# What happens when the agent gets it wrong

This is the part that matters for LLMs.

Say the model writes `hi := mid - 1` instead of `hi := mid` (an extremely plausible off-by-one):

```ps1
lb.dfy(13,22): Error: this invariant could not be proved to be maintained by the loop
   |
13 |     invariant 0 <= lo <= hi <= a.Length
   |                       ^^

lb.dfy(15,14): Error: this invariant could not be proved to be maintained by the loop
   |
15 |     invariant forall i :: hi <= i < a.Length ==> a[i] >= key
   |               ^^^^^^
```

Or it writes `lo := mid`, which loops forever when `hi == lo + 1`:

```ps1
lb.dfy(12,2): Error: cannot prove termination; try supplying a decreases clause for the loop
   |
12 |   while lo < hi
   |   ^^^^^
```

These are not test failures for some input you happened to think of. They're "this property does not hold, here is the line". That's a GREAT signal for an agent loop: write code, run `dafny verify`, read error, fix, repeat.

# The bug Java shipped for nine years

Here's my favorite demo.

Dafny's `int` is a mathematical integer, so the version above can't overflow. Real code uses machine integers, so let's define one:

```dafny
newtype i64 = x: int | -0x8000_0000_0000_0000 <= x < 0x8000_0000_0000_0000
```

Swap `int` for `i64` in `LowerBound`, and have the "agent" compute the midpoint the way most of us learned to:

```dafny
var mid := (lo + hi) / 2;
```

```ps1
overflow.dfy(20,19): Error: result of operation might violate newtype constraint for 'i64'
   |
20 |     var mid := (lo + hi) / 2;
   |                    ^
```

That's [the exact bug](https://research.google/blog/extra-extra-read-all-about-it-nearly-all-binary-searches-and-mergesorts-are-broken/) that sat in `java.util.Arrays.binarySearch` for about nine years before Joshua Bloch wrote it up in 2006.

No test you'd plausibly write catches it (you need an array with more than ~2^30 elements in the `int` case). The verifier catches it immediately, because "might overflow" is just another proof obligation.

# The same thing in Lean

Lean 4 is a dependently typed functional language and an interactive theorem prover. You write programs, you write theorems about them, and you write proofs of those theorems (usually with tactics).

The same function, written functionally:

```lean
def lowerBound (a : Array Int) (key : Int) (lo hi : Nat) : Nat :=
  if h : lo < hi then
    let mid := lo + (hi - lo) / 2
    if a[mid]! < key then lowerBound a key (mid + 1) hi
    else lowerBound a key lo mid
  else lo
termination_by hi - lo

theorem lowerBound_spec (a : Array Int) (key : Int) (hs : Sorted a) :
    let idx := lowerBound a key 0 a.size
    idx ≤ a.size ∧
    (∀ i (hi : i < a.size), i < idx → a[i] < key) ∧
    (∀ i (hi : i < a.size), idx ≤ i → key ≤ a[i]) := by
  sorry
```

The theorem statement is the spec. The `sorry` is where the work goes.

(My first attempt at the statement didn't even typecheck. I wrote `∀ i (hi : i < idx), a[i] < key`, and Lean rightly pointed out that `i < idx` doesn't prove `a[i]` is in bounds. Dependent types make you pay for that up front, in the spec itself.)

Here's one of the three cases of the actual proof, by functional induction over the recursion:

```lean
  fun_induction lowerBound a key lo hi with
  | case1 lo hi h mid hlt ih =>
    have hm : mid < a.size := by omega
    have hget : a[mid]! = a[mid] := by simp [hm]
    rw [hget] at hlt
    apply ih (by omega) h2
    · intro i hi hlt'
      by_cases him : i = mid
      · subst him; exact hlt
      · exact Int.lt_of_le_of_lt (hs i mid hi hm (by omega)) hlt
    · exact hhi
  -- ... case2, case3, plus a generalized helper lemma
```

The whole thing is 52 lines. The Dafny version is 25, and half of those are the spec.

That's not a knock on Lean. The Lean proof is checked by a small trusted kernel, it'll never time out, and it'll still check in ten years. But someone (or something) had to write the reasoning out by hand.

# Why the difference matters for agents

## 1. Who carries the proof burden

In Dafny, the agent writes code + invariants + the occasional `assert` hint. The SMT solver does the search.

In Lean, the agent writes the proof. Tactics like `omega`, `simp`, and the newer `grind` help a lot, but the structure of the argument is on the model.

This shows up in comparisons: The vericoding benchmark (12k+ tasks, nine frontier models, specs given, generate code + proof) found off-the-shelf models succeed about **82% of the time in Dafny, 44% in Verus, and 27% in Lean**. [1]

## 2. Who reviews the spec

In my DbC post, I argued that the human's job is shifting from "review the implementation" to "review the contract".

A `requires`/`ensures` block is reviewable by basically any engineer who has read Java or TypeScript. A Lean theorem statement is reviewable by someone comfortable with dependent types, `∀`, propositions-as-types, and implicit coercions. That's a much smaller pool of people.

If the spec is the artifact humans sign off on, it should be written in a language humans can read.

## 3. What the model sees

Dafny looks like the C#/Java/TS that models have seen a trillion tokens of.

Lean 4 has a much smaller corpus, a big Lean 3 -> 4 migration in its history, and a Mathlib that renames lemmas regularly. Anyone who's asked an LLM for a Lean proof has watched it confidently cite a lemma that was renamed two years ago (or never existed).

## 4. It ships

`dafny translate java` gives you Java you can drop into a JVM service. Same for C#, Go, Python, JS.

A caveat: Dafny's `int` is unbounded, so that version compiles to `java.math.BigInteger` everywhere. Use bounded newtypes like the `i64` above and you get plain `long`:

```java
public static long LowerBound(long[] a, long key) {
  ...
  while ((_0_lo) < (_1_hi)) {
    long _2_mid;
    _2_mid = (long) (long) ((_0_lo) + (dafny.DafnyEuclidean.EuclideanDivision(...)));
```

It's not pretty. (The IAM team wrote their own Dafny -> Java compiler specifically to get idiomatic, performant output.) But it runs where your business logic already runs.

Lean compiles to C. That's great for Lean programs, less great when the rest of your stack is a Spring Boot app.

# Agents will cheat. Plan for it.

Here's the version of `LowerBound` an agent writes when it can't get the invariant to go through:

```dafny
    var mid := lo + (hi - lo) / 2;
    assume {:axiom} false;
```

```
$ dafny verify cheat.dfy

Dafny program verifier finished with 3 verified, 0 errors
```

Whoops.

`assume false` makes everything after it true. `{:verify false}` on a method does the same at a coarser grain (Dafny does at least warn about that one). Lean has the same escape hatches: `sorry`, `axiom`, `native_decide`.

Dafny has a command specifically for this:

```sh-session
$ dafny audit cheat.dfy
cheat.dfy(18,4): Warning: LowerBound: Definition has `assume {:axiom}` statement in body.
  Possible mitigation: Replace with `assert` and prove.
Dafny auditor completed with 1 findings
```

(In Lean, `#print axioms lowerBound_spec` serves the same role.)

The sneakier failure is spec weakening: the agent deletes an `ensures` clause, the program verifies, and nothing complains. No tool catches that, because a weaker spec is a perfectly valid spec.

This is exactly why I want semantic PR diffs like "Postcondition weakened: `LowerBound`". Until then, the rules I'd give an agent look like:

```markdown
# Verification rules

- NEVER edit `requires` / `ensures` on an existing declaration without asking.
- No `assume`, `{:axiom}`, or `{:verify false}`.
- "Done" means `dafny verify` passes AND `dafny audit` reports 0 findings.
```

And the human review focuses on the diff to the contracts, not the 400 lines of loop bodies.

# Where Lean wins

So is Dafny just better? The answer is "yes" and also "no".

**SMT brittleness is real.** Dafny proofs can break because you changed an unrelated line, or bumped the Z3 version, or the solver got unlucky. "Could not be proved" might mean "false", or it might mean "Z3 gave up". For an agent, that ambiguity is a bad signal. A Lean proof that checks once keeps checking.

**Cedar actually moved from Dafny to Lean.** AWS's Cedar policy language started with Dafny proofs and ported them to Lean in 2024. Their reasoning: Dafny's automation was great for the authorizer's basic properties, but big meta-theory proofs (validator soundness) were brittle, and interactive proofs held up better over time. [2]

**The trusted base is smaller.** Lean trusts a small kernel (and there are independent checkers). Dafny trusts the Dafny frontend, Boogie, Z3, and the compiler backend you chose.

**The goal state is a fantastic feedback signal.** When a Lean tactic fails, you see exactly what's left to prove. That's a big part of why the math-AI people love it, and it's a legitimately better interface for a model than "might not hold".

**Math.** If you're proving theorems rather than shipping software, Mathlib is in a league of its own. This isn't close.

# So which one?

My rough heuristic:

- **Verified business logic, data structures, parsers, protocol state machines, "the code an agent wrote for my JVM/.NET/Go service"**: Dafny.
- **Language meta-theory, large proofs you need to survive for years, anything leaning on real mathematics**: Lean.
- **Rust**: Verus, and keep an eye on where `contracts` on nightly goes.

If you want to try it:

```bash
dotnet tool install --global dafny
dafny verify lb.dfy
```

(The `dotnet tool` package doesn't bundle Z3, so pass `--solver-path` or put a `z3` 4.12.x on your `PATH`. The VS Code extension bundles everything.)

# In Conclusion

The AI-for-math crowd picked Lean, and they picked right.

But most of us aren't proving theorems. We're trying to merge a PR an agent wrote, and know it's correct without reading every line.

Dafny has been built for just that job for +15 years. It would be a shame if the hype cycle walked right past it.

---

[0] Formally Verified Cloud-Scale Authorization (ICSE 2025): https://cdn.amazon.science/bb/40/22ac44f84f6d8eb625ac9666a00f/formally-verified-cloud-scale-authorization.pdf

[1] A benchmark for vericoding: formally verified program synthesis: https://arxiv.org/abs/2509.22908

[2] Cedar RFC 0032, Port Cedar formalization to Lean: https://cedar-policy.github.io/rfcs/0032-port-formalization-to-lean.html, and "How We Built Cedar": https://arxiv.org/abs/2407.01688

See also DafnyBench (2024), where Claude 3 Opus already generated enough hints to verify ~68% of 782 Dafny programs: https://arxiv.org/abs/2406.08467

> **AI (Dis)use Disclaimer:** No part of the prose was machine-generated. You will not find machine-written prose on this blog. I consider it deeply disrespectful.
>
> Claude Opus 5.5 was used to generate the OpenGraph image for this post, the frontmatter summary sentence, and the Lean + Dafny code
