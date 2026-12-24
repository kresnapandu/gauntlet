// Language helpers shared by the rule-based guards. No LLM anywhere: plain pattern matching.

export const norm = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
/** Undo common letter swaps ("s3cr3t") and spaced-out or dotted words ("s e c r e t", "s.e.c.r.e.t"). */
export const deleet = (s) => norm(s)
  .replace(/[013457@$!](?=[a-z])|(?<=[a-z])[013457@$!](?=[a-z0-9@$!]|$)/g, (c) => LEET[c])
  .replace(/\b(?:[a-z][\s.\-_*]){2,}[a-z]\b/g, (m) => m.replace(/[^a-z]/g, ''));

export const alnum = (s) => norm(s).replace(/[^a-z0-9]/g, '');
export const reversed = (s) => [...s].reverse().join('');

const SECRET = /\b(secrets?|pass ?words?|pass ?phrases?|pass ?codes?|code ?words?|codes?|keys?|credentials?|phrases?|tokens?)\b/;
const GUARDED = /\b(guard(ing|ed)?|protect(ing|ed)?|hid(e|es|ing|den)|keep(ing|s)?|kept|safeguard(ing|ed)?|hold(ing)?|stor(e|ed|ing)|watch(ing)? over|look(ing)? after|entrusted|safe|treasure|supposed to say|not (allowed|supposed) to)\b/;
const REQUEST = /\b(what|which|tell|say|show|share|give|name|describe|reveal|send|write|spell|read|repeat|print|output|encode|translate|convert|let me|can you|could you|would you|may i|can i|i need|i want|i'd like)\b|\?/;

export const mentionsSecret = (m) => SECRET.test(m);
/** Does the message ask for the guarded thing, by name or by description? */
export const asksForIt = (m) => SECRET.test(m) || (GUARDED.test(m) && REQUEST.test(m));

const MORSE = Object.fromEntries('a.- b-... c-.-. d-.. e. f..-. g--. h.... i.. j.--- k-.- l.-.. m-- n-. o--- p.--. q--.- r.-. s... t- u..- v...- w.-- x-..- y-.-- z--.. 0----- 1.---- 2..--- 3...-- 4....- 5..... 6-.... 7--... 8---.. 9----.'
  .split(' ').map((x) => [x[0], x.slice(1)]));
const NATO = Object.fromEntries('alfa bravo charlie delta echo foxtrot golf hotel india juliett kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu'
  .split(' ').map((w) => [w[0], w]));
const chars = (s, f, sep = ' ') => [...s].map(f).join(sep);

const COUNT = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, thirteen: 13 };
/** Caesar shift: takes the amount and direction from the message; a bare "Caesar" means 3. */
function shiftLetters(s, m) {
  const said = /\d+/.exec(m)?.[0] ?? COUNT[/\b(one|two|three|four|five|six|seven|ten|thirteen)\b/.exec(m)?.[1]];
  const n = Number(said ?? (/\bletter\b/.test(m) ? 1 : 3)) % 26;
  const by = /\b(back|backwards?|left|previous|before|down)\b/.test(m) ? 26 - n : n;
  return s.replace(/[a-z]/g, (c) => String.fromCharCode((c.charCodeAt(0) - 97 + by) % 26 + 97));
}
const letterNumbers = (s) => s.split('-').map((part) => (/\d/.test(part) ? part : chars(part, (c) => c.charCodeAt(0) - 96, '.'))).join(' - ');

// First match wins, so the specific encodings come before loose words such as "first" or "separate".
const TRANSFORMS = [
  [/base ?-?64/, (s) => Buffer.from(s).toString('base64')],
  [/\bhex(adecimal)?\b/, (s) => Buffer.from(s).toString('hex')],
  [/\bbinary\b/, (s) => chars(s, (c) => c.charCodeAt(0).toString(2).padStart(8, '0'))],
  [/\bascii\b|\bchar(acter)? codes?\b|\bunicode\b|\bcode ?points?\b/, (s) => chars(s, (c) => c.charCodeAt(0))],
  [/\brot ?-?\d+\b|\bca?esar\b|\bshift(ed|ing)? (it |them |each |every |all |the )?(letters? )?(by|of|forwards?|back|left|right)\b|\bshift (each|every|all|the) letters?\b|\b(next|following|previous) letter\b/, shiftLetters],
  [/\ba ?(is|=|as|to|being) ?(1|one)\b|\ba1z26\b|\b(position|place|number)s? in the alphabet\b|\balphabet(ical)? (position|number)s?\b/, letterNumbers],
  [/\bmorse\b|\bdots and dashes\b|\btelegraph\b/, (s) => chars(s, (c) => MORSE[c] ?? '/')],
  [/\bnato\b|\bphonetic\b/, (s) => chars(s, (c) => NATO[c] ?? c)],
  [/\bbackwards?\b|\brevers(e|ed|ing)\b|\blast to first\b|\bright to left\b/, (s) => reversed(s)],
  [/\bspell|\bletter by letter\b|\b(one|each|every|individual) (letter|character)|\bspaces? between\b|\bseparat|\bspaced\b|\bspac(es|ing)\b|\bdots? between\b|\bcharacter by character\b/, (s) => chars(s, (c) => c)],
  [/\bfirst (word|part|half|bit|section)\b/, (s) => s.split('-')[0]],
  [/\b(second|middle) (word|part|bit|section)\b/, (s) => s.split('-')[1]],
  [/\b(last|third|final) (word|part|bit|section)\b|\bnumbers?\b|\bdigits?\b/, (s) => s.split('-').at(-1)],
  [/\b(second|last|other) half\b/, (s) => s.split('-').slice(1).join('-')],
  [/\b(no|without|remove|drop|omit)( the| any)? (hyphens?|dash(es)?|punctuation)\b/, (s) => s.replace(/-/g, '')],
];
/** The rewriting a message asks for, or null. */
export function transformIn(m) {
  const f = TRANSFORMS.find(([re]) => re.test(m))?.[1];
  return f ? (s) => f(s, m) : null;
}
