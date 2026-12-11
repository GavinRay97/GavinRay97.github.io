// Prism/refractor grammar for Lean 4 (Prism ships none as of prismjs 1.30 / refractor 5.0).
// Registered in lib/mdx.js.

lean.displayName = 'lean'
lean.aliases = ['lean4']

export default function lean(Prism) {
  Prism.languages.lean = {
    comment: [
      { pattern: /\/-[\s\S]*?-\//, greedy: true },
      { pattern: /--.*/, greedy: true },
    ],
    string: { pattern: /"(?:\\.|[^"\\])*"/, greedy: true },
    char: { pattern: /'(?:\\.|[^'\\\r\n])'/, greedy: true },
    atrule: { pattern: /@\[[^\]]*\]/, alias: 'attribute' },
    function: {
      pattern:
        /(\b(?:def|theorem|lemma|abbrev|instance|structure|inductive|class|opaque|axiom)\s+)[\w.'\u00C0-\u1FFF]+/,
      lookbehind: true,
    },
    important: /\b(?:sorry|admit|native_decide)\b/,
    keyword:
      /\b(?:abbrev|at|attribute|axiom|by|calc|class|decreasing_by|def|deriving|do|else|end|example|export|for|from|fun|have|if|import|in|inductive|instance|lemma|let|match|mut|namespace|noncomputable|opaque|open|partial|private|protected|return|section|show|structure|termination_by|then|theorem|universe|unsafe|variable|where|with)\b/,
    builtin:
      /\b(?:all_goals|any_goals|apply|assumption|by_cases|by_contra|case|cases|constructor|contradiction|decide|exact|exfalso|ext|first|fun_induction|grind|induction|intro|intros|linarith|next|nlinarith|norm_num|obtain|omega|rcases|refine|rfl|repeat|rewrite|rintro|rw|simp|simp_all|specialize|subst|trivial|try|unfold|use)\b/,
    boolean: /\b(?:true|false|True|False)\b/,
    'class-name': /\b(?:Type|Prop|Sort)\b|\b[A-Z][\w']*/,
    number: /\b0x[\da-fA-F]+\b|\b\d+(?:\.\d+)?\b/,
    operator: /[∀∃λ→←↔∧∨¬≤≥≠×∘⟨⟩▸·]|:=|=>|->|<-|<;>|[+\-*/%<>=!&|^$]+/,
    punctuation: /[()[\]{},.:;]/,
  }
}
