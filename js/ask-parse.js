// ask-parse.js: turns the sentence in the Ask bar into a search. What is left once the rules took their words goes to
// the semantic search; "quoted words" stay exactly as typed. Each part found is a chip ("Read as"); removing a chip
// removes that part from the sentence.
//
//   parseAsk('someone says "good morning" in the rain')
//     -> { mode: 'said', words: 'in the rain', phrases: ['good morning'], chips: [{ kind, label, without }] }
(function (root) {
    // The words that name where to look, English and French. The longest match at the start of a word wins.
    const MODES = [
        ['said', /(?:(?:someone|somebody|they|he|she|quelqu'un|on|il|elle)\s+)?(?:who\s+)?(?:says?|said|saying|talks?\s+about|talking\s+about|mentions?|dit|disent|parlent?\s+de)(?=\s|$|")/i],
        ['sound', /(?:sounds?\s+(?:like|of)|(?:i\s+|we\s+|you\s+)?(?:can\s+)?hear|bruits?\s+(?:de|d'un|d'une)|sons?\s+(?:de|d'un|d'une)|on\s+entend)(?=\s|$|")/i],
        ['look', /(?:looks?\s+like|(?:i\s+|we\s+|you\s+)?(?:can\s+)?see|pictures?\s+of|ressemble\s+à|on\s+voit|images?\s+(?:de|d'un|d'une))(?=\s|$|")/i],
        ['titles', /(?:(?:a\s+)?(?:films?|movies?|tv\s+series|séries?|series)(?:\s+(?:about|sur|avec|with))?)(?=\s|$|")/i],
    ];
    const tidy = (s) => s.replace(/\s+/g, ' ').trim();

    function parseAsk(text) {
        const full = String(text || '').replace(/[“”«»]/g, '"').slice(0, 300);
        const phrases = [];
        const chips = [];
        let rest = full.replace(/"([^"]+)"/g, (quoted, inner, at) => {
            const phrase = tidy(inner);
            if (!phrase) return ' ';
            phrases.push(phrase);
            chips.push({ kind: 'phrase', label: phrase, without: tidy(full.slice(0, at) + full.slice(at + quoted.length)) });
            return ' '.repeat(quoted.length);          // the other parts keep their places
        }).replace(/"/g, ' ');

        // The sentence is about one place only, and says so at its start.
        let mode = 'all';
        const lead = rest.length - rest.trimStart().length;
        for (const [name, rule] of MODES) {
            const m = rest.slice(lead).match(rule);
            if (!m || m.index !== 0) continue;
            mode = name;
            chips.unshift({ kind: name, label: null, without: tidy(full.slice(0, lead) + full.slice(lead + m[0].length)) });
            rest = rest.slice(0, lead) + ' '.repeat(m[0].length) + rest.slice(lead + m[0].length);
            break;
        }
        return { mode, words: tidy(rest), phrases, chips };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = { parseAsk };
    else root.parseAsk = parseAsk;
})(typeof window !== 'undefined' ? window : globalThis);
