/* Spirit Animals: which one comes, extracted verbatim from plugin.js */
import fs from 'node:fs';
const src = fs.readFileSync(new URL('./plugin.js', import.meta.url), 'utf8');
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
const { pick, keys } = new Function('const RS_PARTY = ' + JSON.stringify(['dragonfly', 'mole', 'hare', 'hog', 'snail'].map((k) => ({ k }))) + ';'
	+ cut('const RS_PARTY_ODDS', '/* Which creature, if any.') + cut('function rsPartyPick(', '\nclass RsParty {') + 'return { pick: rsPartyPick, keys: RS_PARTY.map((x) => x.k) };')();
let bad = 0;
const is = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ': ' + got + ' instead of ' + want)); };
is('the keys in plugin.js are the five', [...src.matchAll(/\{ k: '([a-z]+)', name: '/g)].map((m) => m[1]), keys);
is('off: nothing, not even for the last sub-task', pick('off', [], 'whole', 99, null, 0, 0), null);
is('the last sub-task brings the dragon', pick('some', [], 'whole', 0, 'dragonfly', .99, .5), 'dragonfly');
is('now and then: a high roll is quiet', pick('some', [], 'task', 0, null, .34, 0), null);
is('now and then: a low roll brings one', pick('some', [], 'task', 0, null, .33, 0), 'mole');
is('now and then: never more than three quiet ones', pick('some', [], 'task', 3, null, .99, 0), 'mole');
is('every task: always one', pick('all', [], 'task', 0, null, .99, .999), 'snail');
is('the dragon never comes for an ordinary task', [0, .2, .4, .6, .8, .99].some((x) => pick('all', [], 'task', 0, null, 0, x) === 'dragonfly'), false);
is('never the same twice in a row', [0, .3, .6, .99].some((x) => pick('all', [], 'task', 0, 'hog', 0, x) === 'hog'), false);
is('the only one left may repeat', pick('all', ['dragonfly', 'mole', 'hare', 'snail'], 'task', 0, 'hog', 0, .5), 'hog');
is('the dragon switched off: another one for the last sub-task', pick('some', ['dragonfly'], 'whole', 0, null, .99, 0), 'mole');
is('only the dragon on: quiet for ordinary tasks', pick('all', ['mole', 'hare', 'hog', 'snail'], 'task', 0, null, 0, 0), null);
is('all switched off', pick('all', keys, 'whole', 0, null, 0, 0), null);
is('now and then: quiet on the way to the last sub-task, however long', pick('some', [], 'sub', 99, null, 0, 0), null);
is('every task: sub-tasks too', pick('all', [], 'sub', 0, null, .99, 0), 'mole');
if (bad) { console.log(bad + ' failed'); process.exit(1); }
console.log('all passed');
