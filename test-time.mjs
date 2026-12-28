// Runs the pure time functions out of plugin.js itself. usage: node test-time.mjs
import fs from 'node:fs';
import path from 'node:path';
const src = fs.readFileSync(path.join(import.meta.dirname, 'plugin.js'), 'utf8');
const block = src.slice(src.indexOf('// <<<TIME (pure)'), src.indexOf('// >>>TIME (pure)'));
const T = new Function(block + '\nreturn { rsDur, rsDurClock, rsDurHours, rsDurParse, rsTimeParse, rsTimeTotals, rsTimeTree, rsFormFill, rsFormTimes, rsTableClip, rsSpan, rsSpanStep, rsSpanLabel, rsSpanBars, rsAxis };')();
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
// the report's period
const d0 = (y, m, d) => new Date(y, m, d).getTime();
eq('week from Monday', T.rsSpan('week', at(27, 15, 0)), [d0(2026, 11, 21), d0(2026, 11, 28)]); eq('month', T.rsSpan('month', at(28, 9, 0)), [d0(2026, 11, 1), d0(2027, 0, 1)]);
eq('month forward', T.rsSpanStep('month', d0(2026, 0, 31), 1), d0(2026, 1, 1)); eq('week back', T.rsSpanStep('week', d0(2027, 0, 1), -1), d0(2026, 11, 25)); eq('year back', T.rsSpanStep('year', at(28, 9, 0), -1), d0(2025, 0, 1));
for (const [u, a, w] of [['week', d0(2026, 11, 23), '21 to 27 Dec 2026'], ['week', d0(2026, 11, 30), '28 Dec to 3 Jan 2027'], ['month', d0(2026, 11, 3), 'December 2026'], ['year', d0(2026, 11, 3), '2026'], ['all', 0, 'All Time']]) eq('label ' + w, T.rsSpanLabel(u, a), w);
const ses = [{ day: d0(2026, 11, 28), ms: 85 * M }, { day: d0(2026, 11, 28), ms: 24 * M }, { day: d0(2026, 11, 1), ms: 120 * M }];
const mb = T.rsSpanBars(ses, 'month', at(5, 0, 0)); eq('month has every day', mb.length, 31); eq('a day adds up', [mb[27].ms, mb[27].tip, mb[27].label], [109 * M, 'Mon 28 Dec', '28']);
eq('clock change keeps the days', T.rsSpanBars([{ day: d0(2026, 9, 26), ms: H }], 'month', d0(2026, 9, 3)).map((x) => x.ms).indexOf(H), 25);
eq('week names', T.rsSpanBars(ses, 'week', at(28, 0, 0)).map((x) => x.label).join(), 'Mon,Tue,Wed,Thu,Fri,Sat,Sun'); eq('year by month', T.rsSpanBars(ses, 'year', at(5, 0, 0)).map((x) => x.ms)[11], 229 * M);
eq('all, by month', T.rsSpanBars(ses.concat({ day: d0(2026, 9, 2), ms: H }), 'all', 0).map((x) => x.tip), ['October 2026', 'November 2026', 'December 2026']);
eq('all, by year', T.rsSpanBars(ses.concat({ day: d0(2023, 9, 2), ms: H }), 'all', 0).map((x) => x.ms), [H, 0, 0, 229 * M]);
eq('axis', [M, 109 * M, 150 * M, 9 * H].map((x) => { const a = T.rsAxis(x); return [a.step / M, a.top / M]; }), [[5, 5], [30, 120], [60, 180], [240, 720]]);
const list = [{ k: 'copy', name: 'Copy', ms: 106 }, { k: 'home', name: 'Home', ms: 109, up: ['copy'], upNames: ['Copy'] }, { k: 'about', name: 'About', ms: 150, up: ['copy'] }, { k: 'gal', name: 'Gallery', ms: 300 }, { k: 'deep', name: 'Deep', ms: 1, up: ['home', 'copy'] }];
const tot = T.rsTimeTotals(list);
eq('parent adds sub-tasks', tot.all.get('copy'), 366); eq('own stays own', tot.own.get('copy'), 106); eq('two levels', tot.all.get('home'), 110);
eq('same key twice in up counts once', T.rsTimeTotals([{ k: 'a', ms: 5, up: ['b', 'b'] }]).all.get('b'), 5);
const tree = T.rsTimeTree(list);
eq('outline', tree.map((n) => [n.name, n.ms, n.kids.map((k) => [k.name, k.ms, k.kids.length])]), [['Copy', 366, [['About', 150, 0], ['Home', 110, 1]]], ['Gallery', 300, []]]);
eq('outline total', tree.reduce((a, n) => a + n.ms, 0), list.reduce((a, x) => a + x.ms, 0));
eq('parent without own time has its name', T.rsTimeTree([{ k: 'x', name: 'X', ms: 3, up: ['p'], upNames: ['P'] }]).map((n) => [n.name, n.ms, n.own]), [['P', 3, 0]]);
// the session form: To and Length follow each other
const form = (o, ...steps) => { const ed = Object.assign({ from: '', to: '', len: '', auto: '', day: at(27, 0, 0) }, o); for (const [f, v] of steps) { ed[f] = v; T.rsFormFill(ed, f); } return ed; };
const show = (ed) => [ed.from, ed.to, ed.len];
eq('form: from, to gives length', show(form({}, ['from', '10:00'], ['to', '11:30'])), ['10:00', '11:30', '1h 30m']);
eq('form: from, length gives to', show(form({}, ['from', '10'], ['len', '1h 30m'])), ['10', '11:30', '1h 30m']);
eq('form: length, then from typed a digit at a time', show(form({}, ['len', '1h 30m'], ['from', '1'], ['from', '10'], ['from', '10:'], ['from', '10:15'])), ['10:15', '11:45', '1h 30m']);
eq('form: an edited session keeps To when From moves', show(form({ from: '10:00', to: '11:30', len: '1h 30m', auto: 'len' }, ['from', '10:30'])), ['10:30', '11:30', '1h']);
eq('form: over midnight', show(form({}, ['from', '23:30'], ['len', '45m'])), ['23:30', '00:15', '45m']);
const ft = (...st) => T.rsFormTimes(form({}, ...st));
eq('form saves two times', ft(['from', '10:00'], ['to', '11:30']), { s: at(27, 10, 0), e: at(27, 11, 30), ms: 90 * M, day: at(27, 0, 0) });
eq('form saves only a length', ft(['len', '45m']), { s: 0, e: 0, ms: 45 * M, day: at(27, 0, 0) });
eq('form over midnight ends the day after', ft(['from', '23:30'], ['to', '00:15']).e, at(28, 0, 15));
for (const st of [[], [['from', '10:00']], [['to', '10:00']], [['from', '10:00'], ['to', '10:00']], [['from', 'x'], ['to', '11:00']]]) eq('form refuses ' + JSON.stringify(st), ft(...st), null);
eq('untouched times keep their seconds', T.rsFormTimes(form({ from: '10:00', to: '10:01', auto: 'len', s: at(27, 10, 0) + 5000, e: at(27, 10, 1) + 20000 })).ms, 75000);
let gid = 0; const clip = T.rsTableClip('T', [['A', 'B'], ['x', ''], ['Total', '1']], () => 'g' + ++gid), tb = clip.items[1];
eq('table clip shape', [clip.type, clip.version, tb.type, tb.columns.length, tb.rows.map((r) => r.cells.map((c) => (c.items[0] || { text_segments: [] }).text_segments.join(':')))], ['thymer', '0.8', 'table', 2, [['bold:A', 'bold:B'], ['text:x', ''], ['bold:Total', 'bold:1']]]);
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
