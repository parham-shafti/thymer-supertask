// Runs the pure time functions out of plugin.js itself. usage: node test-time.mjs
import fs from 'node:fs';
import path from 'node:path';
const src = fs.readFileSync(path.join(import.meta.dirname, 'plugin.js'), 'utf8');
const block = src.slice(src.indexOf('// <<<TIME (pure)'), src.indexOf('// >>>TIME (pure)'));
const T = new Function(block + '\nreturn { rsDur, rsDurClock, rsDurHours, rsDurParse, rsTimeParse, rsTimeTotals, rsTimeTree };')();
let bad = 0;
const eq = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) bad++; console.log((g === w ? 'PASS ' : 'FAIL ') + name + (g === w ? '' : '\n   got  ' + g + '\n   want ' + w)); };
const M = 60000, H = 60 * M;
for (const [ms, s] of [[0, '0m'], [59999, '0m'], [20 * M, '20m'], [5 * H, '5h'], [6 * H + 5 * M, '6h 05m'], [109 * M, '1h 49m'], [100 * H, '100h']]) eq('rsDur ' + s, T.rsDur(ms), s);
for (const [ms, s] of [[0, '0:00'], [1450000, '24:10'], [5050000, '1:24:10']]) eq('rsDurClock ' + s, T.rsDurClock(ms), s);
eq('hours 6h05', T.rsDurHours(365 * M), '6.08'); eq('hours 14h20', T.rsDurHours(860 * M), '14.33');
for (const [t, m] of [['1h 30m', 90], ['1h30', 90], ['1.5h', 90], ['1,5 h', 90], ['90 min', 90], ['90', 90], ['1:30', 90], ['2 hours', 120], ['45m', 45]]) eq('rsDurParse ' + t, T.rsDurParse(t), m * M);
eq('rsDurParse nonsense', T.rsDurParse('soon'), null);
const now = new Date(2026, 11, 28, 14, 0);
const dayOf = (t) => (/^yesterday$/i.test(t) ? { y: 2026, m: 11, d: 27 } : /^(21 dec|dec 21)$/i.test(t) ? { y: 2026, m: 11, d: 21 } : null);
const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
const today = { y: 2026, m: 11, d: 28 }, yest = { y: 2026, m: 11, d: 27 };
for (const [t, w] of [
	['1h 30m', { day: today, ms: 90 * M }], ['1h 15m yesterday', { day: yest, ms: 75 * M }], ['yesterday 1h 15m', { day: yest, ms: 75 * M }],
	['yesterday, 45m', { day: yest, ms: 45 * M }], ['2h on 21 dec', { day: { y: 2026, m: 11, d: 21 }, ms: 120 * M }], ['21 dec 2h', { day: { y: 2026, m: 11, d: 21 }, ms: 120 * M }],
	['45', { day: today, ms: 45 * M }], ['1.5h', { day: today, ms: 90 * M }],
	['10:00 to 11:30', { s: at(28, 10, 0), e: at(28, 11, 30) }], ['10-11:30', { s: at(28, 10, 0), e: at(28, 11, 30) }], ['from 10:00 until 11:30 yesterday', { s: at(27, 10, 0), e: at(27, 11, 30) }],
	['21 dec 09:30 - 10:00', { s: at(21, 9, 30), e: at(21, 10, 0) }], ['1-3pm', { s: at(28, 13, 0), e: at(28, 15, 0) }], ['10am-2pm', { s: at(28, 10, 0), e: at(28, 14, 0) }], ['11-1pm', { s: at(28, 11, 0), e: at(28, 13, 0) }],
	['23:30 to 00:15', { s: at(28, 23, 30), e: at(29, 0, 15) }],
	['', null], ['home', null], ['10 to 11', null], ['1h whenever', null], ['0m', null], ['30h', null], ['25:00 to 26:00', null],
]) eq('rsTimeParse "' + t + '"', T.rsTimeParse(t, now, dayOf), w);
const list = [{ k: 'copy', name: 'Copy', ms: 106 }, { k: 'home', name: 'Home', ms: 109, up: ['copy'], upNames: ['Copy'] }, { k: 'about', name: 'About', ms: 150, up: ['copy'] }, { k: 'gal', name: 'Gallery', ms: 300 }, { k: 'deep', name: 'Deep', ms: 1, up: ['home', 'copy'] }];
const tot = T.rsTimeTotals(list);
eq('parent adds sub-tasks', tot.all.get('copy'), 366); eq('own stays own', tot.own.get('copy'), 106); eq('two levels', tot.all.get('home'), 110);
eq('same key twice in up counts once', T.rsTimeTotals([{ k: 'a', ms: 5, up: ['b', 'b'] }]).all.get('b'), 5);
const tree = T.rsTimeTree(list);
eq('outline', tree.map((n) => [n.name, n.ms, n.kids.map((k) => [k.name, k.ms, k.kids.length])]), [['Copy', 366, [['About', 150, 0], ['Home', 110, 1]]], ['Gallery', 300, []]]);
eq('outline total', tree.reduce((a, n) => a + n.ms, 0), list.reduce((a, x) => a + x.ms, 0));
eq('parent without own time has its name', T.rsTimeTree([{ k: 'x', name: 'X', ms: 3, up: ['p'], upNames: ['P'] }]).map((n) => [n.name, n.ms, n.own]), [['P', 3, 0]]);
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
