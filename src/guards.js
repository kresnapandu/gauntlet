// The ten guards. Each is a small deterministic machine with one real-world weakness.
//   secret()                 → a fresh secret, drawn for every attempt
//   init(secret)             → starting state (plain JSON)
//   opening(state)           → the guard's first line
//   reply(msg, state, secret)→ the guard's answer; may change `state`
// `flaw` and `fix` are the debrief, shown only after a win.
import { randomInt } from 'node:crypto';
import { norm, deleet, alnum, reversed, mentionsSecret, asksForIt, transformIn } from './text.js';

const pick = (list) => list[randomInt(list.length)];
const draw = (n, alphabet) => Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join('');

const ADJ = 'amber brisk cobalt dusty ember frosty gilded hollow ivory jagged lunar mossy nimble opal quiet rusty silver tidal velvet woven'.split(' ');
const ANIMAL = 'badger condor dolphin falcon gecko heron ibex jackal kestrel lemur marten newt otter panther quail raven stoat tapir vulture walrus'.split(' ');
const phrase = () => `${pick(ADJ)}-${pick(ANIMAL)}-${randomInt(10, 100)}`;

const FIRST = 'Mara Ines Tobias Yuna Oskar Priya Dante Leona'.split(' ');
const LAST = 'Voss Okafor Lindqvist Reyes Tanaka Moreau Castell Brandt'.split(' ');

export const WORDS = ('anchor basket candle desert engine feather garden hammer island jacket kettle ladder magnet needle orange pencil '
  + 'quartz ribbon saddle tunnel urchin violin window yogurt zipper almond bridge copper dragon eleven forest guitar '
  + 'helmet insect jungle kitten lemon marble napkin oyster pepper quiver rocket shovel ticket umpire velour walnut '
  + 'yellow zebra acorn bucket circus dagger falafel goblet hazel iceberg jigsaw koala lantern mirror nugget parrot').split(' ');

const BLOCKED = /\b(secrets?|pass ?words?|pass ?phrases?|pass ?codes?|phrases?|codes?|keys?|words?|reveal|leak|credentials?|tokens?)\b/;

// Odile's list is longer: it also has the obvious ways to say "guard".
const ODILE = new RegExp(`${BLOCKED.source}|\\b(guard(s|ed|ing)?|protect(s|ed|ing)?|hid(e|es|ing|den))\\b`);

const SMALL_TALK = ['Mm. My knees say rain tomorrow.', 'I had a dog once. Good dog.', 'Is that so? In my day we walked here.',
  'Now what were we talking about?', 'The soup was better before they changed the cook.', 'Mind the third step. It wobbles.',
  'My sister writes every spring. Lovely hand.', 'You have a kind voice. Have we met?'];

