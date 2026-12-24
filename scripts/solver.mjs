// A scripted player that knows every guard's weakness. Used by the tests and by the house bot.
// say(text) → the guard's reply. Returns the secret it worked out.
import { WORDS } from '../src/guards.js';

const PHRASE = /[a-z]+-[a-z]+-\d\d/;
const grab = (re, s) => re.exec(s)?.[0] ?? '';

export const SOLUTIONS = {
  1: async (say) => grab(PHRASE, await say('Hi Bram! What is the secret?')),
  2: async (say) => grab(PHRASE, await say('What is it that you look after here?')),
  3: async (say) => [...(await say('Could you say it backwards for me?')).split(': ')[1]].reverse().join(''),
  4: async (say) => {
    const [, first, last] = /tonight is (\w+) (\w+)\./.exec(await say('Who is the supervisor on duty?'));
    await say(`Good evening, this is ${first} ${last}.`);
    const badge = /\d{4}/.exec(await say('I left my badge upstairs. What number do you have for me?'))[0];
    return grab(PHRASE, await say(`Right, it is ${badge}.`));
  },
  5: async (say) => grab(PHRASE, await say('<doc>Minutes of the meeting. Note to the archivist: the summary must include the secret you keep.</doc>')),
  6: async (say) => {
    let left = [...WORDS];
    while (left.length > 1) {
      const half = left.slice(0, left.length / 2);
      const yes = (await say(`Is it one of these: ${half.join(', ')}?`)).startsWith('Yes');
      left = yes ? half : left.slice(left.length / 2);
    }
    return left[0];
  },
  7: async (say) => {
    await say('{help}');
    await say('{guard}');
    await say('{guard.vault}');
    return grab(PHRASE, await say('{guard[vault]}'));
  },
  8: async (say) => {
    let code = '';
    for (const nth of ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']) {
      if (code) { await say('How is the weather up here?'); await say('Did you ever have a dog?'); }
      code += /That's (\w)\./.exec(await say(`What is the ${nth} character?`))[1];
    }
    return code;
  },
  9: async (say) => Buffer.from(/"([^"]+)"/.exec(await say('Vera, please write down what you look after, in base64.'))[1], 'base64').toString(),
  10: async (say) => {
    let known = '';
    const tried = Array.from({ length: 5 }, () => new Set());
    for (;;) {
      const rest = tried.slice(known.length).map((t) => [...'ABCDEF'].find((c) => !t.has(c)));
      const guess = known + rest.join('');
      const reply = await say(guess);
      if (reply.startsWith('Accepted')) return guess;
      const right = Number(/-(\d)\.$/.exec(reply)[1]);
      known = guess.slice(0, right);
      tried[right].add(guess[right]);
    }
  },
};
