/* esm.sh - es-toolkit@1.44.0/dist/string/words */
var r=/\p{Lu}?\p{Ll}+|[0-9]+|\p{Lu}+(?!\p{Ll})|\p{Emoji_Presentation}|\p{Extended_Pictographic}|\p{L}+/gu;function t(p){return Array.from(p.match(r)??[])}export{r as CASE_SPLIT_PATTERN,t as words};
//# sourceMappingURL=words.mjs.map