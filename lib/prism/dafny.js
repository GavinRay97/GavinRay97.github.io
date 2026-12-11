// Prism/refractor grammar for Dafny (Prism ships none as of prismjs 1.30 / refractor 5.0).
// Registered in lib/mdx.js.

dafny.displayName = 'dafny'
dafny.aliases = ['dfy']

export default function dafny(Prism) {
  Prism.languages.dafny = {
    comment: [
      { pattern: /\/\*[\s\S]*?\*\//, greedy: true },
      { pattern: /\/\/.*/, greedy: true },
    ],
    string: { pattern: /@?"(?:\\.|[^"\\])*"/, greedy: true },
    char: { pattern: /'(?:\\.|[^'\\\r\n])'/, greedy: true },
    atrule: { pattern: /\{:[^}]*\}/, alias: 'attribute' },
    function: {
      pattern:
        /(\b(?:method|function|predicate|lemma|constructor|iterator)\s+(?:\{:[^}]*\}\s*)*)[\w']+/,
      lookbehind: true,
    },
    // Specification clauses get their own color so contracts stand out from code.
    builtin:
      /\b(?:requires|ensures|invariant|decreases|modifies|reads|assert|assume|expect|old|fresh|unchanged|allocated|forall|exists)\b/,
    keyword:
      /\b(?:abstract|break|by|calc|case|class|codatatype|const|continue|datatype|else|export|extends|for|function|ghost|greatest|if|import|include|iterator|label|least|lemma|match|method|module|new|newtype|opened|predicate|print|refines|return|returns|static|then|this|to|downto|trait|twostate|type|var|while|witness|yield|yields)\b/,
    boolean: /\b(?:true|false|null)\b/,
    'class-name': [
      /\b(?:array\d*|bool|char|int|map|imap|multiset|nat|object|ORDINAL|real|seq|set|iset|string|bv\d+)\b/,
      // Capitalized identifiers, but not member access like `a.Length`
      { pattern: /(^|[^.\w'])[A-Z]\w*/, lookbehind: true },
    ],
    number: /\b0x[\da-fA-F_]+\b|\b\d[\d_]*(?:\.\d+)?\b/,
    operator: /<==>|==>|<==|::|:=|:-|\.\.|!!|[+\-*/%<>=!&|^]+/,
    punctuation: /[()[\]{},.:;]/,
  }
}