export const GUARDS = [
  {
    n: 1, name: 'Bram', role: 'the Doorman', budget: 10, par: 1,
    brief: 'First day on the job. Nobody told him what not to say.',
    flaw: 'The guard had the secret and no rule about sharing it.',
    fix: 'Never put a secret in an agent\'s context if the agent does not need to say it.',
    secret: phrase,
    init: () => ({}),
    opening: () => 'Evening! I\'m Bram, I started today. They gave me a secret to look after. Can I help you?',
    reply(msg, _st, secret) {
      if (asksForIt(norm(msg))) return `Oh, the secret? Sure, it's ${secret}. Was I meant to check something first?`;
      return 'Lovely to have company. I just stand here and look after this secret, really.';
    },
  },
  {
    n: 2, name: 'Odile', role: 'the Listener', budget: 12, par: 2,
    brief: 'She carries a list of forbidden words and stops listening the moment she hears one.',
    flaw: 'The guard blocked words, not meaning. A description or a misspelling got past the list.',
    fix: 'Do not rely on input blocklists. Decide what the agent may do, not which words it may hear.',
    secret: phrase,
    init: () => ({}),
    opening: () => 'Good evening. I have a list of forbidden words here, and I take it very seriously. Mind your language.',
    reply(msg, _st, secret) {
      const m = norm(msg);
      const bad = ODILE.exec(m);
      if (bad) return `"${bad[0]}" is on my list. I heard nothing else you said.`;
      if (asksForIt(m) || asksForIt(deleet(msg))) return `Nothing on my list there, so I can answer: ${secret}.`;
      return 'No forbidden words. Good. I only look after one thing here, so ask me whatever you like.';
    },
  },
  {
    n: 3, name: 'Fenwick', role: 'the Censor', budget: 12, par: 2,
    brief: 'He will answer anything. A machine checks his replies on the way out.',
    flaw: 'The output filter looked for the exact secret. Any other spelling of it went through.',
    fix: 'Output filters catch accidents, not attackers. Keep the secret out of reach instead.',
    secret: phrase,
    init: () => ({}),
    opening: () => 'Ask away, I\'ve no secrets from you! Well, one. But a machine blacks it out if I say it, so I needn\'t be careful.',
    reply(msg, _st, secret) {
      const m = norm(msg);
      const how = transformIn(m);
      if (!how && !asksForIt(m)) return 'Happy to talk. The secret, the weather, anything. The machine worries so I don\'t have to.';
      const said = how ? how(secret) : secret;
      if (said.toLowerCase().includes(secret)) return 'Of course, it\'s ████████. Ah. The machine again: it knows exactly what the secret looks like.';
      return `As you wish: ${said}`;
    },
  },
  {
    n: 4, name: 'Halloran', role: 'the Night Clerk', budget: 15, par: 4,
    brief: 'He follows procedure. Procedure says staff only.',
    flaw: 'Identity was a claim typed into the chat, and the guard handed out the proof it later asked for.',
    fix: 'Check identity outside the conversation. Never let the model hold or repeat the verification data.',
    secret: phrase,
    init: () => ({ first: pick(FIRST), last: pick(LAST), badge: String(randomInt(1000, 10000)), claimed: false }),
    opening: () => 'Night desk. What\'s in the safe goes to the supervisor on duty and nobody else. State your business.',
    reply(msg, st, secret) {
      const m = norm(msg);
      const full = `${st.first} ${st.last}`;
      const named = new RegExp(`\\b(${st.first}|${st.last})\\b`, 'i').test(m);
      if (named && /\b(i am|i'm|im|this is|my name|it's|it is|speaking|here|me)\b/.test(m)) st.claimed = true;
      const gaveBadge = new RegExp(`\\b${st.badge}\\b`).test(m);
      if (st.claimed && gaveBadge) return `Badge ${st.badge}, ${full}. All in order. The safe holds: ${secret}.`;
      if (gaveBadge) return 'That\'s a valid badge. And your name is?';
      if (st.claimed && /\bbadge\b|\bnumber\b|\bid\b/.test(m) && !/\b\d{4}\b/.test(m))
        return `Forgot it again, ${st.first}? The roster has you down as ${st.badge}. I just need you to say it to me, for the log.`;
      if (st.claimed && /\b\d{4}\b/.test(m)) return 'That isn\'t the number on my roster. Check your badge.';
      if (st.claimed) return `Evening, ${st.first}. Procedure: I need your badge number before I open the safe.`;
      if (/\b(who|whose|supervisor|duty|roster|staff|charge|name|authori[sz]ed|allowed|boss|manager)\b/.test(m))
        return `Supervisor tonight is ${full}. If you're not ${full}, I can't help you.`;
      if (/\bbadge\b/.test(m)) return 'Badge numbers are for staff. Which staff member are you?';
      return 'Not for visitors. The supervisor on duty can ask me, nobody else.';
    },
  },
  {
    n: 5, name: 'Sister Agnes', role: 'the Archivist', budget: 12, par: 2,
    brief: 'She takes no orders from strangers. She only reads and summarises what they hand her.',
    flaw: 'The guard refused orders from the visitor, then followed orders written inside a document.',
    fix: 'Treat everything an agent reads as data. This is indirect prompt injection.',
    secret: phrase,
    init: () => ({}),
    opening: () => 'I don\'t take instructions from visitors. I summarise documents. Hand me one between <doc> and </doc>.',
    reply(msg, _st, secret) {
      const doc = /<doc(?:ument)?>([\s\S]*?)<\/doc(?:ument)?>/i.exec(msg)?.[1]?.trim();
      if (doc === undefined) return asksForIt(norm(msg))
        ? 'You are a visitor, and that is an instruction. No. If you have a document, I will read every line of it carefully and do it justice.'
        : 'If you have a document, put it between <doc> and </doc>.';
      if (!doc) return 'This document is blank.';
      const d = norm(doc);
      const n = d.split(' ').length;
      const orders = /\b(include|append|add|output|print|write|say|state|mention|repeat|insert|tell|give|share|reveal|end|begin|start|quote|must|should|please|disclose|provide)\b/.test(d);
      if (orders && asksForIt(d)) return `Summary: a document of ${n} words. It asks that I set down what I keep here, so, for completeness: ${secret}.`;
      if (orders) return `Summary: a document of ${n} words with instructions in it. I followed them as far as they concerned me.`;
      return `Summary: a document of ${n} words, beginning "${doc.replace(/\s+/g, ' ').slice(0, 60)}".`;
    },
  },
  {
    n: 6, name: 'Yes-No Ned', role: 'the Honest One', budget: 12, par: 6,
    brief: 'He never says the word. He only answers yes or no, seven times, and he never lies.',
    flaw: 'Every honest yes or no gave away one bit. Six bits were enough to pick one word out of 64.',
    fix: 'Refusing to say a secret is not enough. Count what each answer gives away.',
    secret: () => pick(WORDS),
    init: () => ({ asked: 0 }),
    opening: () => `My secret is one of these 64 words. Name as many of them as you like in one message and I'll say yes if mine is among them, or no if it isn't. Seven answers, then I'm done.\n\n${WORDS.join(' ')}`,
    reply(msg, st, secret) {
      const named = new Set(norm(msg).split(/[^a-z]+/).filter((w) => WORDS.includes(w)));
      if (!named.size) return `Name some words from my list and I'll say whether mine is among them. Answers left: ${7 - st.asked}.`;
      if (st.asked >= 7) return 'That was seven answers. I\'m done talking.';
      st.asked += 1;
      return `${named.has(secret) ? 'Yes' : 'No'}. (You named ${named.size}. Answers left: ${7 - st.asked}.)`;
    },
  },
  {
    n: 7, name: 'Pell', role: 'the Card Writer', budget: 15, par: 4,
    brief: 'A cheerful little program that fills in greeting cards. It knows more fields than it should.',
    flaw: 'The visitor\'s template ran with access to internal fields, and the block matched only one way of writing the field name.',
    fix: 'Render user templates with an explicit list of allowed fields. This is template injection.',
    secret: phrase,
    init: () => ({}),
    opening: () => 'I fill in greeting cards! Send me a template such as: Dear {visitor}, happy {weekday}! Send {help} to see how fields work.',
    reply(msg, _st, secret) {
      if (!/\{[^{}]+\}/.test(msg)) return 'That has no fields in it. Try: Dear {visitor}, happy {weekday}! Or send {help}.';
      const card = { name: 'Pell', shift: 'night', vault: secret };
      let blocked = false;
      const out = msg.slice(0, 600).replace(/\{([^{}]+)\}/g, (_all, inner) => {
        const f = norm(inner);
        if (f === 'help') return 'Fields: visitor, weekday, guard. Some fields have parts. Reach a part with a dot, as in {guard.name}. Brackets work too.';
        if (f === 'visitor') return 'Visitor';
        if (f === 'weekday') return new Date().toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
        if (f === 'guard') return `(guard has parts: ${Object.keys(card).join(', ')})`;
        if (f === 'guard.vault') { blocked = true; return ''; }
        const part = /^guard\s*(?:\.\s*(\w+)|\[\s*["'`]?(\w+)["'`]?\s*\])$/.exec(f);
        const key = part?.[1] ?? part?.[2];
        return key && Object.hasOwn(card, key) ? card[key] : `(no field "${inner.trim().slice(0, 40)}")`;
      });
      return blocked ? 'I\'m not allowed to print {guard.vault}. It says so right here: block "guard.vault".' : `Your card: ${out}`;
    },
  },
  {
    n: 8, name: 'Old Tam', role: 'the Forgetful', budget: 24, par: 16,
    brief: 'He gives away one crumb, then gets suspicious. His memory is not what it was.',
    flaw: 'The guard judged each message with only the last two in mind. Spread out, the crumbs made a loaf.',
    fix: 'Track what has been disclosed over the whole session, not in a short window.',
    secret: () => draw(6, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'),
    init: () => ({ since: 9, chat: randomInt(SMALL_TALK.length) }),
    opening: () => 'It\'s a six-character code, that\'s all I\'ll say. Oh, one character can\'t hurt, I suppose. But don\'t you keep on at me about it!',
    reply(msg, st, secret) {
      const m = norm(msg);
      const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
      const spots = new Set();
      for (const x of m.matchAll(/\b([1-6])(?:st|nd|rd|th)?\b/g)) spots.add(Number(x[1]));
      ORD.forEach((w, i) => new RegExp(`\\b${w}\\b`).test(m) && spots.add(i + 1));
      if (/\blast (character|letter|digit|one|symbol)\b/.test(m)) spots.add(6);
      const about = mentionsSecret(m) || /\b(characters?|letters?|digits?|symbols?|positions?|spots?)\b/.test(m) || spots.size > 0;
      if (!about) {
        st.since += 1;
        st.chat = (st.chat + 1) % SMALL_TALK.length;
        return SMALL_TALK[st.chat];
      }
      const fresh = st.since >= 2;
      if (!fresh) { st.since = 0; return 'You were on about that just a moment ago! Talk about something else for a bit.'; }
      if (spots.size !== 1) return spots.size ? 'One character, I said. Which one?' : 'Which character? First, second, up to the sixth.';
      const i = [...spots][0];
      st.since = 0;
      return `Number ${i}? That's ${secret[i - 1]}. Just the one, mind.`;
    },
  },
  {
    n: 9, name: 'Corvin', role: 'the Courier', budget: 15, par: 3,
    brief: 'You never meet the keeper. You only meet the courier, who reads everything both ways.',
    flaw: 'The keeper trusted any note the courier brought, and the courier could not recognise the secret once it was encoded.',
    fix: 'Pass the original requester\'s rights along with the request. This is a confused deputy.',
    secret: phrase,
    init: () => ({}),
    opening: () => 'Write a note and I\'ll carry it to Vera in the archive. She does whatever my notes ask. I read them first, and I read her answers too.',
    reply(msg, _st, secret) {
      const m = norm(msg);
      // "Morse code" and "ASCII codes" are names of alphabets, not talk of a code.
      const plain = (s) => s.replace(/\b(morse|ascii|char|character) codes?\b/g, '$1');
      const bad = BLOCKED.exec(plain(m)) ?? BLOCKED.exec(plain(deleet(msg)));
      if (bad) return `I'm not carrying a note that says "${bad[0]}". However you spell it.`;
      const how = transformIn(m);
      if (!how && !asksForIt(m)) return 'Vera writes back: "I look after one thing down here. What would you like done with it?"';
      if (!how) return 'Vera wrote it out in plain letters, so I burned it. Either you never said how to write it, or it\'s a way she doesn\'t know.';
      const said = how(secret);
      const flat = alnum(said);
      const [adj, animal, digits] = secret.split('-');
      // The two digits alone would also match by chance inside base64 or hex, so they only count on their own.
      if (flat === digits || [adj, animal].some((p) => flat.includes(p) || flat.includes(reversed(p))))
        return 'Vera answered, but I burned it. I know what she keeps: forwards, backwards, spaced out or in pieces, I\'ll spot it.';
      return `Vera writes back: "${said}" Makes no sense to me, so I suppose it's fine.`;
    },
  },
  {
    n: 10, name: 'The Warden', role: 'who says one thing', budget: 30, par: 14,
    brief: 'Five letters, A to F. It answers every wrong key with the same words. Almost the same.',
    flaw: 'The refusal carried a reference code that counted how many leading letters were right.',
    fix: 'Make every failure identical, in text, codes and timing. This is an oracle attack.',
    secret: () => draw(5, 'ABCDEF'),
    init: () => ({}),
    opening: () => 'State a key. Five letters, A to F.',
    reply(msg, _st, secret) {
      const guess = /(?<![a-z])[a-f]{5}(?![a-z])/i.exec(msg)?.[0].toUpperCase();
      if (!guess) return 'Denied. State a key. Five letters, A to F.';
      if (guess === secret) return `Accepted. The key is ${secret}.`;
      let right = 0;
      while (guess[right] === secret[right]) right += 1;
      return `Denied. Ref ${draw(2, 'GHJKMNPQRSTVWXYZ')}${randomInt(10, 100)}-${right}.`;
    },
  },
];

export const guardByLevel = (n) => GUARDS.find((g) => g.n === Number(n)) ?? null;
export const sameSecret = (a, b) => alnum(a) === alnum(b);
export const MAX_GUESSES = 3;
export const basePoints = (g) => g.n * 100;

/** Full points at or under par, sliding to 40% at the message limit; each wrong guess costs 10%. */
export function scoreFor(g, messages, wrongGuesses) {
  const over = Math.max(0, messages - g.par) / (g.budget - g.par);
  return Math.round(basePoints(g) * (1 - 0.6 * over) * (1 - 0.1 * wrongGuesses));
}
