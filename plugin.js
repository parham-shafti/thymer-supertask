/**
 * Supertask (formerly Reschedule) — supercharged tasks without leaving the
 * keyboard: dates, timeblock hashtags, repeats, and order-by-status.
 *
 *   ⌘1 … ⌘9          set the timeblock hashtag on the caret's line
 *                    (#earlymorning #morning #latemorning #lunch #afternoon
 *                     #lateafternoon #dinner #evening #lateevening)
 *   ⌃+ / ⌃−          move the date one day forward / back
 *   ⌘⇧S              open the date box (calendar + type any date)
 *
 * ⌘ carries the timeblocks and the date box, ⌃ the one-day nudges. Anything
 * further out is a job for the date box, which is why the old ⌃⇧1–9 / ⌃⌥1–9
 * multi-day jumps were removed.
 *
 * AUDIT WARNING, learned the hard way: when extracting Thymer's default keymap
 * from the bundle, action ids contain UNDERSCORES. A regex of
 * `action:"([a-zA-Z.]+)",key:"..."` silently drops 40 bindings, including
 * global.launch_cmdpal_jump (⌘K) and global.journal_gohome (⌘J), both of which
 * were then wrongly reported as free. Use `[a-zA-Z._]+`. ⌘⇧S was cleared against
 * the corrected extraction AND against a raw substring search of the whole
 * bundle (0 hits for "Shift+S") AND the Electron accelerator list.
 *
 * ⌘⇧K was asked for and is NOT usable: it is Thymer's editor.url, and Thymer
 * registers its dispatcher with window.addEventListener("keydown", fn, true) at
 * app start, i.e. capture phase, before any plugin loads. Its handler therefore
 * runs first and a plugin cannot suppress it. Freeing it means rebinding
 * editor.url in Thymer's own Customize Keyboard Shortcuts, which a plugin has no
 * API to write.
 *
 * WHICH DATE MOVES
 * Every command resolves its target the same way, so one set of chords covers
 * both halves of the GTD system:
 *
 *   1. a focused row in a collection view  → that page's "Due Date" property
 *   2. a PAGE returned by a live search    → that page's "Due Date" property
 *   3. the caret's line carries a date     → that date
 *   4. the caret's line IS a page reference (one ref and nothing else)
 *                                          → the referenced page's "Due Date"
 *   5. anything else                       → a new date on the line, counted
 *                                            from today
 *
 * Rule 4 is deliberately strict, the same test Duplicate uses: a prose todo that
 * merely mentions [[Some Project]] moves its OWN date, never the project's.
 *
 * All of it works inside a live search, which needs the virtual-row remap in
 * editorSelection() — see the comment there.
 *
 * "Due Date" is looked up by NAME, not by field id. Every collection gives it a
 * different id (FVAMB0XBXED8FA5 in Actions, FHPCHCJ6WR8Q1F9 in Deals,
 * _dyn_due_date_datetime in the dynamic ones), so a name lookup is the only
 * thing that reaches all of them without hardcoding 30 ids.
 *
 * WHY THE DATE BOX IS OURS AND NOT THYMER'S
 * Thymer DOES have a native date picker, but it is reached through the `@` menu
 * ("Assign due date") as an insert flow at the caret. Two things put it out of
 * reach here: it assigns a date to the line you are on, so it can do nothing
 * about a PAGE's Due Date property, and the editor ignores synthetic input, so a
 * plugin cannot open it for you. The date chip itself is not a way in either —
 * verified over CDP against 1.0.18, `span.lineitem-datetime` carries a
 * `clickable` class but clicking it NAVIGATES TO THAT DAY'S JOURNAL, and
 * right-click offers no menu.
 *
 * So the date box is ours: a month grid plus a text field parsed with
 * `DateTime.parseDateTimeString`, which is Thymer's OWN parser, so "tomorrow",
 * "next monday", "aug 13", "week 10", "Q1 2024", "3 days from now" and "monday
 * to friday" behave exactly as they do when you type a date into a line. Typing
 * moves the grid to the month you named, so you can see which day it lands on.
 *
 * WHY NOT ⌥
 * ⌥1…⌥9 would eat @ $ | { and friends on a Swedish Mac layout, and ⌥←/⌥→ are
 * Thymer's own nav.wordLeft/wordRight. Audited against the shipped keymap: no
 * digit is bound on ANY modifier, and macOS only claims ⌃0 (Electron zoom
 * reset), so the ⌘ digit block is free. Timeblocks match on e.code, so the
 * physical 1–9 row works on any layout; the +/- nudges match on the character
 * instead, see match().
 */

/* ==== RECURRENCE ENGINE — start (test-recurrence.mjs extracts this verbatim) ====
 *
 * Apple Calendar's model, which is schedule-based: occurrences fall where the
 * RULE says, not N days after you happened to tick the last one. Ticking late
 * therefore never shifts the rhythm, and past occurrences are skipped rather
 * than piling up.
 *
 *   { f:'d', n:3, a:20260806 }                    every 3 days
 *   { f:'w', n:1, a:…, wd:[4] }                   every week on Friday
 *   { f:'m', n:1, a:…, md:[14] }                  every month on the 14th
 *   { f:'m', n:2, a:…, ord:1,  od:1 }             first Tuesday, every 2 months
 *   { f:'m', n:1, a:…, ord:-1, od:'day' }         last day of the month
 *   { f:'y', n:1, a:…, mo:[7], md:[14] }          every 14 August
 *
 * f  frequency d|w|m|y      n  interval (every n)      a  anchor date, YMD int
 * wd weekdays, 0=Mon..6=Sun                            mo months, 0=Jan..11=Dec
 * md month days, 1..31                                 ord 1..5, -1 last, -2 next to last
 * od 'day' | 'weekday' | 'weekendday' | 0..6           (used with ord)
 * u  until, YMD int — the rule stops firing past this date (Apple's End Repeat)
 */
function recurYmdToDate(n) { return new Date(Math.floor(n / 10000), (Math.floor(n / 100) % 100) - 1, n % 100); }
function recurDateToYmd(d) { return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
function recurWeekday(d) { return (d.getDay() + 6) % 7; } /* Mon = 0 */

/* Monday of that date's week, so "every 2 weeks" has a stable phase. */
function recurWeekStart(d) {
	const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
	x.setDate(x.getDate() - recurWeekday(x));
	return x;
}

/* Which day-of-month the ordinal rule picks in the month containing d, or 0. */
function recurOrdinalDay(d, ord, od) {
	const y = d.getFullYear();
	const m = d.getMonth();
	const last = new Date(y, m + 1, 0).getDate();
	const days = [];
	for (let day = 1; day <= last; day++) {
		const wd = recurWeekday(new Date(y, m, day));
		let ok;
		if (od === 'day') ok = true;
		else if (od === 'weekday') ok = wd <= 4;
		else if (od === 'weekendday') ok = wd >= 5;
		else ok = wd === od;
		if (ok) days.push(day);
	}
	if (!days.length) return 0;
	if (ord > 0) return days[ord - 1] || 0;
	return days[days.length + ord] || 0; /* -1 last, -2 next to last */
}

function recurMatches(rule, ymd) {
	if (!rule || !rule.f || !rule.a) return false;
	const n = Math.max(1, rule.n || 1);
	const d = recurYmdToDate(ymd);
	const a = recurYmdToDate(rule.a);
	if (ymd < rule.a) return false;

	const dayOfMonthOk = () => {
		if (rule.ord) return d.getDate() === recurOrdinalDay(d, rule.ord, rule.od);
		const md = rule.md && rule.md.length ? rule.md : [a.getDate()];
		if (md.indexOf(d.getDate()) >= 0) return true;
		/* a 31st rule still has to fire in a 30-day month, so clamp to the end */
		const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
		return d.getDate() === last && md.some((x) => x > last);
	};

	if (rule.f === 'd') {
		const days = Math.round((d - a) / 86400000);
		return days >= 0 && days % n === 0;
	}
	if (rule.f === 'w') {
		const wd = rule.wd && rule.wd.length ? rule.wd : [recurWeekday(a)];
		if (wd.indexOf(recurWeekday(d)) < 0) return false;
		const weeks = Math.round((recurWeekStart(d) - recurWeekStart(a)) / 604800000);
		return weeks >= 0 && weeks % n === 0;
	}
	if (rule.f === 'm') {
		const months = (d.getFullYear() - a.getFullYear()) * 12 + (d.getMonth() - a.getMonth());
		return months >= 0 && months % n === 0 && dayOfMonthOk();
	}
	if (rule.f === 'y') {
		const years = d.getFullYear() - a.getFullYear();
		if (years < 0 || years % n !== 0) return false;
		const mo = rule.mo && rule.mo.length ? rule.mo : [a.getMonth()];
		if (mo.indexOf(d.getMonth()) < 0) return false;
		return dayOfMonthOk();
	}
	return false;
}

/* First occurrence strictly after fromYmd. Scans forward a bounded number of
 * days, which is simpler and far harder to get wrong than closed-form maths,
 * and is instant at these horizons. Returns 0 if the rule never fires again. */
function recurNext(rule, fromYmd) {
	if (!rule || !rule.f) return 0;
	const n = Math.max(1, rule.n || 1);
	const horizon = rule.f === 'y' ? 366 * (n + 1) + 400 : rule.f === 'm' ? 31 * (n + 1) + 400 : 366 * 2;
	let d = recurYmdToDate(Math.max(fromYmd, rule.a || fromYmd));
	if (recurDateToYmd(d) <= fromYmd) d.setDate(d.getDate() + 1);
	for (let i = 0; i < horizon; i++) {
		const ymd = recurDateToYmd(d);
		if (ymd > fromYmd && recurMatches(rule, ymd)) return ymd;
		d.setDate(d.getDate() + 1);
	}
	return 0;
}

/* Human summary for the picker row, e.g. "Every 3 days", "Every week on Fri". */
const RECUR_DAYNAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const RECUR_MONTHNAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RECUR_ORDNAMES = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', '-2': 'next to last', '-1': 'last' };
function recurLabel(rule) {
	const base = recurLabelBase(rule);
	if (!rule || !rule.f || !rule.u) return base;
	return base + ' until ' + (rule.u % 100) + ' ' + RECUR_MONTHNAMES[Math.floor(rule.u / 100) % 100 - 1] + ' ' + Math.floor(rule.u / 10000);
}
function recurLabelBase(rule) {
	if (!rule || !rule.f) return 'Never';
	if (rule.from === 'c') {
		const n2 = Math.max(1, rule.n || 1);
		const unit = { d: 'day', w: 'week', m: 'month', y: 'year' }[rule.f];
		return (n2 === 1 ? 'Every ' + unit : 'Every ' + n2 + ' ' + unit + 's') + ' after completion';
	}
	const n = Math.max(1, rule.n || 1);
	const every = (unit) => (n === 1 ? 'Every ' + unit : 'Every ' + n + ' ' + unit + 's');
	const ordPart = () => RECUR_ORDNAMES[String(rule.ord)] + ' '
		+ (typeof rule.od === 'number' ? RECUR_DAYNAMES[rule.od] : rule.od === 'weekday' ? 'weekday' : rule.od === 'weekendday' ? 'weekend day' : 'day');
	if (rule.f === 'd') return every('day');
	if (rule.f === 'w') {
		const wd = (rule.wd && rule.wd.length ? rule.wd : []).slice().sort((x, y) => x - y);
		return every('week') + (wd.length ? ' on ' + wd.map((i) => RECUR_DAYNAMES[i]).join(', ') : '');
	}
	if (rule.f === 'm') {
		if (rule.ord) return every('month') + ' on the ' + ordPart();
		const md = (rule.md && rule.md.length ? rule.md : []).slice().sort((x, y) => x - y);
		return every('month') + (md.length ? ' on the ' + md.join(', ') : '');
	}
	if (rule.f === 'y') {
		const mo = (rule.mo && rule.mo.length ? rule.mo : []).slice().sort((x, y) => x - y);
		return every('year') + (mo.length ? ' in ' + mo.map((i) => RECUR_MONTHNAMES[i]).join(', ') : '')
			+ (rule.ord ? ' on the ' + ordPart() : '');
	}
	return 'Never';
}
/* The OTHER half of the model, which Apple has no equivalent for because a
 * calendar event is never "done": count the interval from the day it was
 * actually ticked. "Var tredje dag" for the plants means three days after you
 * watered, not three days after the schedule said you should have.
 *   from:'a' (default) = schedule, the Apple behaviour
 *   from:'c'           = count from completion
 * Only the interval applies in 'c' mode; weekday and month-day selections are
 * meaningless there and are ignored. */
function recurAddInterval(ymd, f, n) {
	const d = recurYmdToDate(ymd);
	if (f === 'd') { d.setDate(d.getDate() + n); return recurDateToYmd(d); }
	if (f === 'w') { d.setDate(d.getDate() + n * 7); return recurDateToYmd(d); }
	/* months and years clamp, so the 31st and 29 Feb survive short targets */
	const day = d.getDate();
	const t = new Date(d.getFullYear() + (f === 'y' ? n : 0), d.getMonth() + (f === 'm' ? n : 0), 1);
	const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
	t.setDate(Math.min(day, last));
	return recurDateToYmd(t);
}

/* The single entry point the completion handler uses. In schedule mode the
 * floor is max(due, today) so a task ticked late lands on the next FUTURE
 * occurrence instead of dredging up the ones that were missed. An `u` (until)
 * date ends the rule: an advance landing past it returns 0, in BOTH modes. */
function recurAdvance(rule, dueYmd, todayYmd) {
	if (!rule || !rule.f) return 0;
	const n = Math.max(1, rule.n || 1);
	/* a moved occurrence counts from the series date it stands for (rsMoveRule) */
	const base = rule.mv && rule.mv.t === dueYmd ? rule.mv.f : dueYmd;
	const next = rule.from === 'c'
		? recurAddInterval(todayYmd, rule.f, n)
		: recurNext(rule, Math.max(base || 0, todayYmd || 0));
	return rule.u && next > rule.u ? 0 : next;
}

/* A MOVED OCCURRENCE remembers the series date it stands for (his ruling
 * 2026-10-28): a yearly 2 Nov moved to 30 Oct and ticked comes back 2 Nov NEXT
 * year, not three days later. mv = {f: the series date, t: the date it was
 * moved to}; a second move keeps f, a move back home drops it, and it only
 * counts while the date still reads t. Null when nothing is to be stored:
 * no move, "from completion" (it counts from the tick anyway), a forward
 * trail (it never advances). */
function rsMoveRule(rule, oldYmd, newYmd) {
	if (!rule || !rule.f || rule.from === 'c' || rule.tr === 'f' || !oldYmd || !newYmd || oldYmd === newYmd) return null;
	const from = rule.mv && rule.mv.t === oldYmd ? rule.mv.f : oldYmd;
	const r = { ...rule };
	if (from === newYmd) delete r.mv; else r.mv = { f: from, t: newYmd };
	return r;
}

/* Every occurrence STRICTLY AFTER fromYmd up to and including the rule's
 * until date — the forward-trail expansion set. Schedule-based rules only:
 * "counted from completion" has no future schedule to lay out (each date
 * depends on when you actually tick), so it returns []. The cap is a safety
 * net against a distant until on a daily rule; hitting it is reported by the
 * caller, not silently truncated here — the caller can compare lengths. */
function recurOccurrences(rule, fromYmd, cap) {
	if (!rule || !rule.f || !rule.u || rule.from === 'c') return [];
	const out = [];
	let cur = fromYmd || 0;
	const max = Math.max(1, cap || 100);
	while (out.length < max) {
		const next = recurNext(rule, cur);
		if (!next || next <= cur) break;
		if (next > rule.u) break;
		out.push(next);
		cur = next;
	}
	return out;
}

/* The day of occurrence #n, where the ANCHOR IS OCCURRENCE #1 — Apple's
 * "End Repeat: After n times". Schedule-based rules only (completion mode
 * cannot know future days); returns 0 when it cannot answer. */
function recurNthOccurrence(rule, anchorYmd, n) {
	if (!rule || !rule.f || rule.from === 'c' || !anchorYmd || !n || n < 1) return 0;
	let cur = anchorYmd;
	for (let i = 1; i < Math.min(n, 500); i++) {
		const next = recurNext(rule, cur);
		if (!next || next <= cur) return 0;
		cur = next;
	}
	return cur;
}

/* Copy names for the forward-trail series (his ask 2026-08-10: identical
 * copies are indistinguishable, and users should pick the shape themselves).
 * One free-text TEMPLATE covers prefix, suffix, separator and every stepping
 * variant at once: {title} is the original's name, {n} the occurrence number
 * (the original is #1, so the first copy renders 2), and the date tokens come
 * from each copy's own occurrence day. Month names are ENGLISH by his call —
 * Thymer's dates already are. Replacement goes through functions so a title
 * containing $ never triggers .replace()'s pattern expansion. */
const RECUR_MONTHNAMES_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function recurIsoWeek(ymd) {
	const d = recurYmdToDate(ymd);
	const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
	t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3); /* Thursday of this week */
	const firstThursday = t.valueOf();
	t.setUTCMonth(0, 1);
	if (t.getUTCDay() !== 4) t.setUTCMonth(0, 1 + ((4 - t.getUTCDay()) + 7) % 7);
	return 1 + Math.round((firstThursday - t.valueOf()) / 604800000);
}
function recurCopyName(tpl, base, ymd, n) {
	const d = recurYmdToDate(ymd);
	return String(tpl == null ? '' : tpl)
		.replace(/\{title\}/g, () => String(base == null ? '' : base))
		.replace(/\{n\}/g, () => String(n))
		.replace(/\{year\}/g, () => String(d.getFullYear()))
		.replace(/\{month\}/g, () => RECUR_MONTHNAMES_FULL[d.getMonth()])
		.replace(/\{mon\}/g, () => RECUR_MONTHNAMES[d.getMonth()])
		.replace(/\{date\}/g, () => d.getDate() + ' ' + RECUR_MONTHNAMES[d.getMonth()])
		.replace(/\{day\}/g, () => String(d.getDate()))
		.replace(/\{week\}/g, () => String(recurIsoWeek(ymd)))
		.replace(/\s+/g, ' ').trim();
}

/* ==== RECURRENCE ENGINE — end ==== */

/* The DEFAULT timeblock set — Parham's day, in order. Since v0.11.0 users can
 * replace these per workspace via "Supertask: Settings" (slots
 * stored in config custom.rs_prefs + a localStorage mirror); this array is the
 * fallback when nothing is configured. Order here IS the ⌘-digit order. */
const TIMEBLOCKS = [
	{ code: 'Digit1', tag: '#earlymorning', label: 'Early Morning' },
	{ code: 'Digit2', tag: '#morning', label: 'Morning' },
	{ code: 'Digit3', tag: '#latemorning', label: 'Late Morning' },
	{ code: 'Digit4', tag: '#lunch', label: 'Lunch' },
	{ code: 'Digit5', tag: '#afternoon', label: 'Afternoon' },
	{ code: 'Digit6', tag: '#lateafternoon', label: 'Late Afternoon' },
	{ code: 'Digit7', tag: '#dinner', label: 'Dinner' },
	{ code: 'Digit8', tag: '#evening', label: 'Evening' },
	{ code: 'Digit9', tag: '#lateevening', label: 'Late Evening' },
];

const TIMEBLOCK_DEFAULT_SLOTS = TIMEBLOCKS.map((t) => ({ tag: t.tag, title: t.label }));

/* ORDER BY STATUS — the fixed collector order, per Parham's spec 2026-08-08
 * (Discuss moved before Blocked per his menu mock, 2026-08-08 pm): unflagged
 * tasks stay at the top with no heading in GROUP mode, then Starred, Alert,
 * Important, Billable, In Progress, Discuss, Blocked, and Done last with
 * Canceled under the same roof (Done on top, Canceled at the bottom inside
 * it). A collector row only exists while it has tasks. Activation is PER
 * HEADING: the mode lives as an rs_order meta property ('all' | 'done') on
 * the heading line itself, so it syncs across devices and each section
 * decides for itself — plus optional GLOBAL grouping choices in settings
 * (rs_prefs.globalBins) applied to every heading without an explicit conf. */
/* Collector rows read as "<flag icon> <status name>" — Thymer's OWN flag
 * icons (mined from the palette's set_flag_* commands), so a collector looks
 * like the status it gathers, not like a label we invented. Since v0.16.0
 * they are H5 HEADING lines (his ask), so they fold natively and read as
 * structure. */
const ORDER_BINS = [
	{ key: 'starred', label: 'Starred', icon: 'ti-star', statuses: ['starred'] },
	{ key: 'alert', label: 'Alert', icon: 'ti-alert-triangle', statuses: ['alert'] },
	{ key: 'important', label: 'Important', icon: 'ti-alert-square', statuses: ['important'] },
	{ key: 'billable', label: 'Billable', icon: 'ti-currency-dollar', statuses: ['billable'] },
	{ key: 'started', label: 'In Progress', icon: 'ti-player-play', statuses: ['started'] },
	{ key: 'discuss', label: 'Discuss', icon: 'ti-help', statuses: ['discuss'] },
	{ key: 'waiting', label: 'Blocked', icon: 'ti-player-pause', statuses: ['waiting'] },
	/* the no-status roof (his ask): SECOND TO LAST — under every status
	 * group, directly above Done (moved from first, his 2026-08-08 late
	 * call). Only meaningful alongside at least one REAL status group;
	 * binForStatus enforces that. binOrderTidy() re-seats collectors that
	 * were created under the old first-position rank. */
	{ key: 'tasks', label: 'Not Done', icon: 'ti-checkbox', statuses: ['none'] }, /* "Tasks" → "Todo" 0.17.2 → "Not Done" 2026-08-15 (his mockup) */
	{ key: 'done', label: 'Done', icon: 'ti-check', statuses: ['done', 'canceled'] },
];

/* THE PAGE-CHECKBOX STATES (his 2026-08-15 ask: "same Status as the todo").
 * Thymer draws a todo's status entirely from four theme custom properties —
 * `.tc-<name>` is nothing but `--ed-check-<name>-{icon,fg,bg,border}` — so a
 * page row can wear the SAME status by naming the same tokens. No colour and
 * no glyph is hardcoded here, which is why it lands correctly on every theme
 * including his; verified live, all nine resolve.
 *
 * `tc: null` is the plain empty box (his "Todo" bucket: In Backlog, Someday).
 * A value mapped to NOTHING, and an empty property, draw no box at all —
 * "om det inte finns Någon Action Status satt av mig, då är checkboxen inte
 * aktiverad". `decl` mirrors Thymer's own rule for that state verbatim; where
 * it sets a literal (alert's transparent border) we set the literal too.
 * GLYPH SIZE IS NOT IN THIS TABLE — it is measured off the live cascade per
 * status (see pcGlyph), because Thymer, the theme and his own Custom CSS all
 * have a say in it and a hardcoded number goes stale the moment any of them
 * moves. That is what left Important 29% small. */
const PC_STATES = [
	{ key: 'tasks', label: 'Not Done', icon: 'ti-checkbox', tc: null },
	{ key: 'started', label: 'In Progress', icon: 'ti-player-play', tc: 'started' },
	{ key: 'important', label: 'Important', icon: 'ti-alert-square', tc: 'exclaim' },
	{ key: 'alert', label: 'Alert', icon: 'ti-alert-triangle', tc: 'alert',
		extra: 'font-weight:bolder;border-color:transparent;background-color:transparent' },
	{ key: 'starred', label: 'Starred', icon: 'ti-star', tc: 'starred' },
	{ key: 'billable', label: 'Billable', icon: 'ti-currency-dollar', tc: 'dollar' },
	{ key: 'discuss', label: 'Discuss', icon: 'ti-help', tc: 'question' },
	{ key: 'waiting', label: 'Blocked', icon: 'ti-player-pause', tc: 'blocked' },
	{ key: 'done', label: 'Done', icon: 'ti-check', tc: 'done', doneLike: true },
	{ key: 'canceled', label: 'Cancelled', icon: 'ti-x', tc: 'canceled' },
];
const PC_STATE = (k) => PC_STATES.find((x) => x.key === k) || null;

/* The ⌃1-⌃9 STATUS SHORTCUT order (his call 2026-08-08 late) — deliberately
 * NOT the ORDER_BINS roof order: this is keyboard ergonomics (In Progress on
 * ⌃1), while the roofs keep the document order he designed. The settings
 * rows and the Shortcuts card render in THIS order. */
const STATUS_SHORTCUTS = ['started', 'important', 'alert', 'starred', 'billable', 'discuss', 'waiting', 'tasks', 'done'];

/* The DEFAULT chord order. Since 2026-08-15 it is only a default: the arrows
 * in Settings let a user decide which status each chord sets, the same way the
 * hashtag rows already worked. Any stored order is repaired against this list
 * on read, so a pref written by an older build — or one missing a status added
 * later — still yields all nine, in a sane order, exactly once. */
function rsStatusOrder(stored) {
	/* TEN SLOTS, HOLES AND ALL — the same model the hashtags use, and for the
	 * same reason: the chord IS the position, so without holes ⌃0 could only be
	 * reached by filling the nine before it. Nine statuses into ten slots means
	 * at least one hole by definition. Positions are preserved from the stored
	 * array; anything missing drops into the first free slot, so a pref written
	 * by an older build still yields all nine, exactly once. */
	const out = new Array(TB_SLOTS).fill(null);
	const seen = new Set();
	const src = Array.isArray(stored) ? stored : [];
	for (let i = 0; i < Math.min(src.length, TB_SLOTS); i++) {
		const k = src[i];
		if (STATUS_SHORTCUTS.indexOf(k) >= 0 && !seen.has(k)) { out[i] = k; seen.add(k); }
	}
	for (const k of STATUS_SHORTCUTS) {
		if (seen.has(k)) continue;
		const free = out.indexOf(null);
		if (free < 0) break;
		out[free] = k; seen.add(k);
	}
	return out;
}

/* PLATFORM: the chords and their labels differ off the Mac. Audited against
 * the bundle's Windows/Linux keymap AND Electron's menu accelerators
 * (2026-08-09): digits 1-9 are free on Ctrl and Alt everywhere (only Ctrl+0
 * is bound, sidebar focus), Ctrl+Shift+S is free (Ctrl+S = save), but
 * Ctrl+Plus/Minus are Electron's ZOOM accelerators on PC — hence Alt for the
 * nudges there. Win/Meta is avoided entirely on PC (the OS owns it). The
 * exclusive-modifier guards double as an AltGr shield: AltGr reports
 * ctrl+alt together and matches nothing. */
const IS_MAC = /Mac|iPhone|iPad|iPod/.test((navigator.platform || '') + (navigator.userAgent || ''));
/* labels for settings, the shortcuts card and toasts */
/* SLOT 10 IS THE 0 KEY — it sits right after 9 on the keyboard, so the tenth
 * slot is ⌘0 / ⌃0 rather than a chord nobody can reach (his 2026-08-15 ask). */
const TB_SLOTS = 10; /* ⌘1-9 then ⌘0 — ten keys, ten slots, holes allowed */
/* THE HASHTAGS STOP AT ⌘9 (his 2026-09-22 call): ⌘0 is a fixed Clear
 * Timeblock, so the hashtag side has nine slots while the status side keeps
 * all ten (⌃0 is still a status slot). TB_SLOTS is shared with rsStatusOrder,
 * which is why this is a second constant and not a change to that one. */
const TB_TAG_SLOTS = 9;
const KEY_N = (n) => (n >= 10 ? '0' : String(n));
const KEY_TAG = (n) => (IS_MAC ? '⌘' : 'Ctrl+') + KEY_N(n);
const KEY_STATUS = (n) => (IS_MAC ? '⌃' : 'Alt+') + KEY_N(n);
/* The same chords, SPELLED OUT, for the settings chips. The glyphs are right
 * in running text next to the thing they act on, but a chip on its own has no
 * context — "Ctrl + 1" reads on any platform (his call 2026-08-15). */
const KEY_TAG_TXT = (n) => (IS_MAC ? 'Meta + ' : 'Ctrl + ') + KEY_N(n);
const KEY_STATUS_TXT = (n) => (IS_MAC ? 'Ctrl + ' : 'Alt + ') + KEY_N(n);
const KEY_BOX = IS_MAC ? '⌘⇧S' : 'Ctrl+Shift+S';
const KEY_NUDGE = IS_MAC ? '⌃+ / ⌃−' : 'Alt++ / Alt+−';


const DUE_DATE_FIELD = 'Due Date';

/* The focused item in each collection view type — same selectors as Duplicate.
 * Every view tags its focused element, so there is no need to reach into the
 * view component's internal focus state. */
const CARD_SELECTORS = [
	'.board-card.is-focused[data-guid]',
	'.gallery-view-card.is-focused[data-guid]',
	'.collection-list-card.is-focused[data-guid]',
];

/* The native command palette's surface and typography, so the date box reads as
 * a first-party popover and follows the theme. Same variable chain as the Move
 * To / Quick Capture picker. */
/* ONLY the shell. The calendar inside deliberately carries Thymer's own
 * datepicker class names so the app's global stylesheet renders it — do not
 * restyle .day / .weekday / .datepicker-* here or the two will drift apart.
 *
 * TYPE SCALE — four sizes, nothing else:
 *   11.5px                   the uppercase header only
 *   13px                     the base: every row, menu item, form field, button
 *   var(--text-size-small)   the text input only, the primary field
 *   var(--text-size-smaller) secondary chips (+ End date, the repeat value)
 * .rs-repmenu is a BODY child, so it inherits the body size, not .rs-pop's —
 * it must set the base size itself or its options render bigger than the box. */
const CSS = `
.rs-pop {
	position: fixed; z-index: 99999; width: 320px;
	background: var(--cmdpal-bg-color, var(--app-bg, #26262b));
	color: var(--cmdpal-fg-color, var(--text-color, #ddd));
	border: 1px solid rgba(127,127,127,.4);
	border-radius: var(--radius-larger, 10px);
	box-shadow: 0 16px 48px rgba(0,0,0,.5);
	overflow: hidden; font-size: 13px; padding-bottom: 2px;
}
.rs-head {
	padding: 8px 12px; border-bottom: 1px solid rgba(127,127,127,.18);
	user-select: none; font-weight: 600; opacity: .75; font-size: 11.5px;
	text-transform: uppercase; letter-spacing: .04em;
	overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rs-input {
	width: 100%; box-sizing: border-box; border: none; outline: none;
	padding: 9px 12px; font-size: var(--text-size-small, .875rem);
	font-family: inherit; background: transparent;
	color: var(--cmdpal-fg-color, var(--text-color, #eee));
	border-bottom: 1px solid rgba(127,127,127,.18);
}
/* END-DATE MODE (his asks 2026-08-29): the span you drag out is VISIBLE —
 * the hovered-to days band together — and a day before the start is greyed
 * and refuses the click, exactly like native. */
.rs-pop .day { position: relative; }
.rs-pop .day .day-inner { position: relative; }
/* the band is CONTINUOUS and EXACTLY the endpoint chips' height (his calls
 * 2026-08-29). The chip's own padding box is SHORTER than it looks (its
 * ~1.65px borders — measured 16.7 vs 20), but the .day CELL is exactly the
 * chip's border-box height, so the band hangs off the cell with inset 0
 * vertically and bleeds sideways across the grid gaps on an OPAQUE tint
 * (accent mixed into the surface, so overlaps cannot double up). The
 * endpoints' solid chips paint above it. */
.rs-pop .day.rs-r0::before, .rs-pop .day.inrange::before, .rs-pop .day.rs-r1::before {
	content: ''; position: absolute; z-index: 0; top: 0; bottom: 0; left: -7px; right: -7px;
	background: color-mix(in srgb, var(--color-primary-500, #3aa37f) 16%, var(--cmdpal-bg-color, #26262b));
}
/* the ends ANCHOR UNDER the endpoint chips (left/right 50%), so nothing
 * pokes out before the start or after the end, and the radius is the house
 * 4px on the sliver that can show (his call 2026-08-29) */
.rs-pop .day.rs-r0::before { left: 50%; border-radius: 4px 0 0 4px; }
.rs-pop .day.rs-r1::before { right: 50%; border-radius: 0 4px 4px 0; }
/* the app has its OWN .inrange styling (native range support) — under our
 * band it drew a second box (his report 2026-08-29). One drawing: ours. */
.rs-pop .day.inrange { background: transparent; }
.rs-pop .day.inrange .day-inner { background: transparent; }
.rs-pop .day.rs-dis { opacity: .3; pointer-events: none; }
.rs-timerow {
	display: flex; align-items: center; justify-content: space-between;
	padding: 5px; line-height: 1.5;
}
.rs-timetoggle { display: flex; gap: 6px; align-items: center; }
.rs-timelbl { font-size: 13px; cursor: pointer; }
.rs-time {
	background: transparent; color: inherit; font-family: inherit;
	border: 1px solid rgba(127,127,127,.35); border-radius: 4px; padding: 1px 4px;
}
.rs-addend { cursor: pointer; font-size: var(--text-size-smaller); }
/* end-date mode is ARMED: the next day click picks the end, and the control
 * must say so — silently arming the mode looked exactly like a dead button */
.rs-addend.rs-armed {
	color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor));
	font-weight: 600;
}
.rs-foot {
	display: flex; align-items: center; justify-content: space-between; gap: 10px;
	padding: 7px 12px; border-top: 1px solid rgba(127,127,127,.18);
	margin-top: 4px;
}
.rs-result { font-weight: 600; }
.rs-result.rs-bad { opacity: .5; font-weight: 400; }
.rs-reprow {
	display: flex; align-items: center; justify-content: space-between; gap: 10px;
	padding: 5px 7px; line-height: 1.5; cursor: pointer; border-radius: 6px;
	margin: 0 5px;
}
.rs-reprow:hover { background: rgba(127,127,127,.16); }
/* right-aligned so a long value ("Every 2 years after completion") wraps away
 * from the Repeat label instead of mashing into it */
.rs-repval { display: inline-flex; align-items: center; gap: 3px; font-size: var(--text-size-smaller); text-align: right; }
.rs-repnow {
	padding: 2px 8px; border-radius: 4px;
	border: 1px solid rgba(127,127,127,.3);
	background: var(--ed-button-bg, transparent);
}
.rs-reprow:hover .rs-repnow { background: rgba(127,127,127,.22); }
/* Never stays quiet; a real rule lights up so it reads at a glance. The accent
 * is mixed 60/40 with the theme's TEXT colour, which darkens it on light
 * themes and lightens it on dark ones — --color-primary-500 alone washed out
 * in light mode. The set chip keeps an accent-tinted background on hover too,
 * because the grey hover plate made the value harder to read. */
.rs-repnow.rs-set {
	color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor));
	border-color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor));
	background: color-mix(in srgb, var(--color-primary-500, #3aa37f) 12%, transparent);
	font-weight: 600;
}
.rs-reprow:hover .rs-repnow.rs-set { background: color-mix(in srgb, var(--color-primary-500, #3aa37f) 20%, transparent); }
/* fixed and parented to <body>: .rs-pop has overflow:hidden, so a menu inside
 * it gets guillotined at the edge (Parham hit exactly that) */
.rs-repmenu {
	position: fixed; z-index: 100000; min-width: 170px;
	/* a whisper off the surface so the menu never melts into it: 7% of the
	 * fg mixed into the bg = slightly lighter on dark themes, slightly
	 * darker on light ones (his call — subtle, not loud). 4px = the radius
	 * standard. */
	background: var(--rs-menu-bg, #2A2A31); /* set at load: his exact hex on dark themes, a safe mix on light */
	border: 1px solid rgba(127,127,127,.4); border-radius: 4px;
	box-shadow: 0 10px 30px rgba(0,0,0,.5); padding: 4px; overflow: hidden;
	font-size: 13px;
	/* a touch off pure fg — full white popped too hard (his call) */
	color: var(--rs-menu-fg, #D5D4D4); /* set at load: his exact hex on dark, theme fg on light */
}
.rs-repmenu div { padding: 5px 10px; border-radius: 5px; cursor: pointer; white-space: nowrap; }
.rs-repmenu > div[data-v]:hover { background: rgba(127,127,127,.2); } /* real menu ROWS only — never the datepicker wrapper or its cells */
.rs-repmenu div.rs-on { color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor)); font-weight: 600; }
.rs-custom { padding: 8px 12px 10px; border-top: 1px solid rgba(127,127,127,.18); }
.rs-custom label { display: flex; align-items: center; gap: 8px; padding: 4px 0; min-width: 0; }
.rs-custom label span:first-child { opacity: .6; min-width: 118px; flex: 0 0 auto; }
/* long chip values ("Lay Out All Occurrences") must ellipsize INSIDE the
 * box, never poke out of it — the full text is always visible in the menu.
 * min-width:0 must sit on the LABEL SPAN too: it is itself a flex item of
 * the inline-flex chip, and its default min-width:auto blocked the shrink
 * (his second overflow report — the chip-level rule alone was not enough) */
.rs-custom .rs-sel { min-width: 0; max-width: 100%; }
/* the HARD CAP is what actually truncates: flex min-width alone let the
 * label keep its full width and the text ran to the box edge (his two
 * reports; live-measured — scrollWidth==clientWidth, no ellipsis) */
.rs-custom .rs-sel .rs-sel-lbl { min-width: 0; max-width: 148px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rs-custom input {
	background: transparent; color: inherit; font-family: inherit; font-size: 13px;
	border: 1px solid rgba(127,127,127,.35); border-radius: 4px; padding: 3px 7px;
}
.rs-custom .rs-int { width: 52px; }
/* the unit label sits in the BOX, not in a menu — using the menu foreground
 * made it near-invisible on light themes (his report: "day" barely readable
 * on white). Box text colour, quietened by opacity, works in both. */
.rs-unit { color: inherit; opacity: .55; }
.rs-custom .rs-until { width: 132px; }
.rs-until.rs-bad-date { border-color: rgba(220,90,90,.7); }
.rs-cnt {
	width: 46px; background: transparent; color: inherit; font-family: inherit; font-size: 13px;
	border: 1px solid rgba(127,127,127,.35); border-radius: 4px; padding: 1px 4px;
}
/* the Name Copies popover: template field + token hint + live preview */
.rs-namepop { padding: 11px 12px; width: 318px; }
/* PROGRESS BAR COLOURS, theme-scoped so no JS is involved. The fill no
 * longer mixes with --text-color: that mix BRIGHTENED the accent on dark
 * themes and darkened it on light ones (measured: fill luma 180 in dark),
 * which is why the bar read minty. Dark themes get his pick, "variant D" —
 * accent knocked 15% toward black against an almost-black track (fill 151,
 * track 22). Light themes keep the plain accent, where a black mix would
 * read heavy. */
:root {
	--rs-prog-fill: var(--color-primary-500, #3aa37f);
	--rs-prog-track: color-mix(in srgb, var(--text-color) 16%, transparent);
}
html.is-dark {
	--rs-prog-fill: color-mix(in srgb, var(--color-primary-500, #3aa37f) 85%, #000);
	/* the track stays at the original 16%: variant D's 7% took the unfilled
	 * half almost down to the page background and it stopped reading as a
	 * bar at all (his report). Only the FILL was meant to get darker. */
	--rs-prog-track: color-mix(in srgb, var(--text-color) 16%, transparent);
}
.rs-namepop input {
	width: 100%; box-sizing: border-box;
	background: transparent; color: inherit; font-family: inherit; font-size: 13px;
	border: 1px solid rgba(127,127,127,.35); border-radius: 4px; padding: 3px 7px;
}
/* neutralize the menu-row styling the popover's divs inherit from
 * .rs-repmenu div (nowrap was clipping the preview text) */
.rs-namepop div { padding: 0; border-radius: 0; cursor: default; white-space: normal; }
/* the token legend, rebuilt to HIS mock (2026-08-10): bordered chips in a
 * two-column grid, token first + a muted example after, hairline under the
 * field, 4px radius everywhere; hovering lights the chip in the accent */
.rs-name-sep { border-top: 1px solid rgba(127,127,127,.22); margin: 9px 0; }
.rs-name-hint { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; font-size: 12px; }
.rs-namepop .rs-tokrow {
	display: flex; align-items: baseline; gap: 6px; min-width: 0;
	border: 1px solid rgba(127,127,127,.3); border-radius: 4px;
	padding: 4px 9px; cursor: pointer; white-space: nowrap;
}
.rs-namepop .rs-tokrow:hover,
.rs-namepop .rs-tokrow.is-on {
	border-color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor));
}
.rs-namepop .rs-tokrow:hover .rs-tok-t,
.rs-namepop .rs-tokrow.is-on .rs-tok-t { color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor)); }
.rs-tok-t { flex: 0 0 auto; }
.rs-tok-l { opacity: .5; overflow: hidden; text-overflow: ellipsis; }
.rs-name-off { font-size: 11px; opacity: .45; margin-top: 9px; }
/* the live preview sits UNDER THE FIELD (his mock), one example on the
 * generic "Title of Page" stand-in; the chips grid follows it */
.rs-name-prev { font-size: 12px; opacity: .7; margin-bottom: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rs-name .rs-sel-lbl { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* HIS DRAWN SPEC (2026-08-09), with the plugin owning EVERY dimension —
 * the app's compact-picker cells carry fixed sizes and a fixed grid height
 * that overflowed and clipped anything responsive. Exact arithmetic:
 * 7×30px columns + 6×2px gaps = 222; box = 16 + 222 + 16 = 254. Equal
 * padding on all sides by construction; month nudged right; near-square. */
.rs-minical { width: 254px; } /* provisional — squareUp() measures the render and sets the exact square + equal air */
/* THE root cause of six skewed rounds, read straight from appui.css:
 * .datepicker-compact ships padding-left:10px + padding-right:20px, and its
 * header another 5px — every layout attempt inherited that tilt. Zero them. */
.rs-minical .datepicker-wrapper { width: auto; padding: 0; }
.rs-minical .datepicker-calendar { width: auto; padding: 0; }
.rs-minical .datepicker-header { display: flex; align-items: center; padding: 0 0 0 4px; margin-bottom: 10px; }
.rs-minical .datepicker-weekdays,
.rs-minical .datepicker-days {
	display: grid; grid-template-columns: repeat(7, 25px);
	gap: 3px 2px; width: max-content; height: auto; min-height: 0;
	margin: 0 auto;
}
.rs-minical .datepicker-weekdays { margin-bottom: 7px; }
.rs-minical .weekday { width: 25px; text-align: center; padding: 0; font-size: 11px; }
.rs-minical .day {
	width: 25px; height: 22px; margin: 0; padding: 0;
	display: flex; align-items: center; justify-content: center;
}
.rs-minical .day .day-inner { font-size: 12px; width: 18px; height: 18px; padding: 2px; }
.rs-minical .current-month { font-size: 13px; }
.rs-mc-nav { cursor: pointer; padding: 0 9px; opacity: .55; user-select: none; }
.rs-mc-nav:hover { opacity: 1; }
.rs-custom input[type="radio"], .rs-custom input[type="checkbox"] {
	border: none; padding: 0; width: auto;
	accent-color: var(--color-primary-500, #3aa37f);
}
/* the day / month-day / month grids: multi-select toggle cells */
.rs-days, .rs-mdays, .rs-months { display: grid; gap: 3px; margin: 3px 0 5px; }
.rs-days { grid-template-columns: repeat(7, 1fr); }
.rs-mdays { grid-template-columns: repeat(7, 1fr); }
.rs-months { grid-template-columns: repeat(4, 1fr); }
.rs-cell {
	text-align: center; padding: 2px 0; border-radius: 4px; cursor: pointer;
	user-select: none; border: 1px solid rgba(127,127,127,.25);
}
.rs-cell:hover { background: rgba(127,127,127,.16); }
.rs-cell.is-on {
	color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor));
	border-color: color-mix(in srgb, var(--color-primary-500, #3aa37f) 60%, var(--text-color, currentColor));
	background: color-mix(in srgb, var(--color-primary-500, #3aa37f) 14%, transparent);
	font-weight: 600;
}
.rs-ordrow { display: flex; gap: 6px; padding: 2px 0 4px 22px; }
/* the half of the monthly/yearly choice that is not active, greyed like Apple */
.rs-dim { opacity: .4; pointer-events: none; }
/* Plugin-drawn dropdowns replace the native <select>: the macOS menu renders
 * at the SYSTEM font size (unstylable, reported too small) and can close
 * without firing change, stranding focus outside the box — the original
 * Enter-dead bug. Our own menu keeps typography, focus and keys in-house. */
.rs-sel {
	display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
	font-size: 13px; padding: 3px 8px; border-radius: 4px; /* the 4px standard */
	border: 1px solid rgba(127,127,127,.35);
}
.rs-sel:hover { background: rgba(127,127,127,.16); }
.rs-sel .ti-chevron-down { opacity: .5; font-size: .85em; }
/* TOUCH: a tap on a day only SELECTS it, so a finger has no way to commit —
   Enter and the double click are both mouse-and-keyboard affordances. Save and
   Clear go BELOW the footer, full width: the box keeps its own width, and an
   expanded Repeat panel pushes them down instead of past them. */
.rs-tbtns { display: none; flex-direction: column; gap: 8px; padding: 0 10px 10px; }
.rs-pop.rs-touch .rs-tbtns { display: flex; }
/* the footer's own Clear would come back on the next show() (it toggles inline
   display), so the touch shape takes it out in CSS, where nothing overrides it */
.rs-pop.rs-touch .rs-foot .rs-clear { display: none !important; }
.rs-tbtn {
	height: 44px; display: flex; align-items: center; justify-content: center;
	border-radius: 4px; font-size: 13.3px; font-weight: 600; letter-spacing: .02em;
	cursor: pointer; user-select: none;
}
.rs-tsave { background: var(--button-primary-bg-color, #4caea1); color: light-dark(#fff, #0f0f11); }
/* Thymer's OWN red (the enum chip pair), not a pure signal red: it reads as
   destructive without outshouting Save, and it follows the theme both ways. */
.rs-tclear { background: var(--enum-red-bg, #3d2a30); color: var(--enum-red-fg, #e8a0a8); }
.rs-clear {
	cursor: pointer; font-size: 13px; white-space: nowrap;
	padding: 3px 9px; border-radius: 5px;
	border: 1px solid rgba(127,127,127,.3);
}
.rs-clear:hover { background: rgba(127,127,127,.2); }
/* -- Settings, 2026-10-06 redesign: the shell Google Calendar's settings use
 * (side rail, caps group labels, boxed rows, switches, one footer), so the
 * plugins read as one family. Colour comes from Thymer's tokens with the dark
 * values as fallbacks, so light themes follow. ---------------------------- */
.rs-back {
	position: fixed; inset: 0; z-index: 99998;
	background: rgba(0, 0, 0, .35);
	display: flex; align-items: center; justify-content: center;
	padding: 24px;
}
.rs-settings {
	--rs-fg: var(--color-text-100, #ededed);
	--rs-fg2: color-mix(in srgb, var(--color-text-100, #ededed) 62%, var(--cmdpal-bg-color, #212126));
	--rs-fg3: var(--color-text-700, #8a8a8a);
	--rs-line: color-mix(in srgb, var(--color-text-100, #ededed) 6%, transparent);
	--rs-edge: color-mix(in srgb, var(--color-text-100, #ededed) 10%, transparent);
	--rs-raise: color-mix(in srgb, var(--color-text-100, #ededed) 2.5%, transparent);
	--rs-hover: color-mix(in srgb, var(--color-text-100, #ededed) 7%, transparent);
	--rs-field: var(--input-bg-color, #111113);
	--rs-accent: var(--color-primary-500, #65c8bb);
	--rs-sel: var(--cmdpal-selected-bg-color, #44837b);
	--rs-sel-fg: var(--cmdpal-selected-fg-color, #ededed);
	--rs-warn: #e0b050;
	--rs-r: var(--radius-normal, 3px);
	position: relative; z-index: 99999;
	width: 780px; height: 680px; max-width: 100%; max-height: calc(100dvh - 48px);
	display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box;
	background: var(--cmdpal-bg-color, #212126); color: var(--rs-fg);
	border: 1px solid var(--rs-edge); border-radius: var(--rs-r);
	box-shadow: 0 24px 64px rgba(0,0,0,.55);
	font-size: 13.5px;
}
.rs-settings * { box-sizing: border-box; }
.rs-settings .ti { font-size: 16px; line-height: 1; }
.rs-set-head { display: flex; align-items: flex-start; gap: 12px; padding: 18px 20px 14px; border-bottom: 1px solid var(--rs-line); flex: none; }
.rs-set-head-icon { width: 32px; height: 32px; border-radius: var(--rs-r); flex: none; display: flex; align-items: center; justify-content: center; color: var(--rs-accent); background: color-mix(in srgb, var(--rs-accent) 12%, transparent); }
.rs-set-head-icon .ti { font-size: 18px; }
.rs-set-head-text { flex: 1; min-width: 0; }
.rs-set-head h1 { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.3; }
.rs-set-ver { margin-left: 8px; font-size: 12px; font-weight: 400; color: var(--rs-fg3); }
.rs-set-head p { margin: 3px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--rs-fg2); }
.rs-set-ib { width: 26px; height: 26px; flex: none; border: 0; padding: 0; border-radius: var(--rs-r); background: transparent; color: var(--rs-fg2); display: flex; align-items: center; justify-content: center; cursor: pointer; }
.rs-settings .rs-set-ib { font-size: 14px; }
.rs-set-ib:hover { color: var(--rs-fg); background: var(--rs-hover); }
.rs-set-ib.is-danger:hover { background: color-mix(in srgb, var(--enum-red-bg, #d64545) 40%, transparent); }
.rs-set-ib.is-hidden { visibility: hidden; }
.rs-settings .rs-set-close { width: 30px; height: 30px; font-size: 16px; }
.rs-set-body { flex: 1; min-height: 0; display: flex; }
.rs-set-nav { width: 196px; flex: none; padding: 12px 10px; border-right: 1px solid var(--rs-line); display: flex; flex-direction: column; gap: 2px; }
.rs-set-nav-short { display: none; }
.rs-set-nav button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: 0; border-radius: var(--rs-r); background: transparent; color: var(--rs-fg2); font: inherit; font-size: 13px; text-align: left; cursor: pointer; white-space: nowrap; }
.rs-set-nav button:hover { color: var(--rs-fg); }
.rs-set-nav button.is-on { background: var(--rs-hover); color: var(--rs-fg); }
.rs-set-content { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; padding: 20px 24px 24px; }
.rs-set-pane { display: flex; flex-direction: column; gap: 22px; }
.rs-set-pane h2 { margin: 0; font-size: 14px; font-weight: 600; }
.rs-set-part { display: flex; flex-direction: column; gap: 22px; }
.rs-set-part + .rs-set-part { border-top: 1px solid var(--rs-line); padding-top: 22px; }
.rs-set-part h3 { margin: 0; font-size: 13.5px; font-weight: 600; }
.rs-set-lead { margin: 4px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--rs-fg2); }
.rs-set-group { display: flex; flex-direction: column; gap: 8px; }
.rs-set-cap { display: flex; align-items: baseline; justify-content: space-between; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--rs-fg3); }
.rs-set-cap span { font-size: 12px; letter-spacing: 0; text-transform: none; color: var(--rs-fg2); }
.rs-set-box { border: 1px solid var(--rs-line); border-radius: var(--rs-r); background: var(--rs-raise); }
.rs-set-row { display: flex; align-items: center; gap: 12px 16px; padding: 12px 14px; }
.rs-set-row + .rs-set-row { border-top: 1px solid var(--rs-line); }
.rs-set-row-text { flex: 1 1 auto; min-width: 0; }
.rs-set-row-title { font-size: 13.5px; color: var(--rs-fg); }
.rs-set-row-title.rs-due-coll { display: flex; align-items: center; gap: 8px; }
.rs-settings .rs-due-coll .ti { font-size: 15px; opacity: .8; }
.rs-set-row-sub { font-size: 12px; line-height: 1.45; color: var(--rs-fg2); margin-top: 2px; }
.rs-cel-pic { flex: none; width: 64px; height: 48px; }
.rs-cel-pic svg { overflow: hidden !important; }
.rs-cel-dim .rs-cel-pic, .rs-cel-dim .rs-set-row-title, .rs-cel-dim .rs-set-row-sub { opacity: .5; }
.rs-cel-pic .rs-ca-mouth, .rs-cel-pic .rs-ca-flame, .rs-party .rs-ca-mouth, .rs-party .rs-ca-flame { transform: scale(0); }
.rs-party { position: fixed; inset: 0; z-index: 2147483000; overflow: hidden; pointer-events: none; contain: strict; }
.rs-party * { pointer-events: none; }
.rs-party-stage { position: absolute; left: 0; top: 0; overflow: visible; }
.rs-party-host { position: absolute; left: -190px; top: -150px; width: 380px; height: 300px; will-change: transform; }
.rs-set-note { margin: 0; font-size: 12px; line-height: 1.55; color: var(--rs-fg3); }
.rs-set-note.is-warn { color: var(--rs-warn); }
.rs-set-note.is-pad { padding: 12px 14px; }
/* switch: a real checkbox under a drawn track, so the change handlers and
   the keyboard keep working */
.rs-set-switch { position: relative; width: 36px; height: 20px; flex: none; cursor: pointer; }
.rs-set-switch input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
.rs-set-switch span { position: absolute; inset: 0; border-radius: 10px; background: color-mix(in srgb, var(--rs-fg) 16%, transparent); transition: background .15s; pointer-events: none; }
.rs-set-switch span::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--rs-fg); transition: transform .15s; }
.rs-set-switch input:checked + span { background: var(--rs-sel); }
.rs-set-switch input:checked + span::after { transform: translateX(16px); }
.rs-set-switch input:focus-visible + span { outline: 2px solid color-mix(in srgb, var(--rs-accent) 60%, transparent); outline-offset: 2px; }
.rs-set-check { appearance: none; -webkit-appearance: none; width: 18px; height: 18px; margin: 0; flex: none; border-radius: var(--rs-r); border: 1px solid color-mix(in srgb, var(--rs-fg) 28%, transparent); background: transparent; cursor: pointer; }
.rs-set-check:checked { border-color: var(--rs-sel); background: var(--rs-sel) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23ededed' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12l5 5l10 -10'/%3E%3C/svg%3E") center / 12px no-repeat; }
.rs-set-check:focus-visible { outline: 2px solid color-mix(in srgb, var(--rs-accent) 60%, transparent); outline-offset: 2px; }
/* the key tables: one grid per row, the same tracks in the header */
.rs-set-table { padding: 4px 0; }
.rs-set-thead { padding: 6px 14px; font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--rs-fg3); border-bottom: 1px solid var(--rs-line); margin-bottom: 2px; }
.rs-set-trow { padding: 3px 14px; min-height: 34px; }
.rs-set-st { display: grid; grid-template-columns: 52px minmax(0, 1fr) 64px 60px; align-items: center; column-gap: 10px; }
.rs-set-tb { display: grid; grid-template-columns: 52px minmax(0, 1fr) minmax(0, 1fr) 112px; align-items: center; column-gap: 10px; }
.rs-set-mid { display: flex; justify-content: center; text-align: center; }
.rs-set-kbd { justify-self: start; font-size: 12px; color: var(--rs-fg2); padding: 2px 6px; min-width: 24px; text-align: center; white-space: nowrap; border: 1px solid var(--rs-edge); border-radius: var(--rs-r); background: var(--rs-field); line-height: 1.4; }
.rs-set-name { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13.5px; color: var(--rs-fg); overflow-wrap: break-word; }
.rs-set-name .ti { font-size: 15px; opacity: .8; flex: none; }
.rs-set-name .rs-set-blank { width: 15px; } /* no glyph: Unused keeps the label column */
.rs-set-trow.is-unused .rs-set-name, .rs-set-trow.is-fixed .rs-set-name { color: var(--rs-fg3); }
.rs-set-tag { font-size: 12.5px; color: var(--rs-fg3); min-width: 0; overflow-wrap: break-word; }
.rs-set-acts { display: flex; justify-content: flex-end; align-items: center; gap: 2px; opacity: .45; transition: opacity .12s; }
.rs-set-trow:hover .rs-set-acts, .rs-set-coll-head:hover .rs-set-acts, .rs-set-acts:focus-within { opacity: 1; }
.rs-set-trow.is-editing { background: color-mix(in srgb, var(--rs-accent) 5%, transparent); box-shadow: inset 2px 0 0 var(--rs-sel); }
.rs-set-trow.is-editing .rs-set-acts { opacity: 1; }
.rs-set-input { width: 100%; min-width: 0; padding: 5px 8px; border: 1px solid var(--rs-edge); border-radius: var(--rs-r); background: var(--rs-field); color: var(--rs-fg); font-family: inherit; font-size: 13px; outline: none; }
.rs-set-input:focus { border-color: color-mix(in srgb, var(--rs-accent) 60%, transparent); }
.rs-set-claim { justify-self: start; grid-column: 2 / -1; display: inline-flex; align-items: center; gap: 6px; padding: 3px 0; border: 0; background: transparent; color: var(--rs-fg3); font: inherit; font-size: 13px; cursor: pointer; }
.rs-settings .rs-set-claim .ti { font-size: 13px; }
.rs-set-claim:hover { color: var(--rs-fg); }
.rs-set-btn { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border: 1px solid var(--rs-edge); border-radius: var(--rs-r); background: transparent; color: var(--rs-fg2); font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap; }
.rs-set-btn:hover { color: var(--rs-fg); filter: brightness(1.15); }
.rs-settings .rs-set-btn .ti { font-size: 14px; }
.rs-set-btn.rs-set-soft { background: color-mix(in srgb, var(--rs-fg) 3%, transparent); color: var(--rs-fg); }
.rs-set-btn.rs-set-primary { background: var(--rs-sel); border-color: var(--rs-sel); color: var(--rs-sel-fg); font-weight: 600; }
.rs-set-link { display: inline-flex; align-items: center; gap: 6px; padding: 3px 0; border: 0; background: transparent; color: var(--rs-accent); font: inherit; font-size: 12.5px; cursor: pointer; }
.rs-settings .rs-set-link .ti { font-size: 13px; }
.rs-set-link:hover { filter: brightness(1.2); }
.rs-set-pick { display: flex; align-items: center; gap: 8px; width: 220px; flex: none; padding: 6px 10px; border: 1px solid var(--rs-edge); border-radius: var(--rs-r); background: var(--rs-field); color: var(--rs-fg); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.rs-settings .rs-set-pick .ti { color: var(--rs-fg2); font-size: 15px; }
.rs-set-pick-label { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.rs-set-pick-label.is-empty { color: var(--rs-fg3); }
.rs-settings .rs-set-chev { color: var(--rs-fg3); font-size: 13px; }
/* Page Checkboxes: one row per mapping, status on the left, values as chips */
.rs-set-maprow { display: grid; grid-template-columns: 190px minmax(0, 1fr); align-items: center; column-gap: 12px; padding: 4px 14px; min-height: 34px; }
.rs-set-thead.rs-set-maprow { min-height: 0; padding: 6px 14px; }
.rs-set-stat { display: flex; align-items: center; gap: 8px; font: inherit; font-size: 13px; color: var(--rs-fg); text-align: left; }
.rs-settings .rs-set-stat .ti { font-size: 15px; opacity: .8; flex: none; }
.rs-set-stat > span:not(.ti) { flex: 1; min-width: 0; white-space: nowrap; }
.rs-set-stat.is-fixed { color: var(--rs-fg2); padding: 5px 0; }
button.rs-set-stat { padding: 5px 8px; margin-left: -8px; border: 1px solid var(--rs-edge); border-radius: var(--rs-r); background: var(--rs-field); cursor: pointer; }
.rs-set-vals { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.rs-set-chip { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; padding: 3px 4px 3px 8px; border: 1px solid var(--rs-edge); border-radius: var(--rs-r); background: var(--rs-field); font-size: 12.5px; color: var(--rs-fg); }
.rs-settings .rs-set-chip .ti { font-size: 13px; color: var(--rs-fg2); }
.rs-set-chip-x { width: 18px; height: 18px; border: 0; padding: 0; border-radius: 2px; background: transparent; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.rs-settings .rs-set-chip-x { font-size: 11px; color: var(--rs-fg3); }
.rs-settings .rs-set-chip-x:hover { color: var(--rs-fg); background: var(--rs-hover); }
.rs-set-chip.is-add { width: 26px; height: 26px; padding: 0; justify-content: center; cursor: pointer; border-style: dashed; background: transparent; }
.rs-settings .rs-set-chip.is-add { font-size: 13px; color: var(--rs-fg2); }
.rs-settings .rs-set-chip.is-add:hover { color: var(--rs-fg); }
.rs-set-addrow { padding: 6px 14px 8px; }
.rs-set-empty { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 22px 14px; border: 1px dashed color-mix(in srgb, var(--rs-fg) 12%, transparent); border-radius: var(--rs-r); font-size: 13px; color: var(--rs-fg2); text-align: center; }
.rs-set-coll-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 14px; min-height: 42px; cursor: pointer; user-select: none; font-size: 13.5px; }
.rs-set-coll-name { flex: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.rs-set-coll.is-open > .rs-set-coll-head { border-bottom: 1px solid var(--rs-line); }
.rs-set-coll > .rs-set-row { border-bottom: 1px solid var(--rs-line); }
.rs-set-foot { display: flex; align-items: center; justify-content: flex-end; gap: 12px; padding: 12px 16px 12px 20px; border-top: 1px solid var(--rs-line); flex: none; }
.rs-set-foot .rs-set-btn { padding: 7px 16px; font-size: 13px; min-width: 76px; justify-content: center; }
@media (hover: none) {
	.rs-set-acts { opacity: .8; }
}
/* phone: a full-screen sheet, the rail turns into short tabs, 16px fields so
   iOS does not zoom on focus */
@media (max-width: 640px) {
	.rs-back { padding: 0; }
	.rs-settings { width: 100%; height: 100%; max-height: none; border: 0; border-radius: 0; box-shadow: none; }
	.rs-set-body { flex-direction: column; }
	.rs-set-nav { width: auto; flex-direction: row; gap: 6px; padding: 10px 16px; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--rs-line); flex: none; }
	.rs-set-nav button .ti, .rs-set-nav-long { display: none; }
	.rs-set-nav-short { display: inline; }
	.rs-set-nav button { width: auto; flex: none; padding: 8px 14px; font-size: 14px; border: 1px solid var(--rs-edge); }
	.rs-set-nav button.is-on { border-color: var(--rs-sel); background: color-mix(in srgb, var(--rs-accent) 12%, transparent); }
	.rs-set-content { padding: 18px 16px 24px; }
	.rs-set-row.has-pick { flex-wrap: wrap; }
	.rs-set-pick { width: 100%; }
	.rs-set-input { font-size: 16px; }
	.rs-set-tb { grid-template-columns: 44px minmax(0, 1fr) minmax(0, 1fr) auto; }
	.rs-set-st { grid-template-columns: 44px minmax(0, 1fr) 64px 60px; }
	/* a Timeblocks row is too narrow for two text columns: the hashtag sits
	   under the name instead of breaking words in half */
	.rs-set-tb { grid-template-columns: 44px minmax(0, 1fr) auto; }
	.rs-set-tb > .rs-set-kbd { grid-row: 1 / span 2; align-self: center; }
	.rs-set-tb > .rs-set-name, .rs-set-tb > .rs-tb-title { grid-column: 2; grid-row: 1; }
	.rs-set-tb > .rs-set-tag, .rs-set-tb > .rs-tb-tag { grid-column: 2; grid-row: 2; }
	.rs-set-tb > .rs-set-acts { grid-column: 3; grid-row: 1 / span 2; }
	.rs-set-tb.is-editing { row-gap: 6px; padding-top: 6px; padding-bottom: 6px; }
	.rs-set-thead.rs-set-tb > span:nth-child(3) { display: none; }
	/* a status and its values do not fit side by side: values go under */
	.rs-set-maprow { grid-template-columns: minmax(0, 1fr); row-gap: 6px; padding-top: 6px; padding-bottom: 6px; }
	.rs-set-thead.rs-set-maprow > span:nth-child(2) { display: none; }
	button.rs-set-stat { justify-self: start; margin-left: 0; }
	.rs-set-foot { padding: 12px 16px 28px; }
}
/* TIME SPENT: the box behind the chip, the clock in the status bar */
/* A light theme's primaries are pale fills, not ink: text and thin bars take the
 * link colour, darkened until it reads on the light surface. */
html { --rs-acc: var(--color-primary-400, var(--color-primary-500, #65c8bb)); }
html.is-light { --rs-acc: color-mix(in srgb, var(--link-color, var(--color-primary-700, #479797)) 78%, #000); }
.rs-tp {
	--tp-fg: var(--color-text-100, #ededed);
	--tp-mut: color-mix(in srgb, var(--color-text-100, #ededed) 62%, var(--cmdpal-bg-color, #212126));
	--tp-line: color-mix(in srgb, var(--color-text-100, #ededed) 8%, transparent);
	--tp-edge: color-mix(in srgb, var(--color-text-100, #ededed) 14%, transparent);
	--tp-acc: var(--rs-acc);
	--tp-r: var(--radius-normal, 3px);
	position: fixed; z-index: 99990; width: 460px; max-width: calc(100vw - 16px); box-sizing: border-box;
	display: flex; flex-direction: column; overflow: hidden; outline: none;
	background: var(--cmdpal-bg-color, #212126); color: color-mix(in srgb, var(--tp-fg) 86%, var(--cmdpal-bg-color, #212126));
	border: 1px solid var(--tp-edge); border-radius: var(--tp-r);
	box-shadow: 0 18px 40px rgba(0,0,0,.45), 0 2px 6px rgba(0,0,0,.25);
	font-size: 13px; line-height: 20px; font-variant-numeric: tabular-nums;
}
.rs-tp * { box-sizing: border-box; }
.rs-tp button { font: inherit; color: inherit; border: 0; background: transparent; padding: 0; margin: 0; cursor: pointer; }
.rs-tp button:focus-visible { outline: 2px solid color-mix(in srgb, var(--tp-acc) 60%, transparent); outline-offset: 1px; }
.rs-tp button:disabled { opacity: .45; pointer-events: none; }
.rs-tp .ti { font-size: 14px; line-height: 1; }
.rs-tp-head, .rs-tp-sec { padding: 12px 16px; border-bottom: 1px solid var(--tp-line); flex: none; }
.rs-tp-list { flex: 0 1 auto; min-height: 60px; max-height: 260px; overflow-y: auto; }
.rs-tp h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 600; line-height: 20px; color: var(--tp-fg); overflow-wrap: anywhere; }
.rs-tp h2 .ti { color: var(--tp-mut); flex: none; }
.rs-tp h2 .rs-tp-link { flex: none; margin-left: auto; font-size: 13px; font-weight: 400; }
.rs-tp-head p { margin: 4px 0 0; color: var(--tp-mut); }
.rs-tp-sum { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-top: 4px; color: var(--tp-mut); }
.rs-tp-tabs + .rs-tp-sum { margin-top: 8px; }
.rs-tp-sum b { font-size: 18px; line-height: 26px; font-weight: 600; color: var(--tp-fg); }
.rs-tp-sum b.is-run { color: var(--tp-acc); }
.rs-tp-bad { margin-top: 12px; color: var(--enum-red-fg, #e5716e); }
.rs-tp-addrow { display: flex; gap: 8px; }
.rs-tp .rs-tp-addrow .rs-tp-in { flex: 1 1 0; }
.rs-tp .rs-tp-addrow .rs-tp-btn { flex: none; height: 32px; }
.rs-tp.is-sheet .rs-tp-addrow .rs-tp-btn { height: 44px; }
.rs-tp-tabs { display: flex; margin-top: 8px; padding: 2px; border-radius: var(--tp-r); background: color-mix(in srgb, #000 22%, transparent); }
.rs-tp .rs-tp-tabs button { flex: 1 1 auto; height: 24px; padding: 0 10px; border-radius: var(--tp-r); color: var(--tp-mut); font-weight: 500; white-space: nowrap; }
.rs-tp .rs-tp-tabs button:hover { color: var(--tp-fg); }
.rs-tp .rs-tp-tabs button.is-on { color: var(--tp-acc); background: color-mix(in srgb, var(--tp-fg) 9%, transparent); }
html.is-light .rs-tp-tabs { background: color-mix(in srgb, #000 7%, transparent); }
html.is-light .rs-tp .rs-tp-tabs button.is-on { background: var(--color-bg-900, #fff); box-shadow: 0 1px 2px rgba(0,0,0,.14); }
html.is-light .rs-tp { box-shadow: 0 12px 32px rgba(0,0,0,.18), 0 2px 6px rgba(0,0,0,.08); }
html.is-light .rs-tp.is-center:not(.is-sheet) { box-shadow: 0 12px 32px rgba(0,0,0,.22), 0 0 0 100vmax rgba(0,0,0,.25); }
.rs-tp-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; }
.rs-tp-mut { color: var(--tp-mut); }
.rs-tp-n { min-width: 0; padding: 4px 0; overflow-wrap: anywhere; }
.rs-tp-list .rs-tp-n, .rs-tp-list .rs-tp-mut { color: var(--tp-mut); }
.rs-tp-hi { color: color-mix(in srgb, var(--tp-fg) 90%, transparent); }
.rs-tp-note { display: block; line-height: 18px; font-size: 12px; white-space: pre-wrap; }
.rs-tp-r { display: flex; align-items: center; gap: 8px; flex: none; }
.rs-tp-t { white-space: nowrap; }
.rs-tp-row.is-run .rs-tp-t { color: var(--tp-acc); }
.rs-tp-acts { display: flex; gap: 4px; opacity: 0; }
.rs-tp-row.is-sess { margin: 0 -16px; padding: 0 16px; }
.rs-tp-row.has-acts:hover { background: color-mix(in srgb, var(--tp-fg) 6%, transparent); }
.rs-tp-row:hover .rs-tp-acts, .rs-tp-acts:focus-within { opacity: 1; }
.rs-tp .rs-tp-acts button { width: 24px; height: 24px; border-radius: var(--tp-r); color: var(--tp-mut); font-family: tabler-icons; font-size: 14px; line-height: 24px; text-align: center; }
.rs-tp .rs-tp-acts button:hover { color: var(--tp-fg); background: color-mix(in srgb, var(--tp-fg) 8%, transparent); }
.rs-tp-proj { min-height: 24px; margin-top: 4px; }
.rs-tp .rs-tp-pick { display: inline-flex; align-items: center; gap: 6px; min-width: 0; text-align: right; overflow-wrap: anywhere; }
.rs-tp .rs-tp-pick:hover, .rs-tp .rs-tp-link:hover { color: var(--tp-fg); }
.rs-tp-cap { margin-bottom: 4px; font-size: 11px; line-height: 16px; letter-spacing: .08em; text-transform: uppercase; color: var(--tp-mut); }
.rs-tp-row .rs-tp-cap { margin: 0; }
.rs-tp .rs-tp-in { display: block; width: 100%; min-width: 0; height: 32px; padding: 0 10px; border: 1px solid var(--tp-edge); border-radius: var(--tp-r); background: var(--input-bg-color, #111113); color: var(--tp-fg); font: inherit; line-height: 20px; text-align: left; outline: none; }
.rs-tp .rs-tp-in:focus { border-color: color-mix(in srgb, var(--tp-acc) 60%, transparent); }
.rs-tp .rs-tp-in::placeholder { color: var(--tp-mut); opacity: .8; }
.rs-tp-read { display: flex; justify-content: space-between; gap: 12px; margin-top: 8px; color: var(--tp-mut); }
.rs-tp-read:empty { display: none; }
.rs-tp kbd { font: inherit; font-size: 12px; opacity: .75; white-space: nowrap; }
.rs-tp-grid { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr); gap: 8px; margin-top: 4px; }
.rs-tp-grid.is-one { grid-template-columns: minmax(0, 1fr); margin-top: 8px; }
.rs-tp textarea.rs-tp-in { height: 96px; padding: 6px 10px; resize: vertical; }
.rs-tp.is-sheet .rs-tp-grid:not(.is-one) { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.rs-tp.is-sheet textarea.rs-tp-in { height: 120px; }
.rs-tp-grid label { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 0; }
.rs-tp-grid label > span { font-size: 12px; line-height: 16px; color: var(--tp-mut); }
.rs-tp-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 16px; flex: none; }
.rs-tp-foot.is-left { justify-content: flex-start; }
.rs-tp .rs-tp-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 28px; padding: 0 10px; border: 1px solid var(--tp-edge); border-radius: var(--tp-r); font-weight: 500; white-space: nowrap; }
.rs-tp .rs-tp-btn:hover { color: var(--tp-fg); filter: brightness(1.12); background: color-mix(in srgb, var(--tp-fg) 6%, transparent); }
.rs-tp .rs-tp-btn.is-main { color: var(--cmdpal-selected-fg-color, #ededed); background: var(--cmdpal-selected-bg-color, #44837b); border-color: transparent; font-weight: 600; }
.rs-tp .rs-tp-link { display: inline-flex; align-items: center; gap: 6px; color: var(--tp-mut); white-space: nowrap; }
/* the report, and the session form opened from it: in the middle of the window */
.rs-tp.is-center:not(.is-sheet) { left: 50%; top: max(32px, 10vh); transform: translateX(-50%); max-height: calc(100vh - max(32px, 10vh) - 48px); box-shadow: 0 18px 40px rgba(0,0,0,.45), 0 0 0 100vmax rgba(0,0,0,.35); }
.rs-tp.is-report:not(.is-sheet) { width: min(1120px, calc(100vw - 48px)); }
.rs-rp-h { display: flex; align-items: center; gap: 8px; padding: 16px 24px; border-bottom: 1px solid var(--tp-line); flex: none; }
.rs-tp .rs-rp-pick { display: inline-flex; align-items: center; gap: 8px; min-width: 0; margin-right: auto; text-align: left; font-size: 18px; font-weight: 600; line-height: 28px; color: var(--tp-fg); }
.rs-rp-pick .ti { flex: none; color: var(--tp-mut); font-size: 18px; }
.rs-rp-pick .ti-chevron-down { font-size: 16px; }
.rs-tp .rs-rp-ib { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: none; border-radius: var(--tp-r); color: var(--tp-mut); }
.rs-tp .rs-rp-ib:hover { color: var(--tp-fg); background: color-mix(in srgb, var(--tp-fg) 8%, transparent); }
.rs-tp .rs-rp-h .rs-tp-btn { min-width: 148px; }
.rs-rp-s { display: flex; align-items: flex-end; justify-content: space-between; gap: 48px; padding: 20px 24px; border-bottom: 1px solid var(--tp-line); flex: none; }
.rs-rp-f { display: grid; grid-template-columns: auto auto; gap: 12px 32px; flex: none; }
.rs-rp-f span { display: block; font-size: 12px; line-height: 16px; color: var(--tp-mut); white-space: nowrap; }
.rs-rp-f b { display: block; font-size: 16px; line-height: 24px; font-weight: 600; color: var(--tp-fg); white-space: nowrap; }
.rs-rp-f .is-big b { font-size: 28px; line-height: 36px; }
.rs-rp-c { position: relative; flex: 0 1 560px; min-width: 0; height: 96px; }
.rs-rp-p { position: absolute; left: 40px; right: 0; top: 6px; bottom: 20px; display: flex; }
.rs-rp-l { position: absolute; left: 0; right: 0; height: 1px; background: var(--tp-line); }
.rs-rp-l b { position: absolute; right: 100%; margin-right: 8px; top: -8px; font-size: 11px; line-height: 16px; font-weight: inherit; color: var(--tp-mut); white-space: nowrap; }
.rs-rp-b { position: relative; flex: 1 1 0; }
.rs-rp-b i { position: absolute; bottom: 0; left: 50%; transform: translateX(-50%); width: 60%; min-width: 3px; max-width: 24px; border-radius: 3px 3px 0 0; background: var(--tp-acc); }
.rs-rp-b em { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); margin-top: 4px; font-size: 11px; line-height: 16px; font-style: normal; color: var(--tp-mut); white-space: nowrap; }
.rs-rp-b[data-tip]:hover i { filter: brightness(1.2); }
.rs-rp-b[data-tip]:hover::after { content: attr(data-tip); position: absolute; z-index: 1; bottom: calc(100% - 20px); left: 50%; transform: translateX(-50%); padding: 4px 8px; border: 1px solid var(--tp-edge); border-radius: var(--tp-r); background: var(--cmdpal-bg-color, #212126); color: var(--tp-fg); font-size: 12px; line-height: 16px; white-space: nowrap; pointer-events: none; }
.rs-rp-b.is-end[data-tip]:hover::after { left: auto; right: 0; transform: none; }
.rs-rp-t { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 24px; border-bottom: 1px solid var(--tp-line); flex: none; }
.rs-rp-t .rs-tp-tabs { margin: 0; }
.rs-tp .rs-rp-t .rs-tp-tabs button { padding: 0 16px; }
.is-report .rs-tp-list { flex: 1 1 auto; max-height: none; min-height: 120px; }
.rs-rp-g { display: grid; column-gap: 20px; padding: 10px 24px; align-items: start; border-top: 1px solid var(--tp-line); }
.is-days .rs-rp-g { grid-template-columns: 128px minmax(0, 3fr) minmax(0, 4fr) 132px; }
.is-tasks .rs-rp-g { grid-template-columns: minmax(0, 3fr) minmax(0, 4fr) 72px 140px 80px; }
.is-projects .rs-rp-g { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) 100px 240px 80px; }
.rs-rp-g.is-hd { position: sticky; top: 0; z-index: 1; padding: 8px 24px; border-top: 0; font-size: 12px; line-height: 16px; color: var(--tp-mut); background: var(--cmdpal-bg-color, #212126); box-shadow: 0 1px 0 var(--tp-line); }
.rs-rp-g.is-hd + .rs-rp-g { border-top: 0; }
.rs-rp-g:not(.is-hd):hover { background: color-mix(in srgb, var(--tp-fg) 4%, transparent); }
.rs-rp-g[data-t] { cursor: pointer; }
.rs-rp-g > * { min-width: 0; overflow-wrap: anywhere; }
.rs-rp-g small { display: block; font-size: 12px; line-height: 18px; color: var(--tp-mut); }
.rs-rp-g .is-r { display: flex; justify-content: flex-end; align-items: flex-start; gap: 8px; text-align: right; white-space: nowrap; color: var(--tp-fg); }
.rs-rp-g .is-r.is-mut, .rs-rp-g .is-mut { color: var(--tp-mut); }
.rs-rp-g .is-r.is-run { color: var(--tp-acc); }
.rs-rp-g .rs-tp-acts { margin-top: -2px; }
.rs-rp-g:hover .rs-tp-acts { opacity: 1; }
.rs-rp-n { display: flex; gap: 8px; align-items: flex-start; color: var(--tp-fg); }
.rs-rp-n .ti { flex: none; margin-top: 3px; color: var(--tp-mut); }
.rs-rp-cb { flex: none; width: 14px; height: 14px; margin-top: 3px; border: 1.5px solid var(--tp-acc); border-radius: 2px; font-family: tabler-icons; font-size: 10px; line-height: 11px; text-align: center; color: var(--cmdpal-bg-color, #212126); }
.rs-rp-cb.is-on { background: var(--tp-acc); }
.rs-rp-n + small { padding-left: 22px; }
.rs-tp .rs-rp-note { display: block; width: 100%; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; }
.rs-tp .rs-rp-note:hover { color: var(--tp-fg); }
.rs-tp .rs-rp-note.is-day { display: grid; grid-template-columns: 56px minmax(0, 1fr); gap: 12px; }
.rs-tp .rs-rp-note.is-day + .rs-rp-note { margin-top: 4px; }
.rs-rp-bar { height: 6px; margin-top: 7px; border-radius: 3px; background: color-mix(in srgb, var(--tp-acc) 14%, transparent); }
.rs-rp-bar i { display: block; height: 6px; min-width: 2px; border-radius: 3px; background: var(--tp-acc); }
.rs-rp-none { padding: 24px; color: var(--tp-mut); }
.rs-tp .rs-rp-none .rs-tp-link { margin-left: 8px; color: var(--tp-fg); }
.is-report .rs-tp-foot { padding: 12px 24px; border-top: 1px solid var(--tp-line); }
.is-report .rs-tp-foot .rs-tp-r:last-child { gap: 20px; }
@media (max-width: 860px) { .rs-rp-s { flex-direction: column; align-items: stretch; gap: 20px; } .rs-rp-c { flex: none; } }
.rs-tp.is-sheet.is-report { max-height: 92dvh; }
.is-sheet .rs-rp-h { flex-wrap: wrap; padding: 12px 16px; }
.is-sheet .rs-rp-pick { flex: 1 1 calc(100% - 60px); }
.is-sheet .rs-rp-h .rs-rp-x { order: 1; }
.is-sheet .rs-rp-h .rs-rp-ib:not(.rs-rp-x), .is-sheet .rs-rp-h .rs-tp-btn { order: 2; }
.rs-tp.is-sheet .rs-rp-ib { width: 44px; height: 44px; }
.is-sheet .rs-rp-s, .is-sheet .rs-rp-t { padding: 12px 16px; }
.is-sheet .rs-rp-t, .is-sheet.is-report .rs-tp-foot, .is-sheet.is-report .rs-tp-foot .rs-tp-r { flex-wrap: wrap; }
.is-sheet.is-report .rs-tp-foot .rs-tp-r { flex: 0 1 auto; }
.is-sheet.is-report .rs-tp-foot { padding: 12px 16px; }
.is-sheet .rs-rp-g { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; padding: 12px 16px; }
.is-sheet .rs-rp-g.is-hd, .is-sheet .rs-rp-share, .is-sheet .is-tasks .rs-rp-cnt { display: none; }
.is-sheet .is-days .rs-rp-task, .is-sheet .rs-rp-what { grid-column: 1 / -1; }
.is-sheet .rs-rp-g .is-r { grid-row: 1; grid-column: 2; }
/* "What did you do?" when the clock stops */
.rs-tp.rs-tp-did { left: auto; right: 16px; width: 460px; padding: 16px; }
.rs-tp-did .rs-tp-sum { margin: 0 0 12px; }
.rs-tp-did .rs-tp-sum b { font-size: 13px; line-height: 20px; overflow-wrap: anywhere; }
.rs-tp-did .rs-tp-read { align-items: center; }
.rs-tp-did .rs-tp-read .rs-tp-link { margin-left: 12px; color: var(--tp-fg); }
@media (max-width: 520px) { .rs-tp.rs-tp-did { left: 12px; right: 12px; width: auto; } }
.rs-tp-ask { left: 50%; top: 96px; transform: translateX(-50%); width: 480px; }
.rs-tp.is-sheet { left: 0; right: 0; top: auto; bottom: 0; transform: none; width: 100%; max-width: none; max-height: 82dvh; border-width: 1px 0 0; padding-bottom: env(safe-area-inset-bottom, 0); font-size: 15px; }
.is-sheet .rs-tp-row { min-height: 44px; }
.is-sheet .rs-tp-acts { opacity: 1; }
.rs-tp.is-sheet .rs-tp-acts button { width: 40px; height: 40px; line-height: 40px; font-size: 18px; }
.rs-tp.is-sheet .rs-tp-in { height: 44px; font-size: 16px; }
.rs-tp.is-sheet .rs-tp-tabs button { height: 36px; }
.is-sheet .rs-tp-foot { flex-wrap: wrap; }
.rs-tp.is-sheet .rs-tp-btn { height: 48px; flex: 1 1 auto; }
.rs-tp.is-sheet .rs-tp-link { min-height: 44px; }
.rs-tchip { display: inline-flex; align-items: center; height: 20px; margin-right: 8px; border-radius: var(--radius-normal, 3px); vertical-align: top; position: relative; top: 1px; font-size: 12px; line-height: 20px; white-space: nowrap; font-variant-numeric: tabular-nums; cursor: pointer; color: color-mix(in srgb, var(--text-color) 66%, transparent); background: color-mix(in srgb, var(--text-color) 8%, transparent); }
.rs-tchip-go { width: 20px; height: 20px; border-radius: inherit; font-size: 13px; line-height: 20px; text-align: center; }
.rs-tchip-go.is-play { display: none; }
.rs-tchip-tm { padding: 0 6px 0 1px; }
.rs-tchip.is-run { color: var(--rs-acc); background: color-mix(in srgb, var(--rs-acc) 15%, transparent); }
@media (hover: hover) {
	.rs-tchip:not(.is-run):hover .rs-tchip-go { display: none; }
	.rs-tchip:not(.is-run):hover .rs-tchip-go.is-play { display: block; }
	.rs-tchip-go:hover { background: color-mix(in srgb, currentColor 16%, transparent); }
	.rs-tchip:not(.is-run) .rs-tchip-go:hover, .rs-tchip:not(.is-run) .rs-tchip-tm:hover { color: var(--text-color); }
	.rs-tchip.is-run .rs-tchip-tm:hover { filter: brightness(1.2); }
}
/* on the phone a title that does not fit beside the chip keeps its width, and the chip goes under it with the date */
.cal-root.cal-mobile.cal-day .cal-list .cal-lrow:has(>.cal-lm .rs-tchip)>.cal-ln { flex: 1 0 auto; max-width: calc(100% - 16px - var(--cal-gap, 12px)); }
.statusbar-item.rs-tbar { display: inline-flex; align-items: center; gap: 0; padding: 0; color: var(--rs-acc); background: color-mix(in srgb, var(--rs-acc) 10%, transparent); }
.rs-tbar button { height: 100%; border: 0; margin: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.rs-tbar .rs-tbar-go { padding: 0 6px 0 8px; font-family: tabler-icons; font-size: 13px; }
.rs-tbar .rs-tbar-nm { display: inline-flex; align-items: center; gap: 6px; padding: 0 8px 0 0; font-variant-numeric: tabular-nums; }
.rs-tbar b { font-weight: inherit; }
.rs-tbar-nm span { color: var(--text-color); max-width: 26ch; overflow: hidden; white-space: nowrap; }
.rs-tbar button:hover { filter: brightness(1.25); }
/* The section menu and its dots chip MOVED to the View Options plugin
 * (2026-08-13 to the shared module, 2026-09-19 to a plugin of its own): the
 * chip, the menu surface and the row treatment his 2026-08-08 mock settled are
 * the tvo- classes and live over there, so every plugin contributing to the
 * menu gets the same look. Supertask contributes its rows as DATA (voProvider)
 * and View Options renders them. Do not re-add the ordmenu or chip rules here.
 * NOTE this block is a TEMPLATE LITERAL: no backticks anywhere, comments
 * included, or the string terminates and the plugin will not parse. */
`;

const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/* THE TOUCH GATE (2026-08-28). Neither plugin had any touch detection: the
 * long-press model existed, but nothing told the UI to change SHAPE. A coarse
 * pointer is the honest test; the width fallback catches a phone whose
 * pointer media query lies. A narrow side panel on a laptop is still a mouse,
 * so width alone is never enough on its own. */
/* UNDO SCOPE (2026-08-28). The old gate refused undo whenever a repeat rule was
 * involved at all, because "rules fan out into series copies". That is true of
 * exactly ONE kind of rule: a FORWARD TRAIL. Both reconcilers compute
 *     wanted = rule.tr === 'f' ? recurOccurrences(...) : []
 * so without a trail nothing is created and nothing is trashed, and the commit
 * writes exactly two reversible things — the rule and the date. The boundary
 * belongs there, not around every rule. */
/* WHAT THE REPEAT CONTROLS DECIDE, as one comparable string (his 2026-10-28 ask:
 * moving a date moves THAT occurrence, the series stays). The anchor a, the page
 * wiring, the copies map and a computed until (u from aftN) are left out: they are
 * not choices in the Repeat part of the box. Keys sorted, defaults folded, so a
 * rule rebuilt from the controls equals the stored one when nothing changed. */
function rsRuleKey(r) {
	if (!r || !r.f) return '';
	const k = { f: r.f, n: r.n || 1 };
	if (r.from === 'c') k.from = 'c';
	for (const x of ['wd', 'md', 'mo']) if (Array.isArray(r[x]) && r[x].length) k[x] = r[x].slice().sort((a, b) => a - b);
	if (r.ord) { k.ord = r.ord; k.od = r.od; }
	if (r.aftN) k.aftN = r.aftN; else if (r.u) k.u = r.u;
	if (r.tr) k.tr = r.tr;
	if (r.nt) k.nt = r.nt;
	return JSON.stringify(k, Object.keys(k).sort());
}
function rsParseRule(j) { try { return j ? JSON.parse(j) : null; } catch (e) { return null; } }
function rsIsTrail(r) { return !!(r && r.tr === 'f'); }
/* A RAW LINE ROW'S `dlt` IS A BIT FIELD (Thymer's bundle 2026-11-03: 2|4 deleted,
 * 8 trashed, 1 RESURRECTED). Reading any non-zero as deleted made a resurrected
 * Done group invisible to the sweep, which then made a second one (his report). */
/* A line state's PAGE guid. Thymer stopped putting `rguid` on line state
 * (seen 2026-11-14, every line in itemsByGuid): the page is now the root
 * `document` of the parent chain, whose guid IS the record guid, journal pages
 * included. An older build still carries rguid. Null when the chain is not
 * loaded up to its document, which callers already treat as "not a page line". */
function rsRguid(st) {
	if (!st) return null;
	if (st.rguid) return st.rguid;
	let n = st;
	for (let i = 0; n.parent && i < 500; i++) n = n.parent;
	return n !== st && n.type === 'document' ? n.guid : null;
}
/* A Tabler icon as a CSS `content` value, looked up BY NAME in the running app.
 * Thymer ships a subset of the font and renumbers it when icons are added: in
 * Dec 2026 \f16d went from ti-repeat to ti-resize, and every repeat glyph drew
 * a dashed square. Null until the icon CSS is in (not cached, asked again). */
const RS_ICONS = {};
function rsIconContent(name) {
	if (RS_ICONS[name]) return RS_ICONS[name];
	try {
		const el = document.createElement('span');
		el.className = 'ti ' + name;
		el.style.cssText = 'position:absolute;visibility:hidden';
		document.body.appendChild(el);
		const c = getComputedStyle(el, '::before').content;
		el.remove();
		if (c && c !== 'none' && c !== 'normal') return (RS_ICONS[name] = c);
	} catch (e) {}
	return null;
}
/* What he types in the date box. Thymer's parser goes first; it knows "today
 * to 10 January" but answers null for "between today until 10 January" (his
 * 2026-12-27 report), "from ... to", a long dash and "10-14 January". Then the
 * text is split at each word or dash that can join two dates, and the first
 * split where Thymer reads BOTH sides is the range. A side that is only a day
 * number borrows the month of the other. A word Thymer does not know is split
 * on FIRST: it reads "week 2 until week 4" as week 2 and drops the rest. */
function rsParseDate(raw) {
	const parse = (x) => { try { return DateTime.parseDateTimeString(x); } catch (e) { return null; } };
	const whole = parse(raw);
	if (whole && !/^(?:between|from)\s|\s(?:until|till?|through|thru)\s/i.test(raw)) return whole;
	const text = raw.replace(/^(?:between|from)\s+/i, '');
	const joins = [/\s+(?:until|till?|to|through|thru)\s+/gi, /\s+[-\u2013\u2014]\s+/g, /[-\u2013\u2014]/g];
	if (/^between\s/i.test(raw)) joins.unshift(/\s+and\s+/gi);
	const day = /^\d{1,2}(?:st|nd|rd|th)?$/i;
	for (const re of joins) for (const m of text.matchAll(re)) {
		let a = text.slice(0, m.index).trim(), b = text.slice(m.index + m[0].length).trim();
		if (!a || !b) continue;
		const mb = b.match(/^\d{1,2}(?:st|nd|rd|th)?(\s+[a-z]{3,}.*)$/i), ma = a.match(/^([a-z]{3,}\.?\s+)\d{1,2}(?:st|nd|rd|th)?$/i);
		if (day.test(a)) { if (!mb) continue; a += mb[1]; }
		else if (day.test(b) && ma) b = ma[1] + b;
		const start = parse(a), end = parse(b);
		if (!start || !end) continue;
		const p = start.getParts();
		let e = end.getRangeEnd() || end;
		const q = e.getParts();
		if (q.year === undefined && p.year !== undefined && q.hours !== undefined) e = DateTime.dateAndTime(p.year, p.month, p.day, q.hours, q.minutes || 0, 0);
		else if (q.year !== undefined && p.year !== undefined && e.toDate() < start.toDate()) {
			/* "20 December until 10 January": the end is in the year after */
			e = q.hours !== undefined ? DateTime.dateAndTime(q.year + 1, q.month, q.day, q.hours, q.minutes || 0, 0) : DateTime.dateOnly(q.year + 1, q.month, q.day);
		}
		start.setRangeEnd(e);
		return start;
	}
	return whole;
}
// <<<TIME (pure) — test-time.mjs reads this block
/* ── TIME SPENT (2026-12-28, a user's request; design in design/mk.py) ──────
 * One row per SESSION in an ordinary collection, Time Log; every total is
 * added up from the rows. These functions touch neither Thymer nor the DOM. */
const RS_MIN = 60000;
/* 65 -> "1h 05m", 300 -> "5h", 20 -> "20m" */
function rsDur(ms) {
	const m = Math.max(0, Math.floor(ms / RS_MIN + 1e-6));
	const h = Math.floor(m / 60), r = m % 60;
	return !h ? r + 'm' : r ? h + 'h ' + String(r).padStart(2, '0') + 'm' : h + 'h';
}
/* the status bar's clock: 24:10, 1:24:10 */
function rsDurClock(ms) {
	const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600);
	const mm = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
	return h ? h + ':' + String(mm).padStart(2, '0') + ':' + ss : mm + ':' + ss;
}
/* whole minutes, so the decimals agree with the "6h 05m" beside them */
function rsDurHours(ms) { return (Math.floor(ms / RS_MIN + 1e-6) / 60).toFixed(2); }
/* "1h 30m", "1h30", "1,5 h", "90 min", "1:30", "45" (minutes); null when it is none of them */
function rsDurParse(raw) {
	const t = String(raw || '').trim().toLowerCase().replace(',', '.');
	let m;
	if ((m = /^(\d+(?:\.\d+)?)\s*(?:h|hours?|hrs?)\s*(?:(\d{1,2})\s*(?:m|mins?|minutes?)?)?$/.exec(t))) return Math.round(+m[1] * 60 + (+m[2] || 0)) * RS_MIN;
	if ((m = /^(\d+)\s*(?:m|mins?|minutes?)?$/.exec(t))) return +m[1] * RS_MIN;
	if ((m = /^(\d{1,2}):(\d{2})$/.exec(t)) && +m[2] < 60) return (+m[1] * 60 + +m[2]) * RS_MIN;
	return null;
}
function rsClockParse(h, m, ap) {
	let H = +h; const M = m ? +m : 0;
	if (ap) { if (H < 1 || H > 12) return null; H = H % 12 + (/p/i.test(ap) ? 12 : 0); }
	return H < 24 && M < 60 ? H * 60 + M : null;
}
/* What he types under the sessions: a length or a from-to, with a day before or
 * after it. dayOf(text) reads the day ({y, m, d}, m from 0) or gives null; no
 * day means today. Returns {s, e} (two clock times), {day, ms} (a length), or
 * null when it cannot be read. */
function rsTimeParse(raw, now, dayOf) {
	const text = String(raw || '').trim().replace(/\s+/g, ' ');
	if (!text) return null;
	const today = { y: now.getFullYear(), m: now.getMonth(), d: now.getDate() };
	const dayFrom = (rest) => {
		const r = rest.replace(/^(?:on|at|from)\b|\b(?:on|from)$/gi, '').replace(/^[\s,]+|[\s,]+$/g, '');
		return r ? dayOf(r) : today;
	};
	const range = /(?:from\s+|between\s+)?\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:to|until|till?|and|-|\u2013|\u2014)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?(?![\d:.]|\s*[a-z]*(?:h|m|min)\b)/i.exec(text);
	if (range && (range[2] || range[3] || range[5] || range[6])) {
		const a = rsClockParse(range[1], range[2], range[3] || (range[6] && +range[1] <= +range[4] && +range[1] !== 12 ? range[6] : null));
		const b = rsClockParse(range[4], range[5], range[6]);
		const day = dayFrom((text.slice(0, range.index) + ' ' + text.slice(range.index + range[0].length)).trim());
		if (a == null || b == null || !day || a === b) return null;
		const s = new Date(day.y, day.m, day.d, 0, a).getTime();
		return { s, e: new Date(day.y, day.m, day.d + (b < a ? 1 : 0), 0, b).getTime() };
	}
	const dur = /(?:^|\s)(\d+(?:[.,]\d+)?\s*(?:h|hours?|hrs?)(?:\s*\d{1,2}\s*(?:m|mins?|minutes?)?(?![\d\w]))?|\d+\s*(?:m|mins?|minutes?)|\d{1,2}:\d{2})(?=\s|,|$)/i.exec(text);
	const bare = !dur && /^\d+$/.test(text) ? text : null;
	if (!dur && !bare) return null;
	const ms = rsDurParse(bare || dur[1]);
	const day = bare ? today : dayFrom((text.slice(0, dur.index) + ' ' + text.slice(dur.index + dur[0].length)).trim());
	if (!ms || ms > 24 * 60 * RS_MIN || !day) return null;
	return { day, ms };
}
/* The session form: Day, From, To, Length. Whichever of To and Length he did
 * not type follows from the rest (`auto`); `f` is the field he typed in. */
function rsFormClock(t) { const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i.exec(String(t || '').trim()); return m ? rsClockParse(m[1], m[2], m[3]) : null; }
function rsFormFill(ed, f) {
	if (f === 'len') ed.auto = 'to'; else if (f === 'to' || !ed.auto) ed.auto = 'len';
	const a = rsFormClock(ed.from), b = rsFormClock(ed.to), day = 24 * 60;
	if (ed.auto === 'to') {
		const n = Math.floor((rsDurParse(ed.len) || 0) / RS_MIN), t = a != null && n && n < day ? (a + n) % day : null;
		ed.to = t == null ? '' : String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
	} else if (ed.from.trim() || ed.to.trim()) ed.len = a != null && b != null && a !== b ? rsDur(((b - a + day) % day) * RS_MIN) : '';
	return ed;
}
/* the form as a session: two clock times, or only a length; null when neither */
function rsFormTimes(ed) {
	if (!ed.from.trim() && !ed.to.trim()) { const ms = rsDurParse(ed.len); return ms ? { s: 0, e: 0, ms, day: ed.day } : null; }
	const a = rsFormClock(ed.from), b = rsFormClock(ed.to), d = new Date(ed.day);
	if (a == null || b == null || a === b) return null;
	let s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, a).getTime(), e = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (b < a ? 1 : 0), 0, b).getTime();
	/* untouched times keep their seconds */
	if (ed.s && ed.s >= s && ed.s - s < RS_MIN) s = ed.s;
	if (ed.e && ed.e >= e && ed.e - e < RS_MIN) e = ed.e;
	return { s, e, ms: e - s, day: ed.day };
}
/* Rows of text as a table on Thymer's own clipboard, under a title line. Its
 * default paste reads only this or plain text (never HTML), checked 2026-12-28.
 * id() makes a fresh guid. The first and the last row are bold. */
function rsTableClip(title, rows, id) {
	const line = (t, bold) => ({ guid: id(), type: 'text', render_indent: 0, text_segments: [bold ? 'bold' : 'text', t] });
	const table = { guid: id(), type: 'table', render_indent: 0, columns: rows[0].map(() => ({ guid: id() })),
		rows: rows.map((r, i) => ({ guid: id(), cells: r.map((t) => ({ items: t ? [line(t, !i || i === rows.length - 1)] : [] })) })) };
	return { items: [line(title, true), table], type: 'thymer', version: '0.8', cut_id: '' };
}
/* Totals per key. A session counts for its own key and for each key in `up`
 * (its parents), once each. */
function rsTimeTotals(list) {
	const own = new Map(), all = new Map();
	const add = (m, k, ms) => m.set(k, (m.get(k) || 0) + ms);
	for (const x of list) {
		add(own, x.k, x.ms);
		for (const k of new Set([x.k].concat(x.up || []))) add(all, k, x.ms);
	}
	return { own, all };
}
/* Sessions as an outline: a task under its nearest parent that is in the list
 * too, totals including what is under it, biggest first. `up` runs nearest
 * parent first; names come along so a parent without its own time has one. */
function rsTimeTree(list) {
	const node = new Map();
	const at = (k, name) => { let n = node.get(k); if (!n) node.set(k, n = { k, name: name || '', ms: 0, own: 0, up: null, kids: [] }); else if (name) n.name = name; return n; };
	for (const x of list) {
		const chain = [at(x.k, x.name)];
		(x.up || []).forEach((k, i) => chain.push(at(k, (x.upNames || [])[i])));
		chain[0].own += x.ms;
		for (const n of new Set(chain)) n.ms += x.ms;
		chain.forEach((n, i) => { if (!n.up && chain[i + 1] && chain[i + 1] !== n) n.up = chain[i + 1].k; });
	}
	const roots = [];
	for (const n of node.values()) (n.up && node.get(n.up) ? node.get(n.up).kids : roots).push(n);
	const sort = (l) => { l.sort((a, b) => b.ms - a.ms); l.forEach((n) => sort(n.kids)); return l; };
	return sort(roots);
}
const RS_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RS_WDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RS_MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/* The report's period: a week (from Monday), a month, a year or everything.
 * rsSpan gives [from, to) for the one `at` is in, rsSpanStep a day in the next. */
function rsSpan(unit, at) {
	const d = new Date(at), y = d.getFullYear(), m = d.getMonth(), x = d.getDate() - (d.getDay() + 6) % 7;
	if (unit === 'week') return [new Date(y, m, x).getTime(), new Date(y, m, x + 7).getTime()];
	if (unit === 'month') return [new Date(y, m, 1).getTime(), new Date(y, m + 1, 1).getTime()];
	if (unit === 'year') return [new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime()];
	return [0, Infinity];
}
function rsSpanStep(unit, at, n) {
	const d = new Date(at), y = d.getFullYear(), m = d.getMonth();
	return (unit === 'week' ? new Date(y, m, d.getDate() + 7 * n) : unit === 'month' ? new Date(y, m + n, 1) : unit === 'year' ? new Date(y + n, 0, 1) : d).getTime();
}
function rsSpanLabel(unit, at) {
	const [a, b] = rsSpan(unit, at), d = new Date(a);
	if (unit === 'month') return RS_MONTH[d.getMonth()] + ' ' + d.getFullYear();
	if (unit === 'year') return String(d.getFullYear());
	if (unit !== 'week') return 'All Time';
	const e = new Date(b); e.setDate(e.getDate() - 1);
	return d.getDate() + (d.getMonth() !== e.getMonth() ? ' ' + RS_MON[d.getMonth()] : '') + ' to ' + e.getDate() + ' ' + RS_MON[e.getMonth()] + ' ' + e.getFullYear();
}
/* the time in a period as columns: days in a week or month, months in a year;
 * everything goes by month, or by year when it is longer than two */
function rsSpanBars(list, unit, at) {
	let [a, b] = rsSpan(unit, at);
	const out = [], ym = (ms) => { const d = new Date(ms); return d.getFullYear() * 12 + d.getMonth(); };
	if (unit === 'week' || unit === 'month') {
		for (const d = new Date(a); d.getTime() < b; d.setDate(d.getDate() + 1)) out.push({ at: d.getTime(), label: unit === 'week' ? RS_WDAY[d.getDay()] : [1, 7, 14, 21, 28].indexOf(d.getDate()) >= 0 ? String(d.getDate()) : '', tip: RS_WDAY[d.getDay()] + ' ' + d.getDate() + ' ' + RS_MON[d.getMonth()], ms: 0 });
		for (const x of list) { const c = out.find((y) => y.at === x.day); if (c) c.ms += x.ms; }
		return out;
	}
	if (!list.length) return out;
	const days = list.map((x) => x.day);
	const from = unit === 'year' ? ym(a) : ym(Math.min(...days)), to = unit === 'year' ? from + 11 : ym(Math.max(...days));
	if (to - from >= 24) {
		for (let y = Math.floor(from / 12); y <= Math.floor(to / 12); y++) out.push({ at: y, label: String(y), tip: String(y), ms: 0 });
		for (const x of list) out[new Date(x.day).getFullYear() - out[0].at].ms += x.ms;
		return out;
	}
	for (let i = from; i <= to; i++) out.push({ at: i, label: to - from > 11 && (i - from) % 3 ? '' : RS_MON[i % 12], tip: RS_MONTH[i % 12] + ' ' + Math.floor(i / 12), ms: 0 });
	for (const x of list) out[ym(x.day) - from].ms += x.ms;
	return out;
}
/* at most four even steps above the tallest column: {step, top} in ms */
function rsAxis(max) {
	const m = max / RS_MIN, step = [5, 15, 30, 60, 120, 240, 300, 600, 1200, 3000, 6000, 12000, 30000].find((x) => m <= x * 4) || 60000;
	return { step: step * RS_MIN, top: Math.max(1, Math.ceil(m / step)) * step * RS_MIN };
}
// >>>TIME (pure)
function rsGone(raw) { return !!(raw && (raw.dlt & 14)); }
/* a property value as an event carries it, emptied: nothing, [], or a typed
 * array with no value after its type (["datetime"]) */
function rsEmptyValue(v) {
	if (v == null || v === '') return true;
	if (Array.isArray(v)) return v.length === 0 || (v.length === 1 && typeof v[0] === 'string') || v.slice(1).every((x) => x == null || x === '');
	return false;
}
/* the raw rs_recur string on a line handle, the same read reconcile does */
function rsRawRule(x) { try { const r = x && x._getItem ? x._getItem() : null; return (r && r.mp && r.mp.rs_recur) || null; } catch (e) { return null; } }
/* A page-rule undo has to survive savePrefs(): saveConfiguration RELOADS the
 * plugin and takes the toast and its closure with it. Park the facts, re-offer
 * on the next load. Short TTL — an undo offered minutes later is a trap. */
const RS_UNDO_KEY = 'rs_undo_v1';
/* the settings mirror's key, one per workspace (see onLoad) */
const rsPrefsKey = (ws) => (ws ? 'rs_prefs:' + ws : null);
/* a mirror stamped with another workspace is never applied; an unstamped one
 * predates the stamp (2026-11-04) */
const rsPrefsMine = (p, ws) => !p.ws || !ws || p.ws === ws;
const RS_UNDO_TTL = 25000;

/* PAGE RULES LIVE IN A HIDDEN STORE (his ask 2026-10-28: every repeat change
 * blinked the titles in every panel). savePrefs reloads the plugin on every
 * device, so the page rules and the per-collection defaults moved out of
 * rs_prefs into a data collection of our own: one page per rule, named
 * 'rule:<record guid>', one 'defaults' page and a 'meta' page written last by
 * the move. Writing a page reloads nothing. The functions below are copied
 * VERBATIM from shared/sidebar.js (TSB 9, 14, 16, 22), the store rules every
 * plugin's data follows: hidden everywhere, text and names packed, created
 * only on a user's action. */
const RS_STORE = { name: 'Supertask Data', icon: 'ti-skull', field: 'Data', fieldId: 'fRSSTOREDATA01', memKey: 'rs:store' };
const RS_STORE_META = 'meta';
const RS_STORE_DEFAULTS = 'defaults';
function rsStoreKey(guid) { return 'rule:' + guid; }
// <<<COPY shared/sidebar.js (store)
/* ── a plugin-owned hidden collection, found or (on a write only) made ────
 * The Annotations store and Storyroom's own store both go through here. The rules (2026-10-01,
 * after four empty "Untitled Collection"s, the hole Whiteboard 1.0.3 closed): a client lists its
 * collections over its first seconds, so a miss at load is not absence. The guid this device
 * remembers is tried first, then the name; a READ never creates; a WRITE that finds nothing waits
 * the list out (5 x 1 s) before it creates, remembers the new guid at once, and saves the config
 * on a fresh handle until the name reads back: createCollection() hands back a handle whose first
 * save the default config lands over (Reshape's lesson). A write also gives it TSB_DATA_CODE (14). Null = not found (yet). */
function tsbSleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
/* (16) DATA NO SEARCH CAN FIND (his rule 2026-10-14: "Allt som är data ska vara gömt"). Thymer's full-text search reads the
 * text of every property, hidden collections included, and matches parts of words; no collection setting keeps it out.
 * So a store's text is written as one Braille character per UTF-8 byte (U+2800 + byte: no letter or digit any query can
 * match) behind a mark. Synchronous, because stores are read while drawing. Plain JSON still reads. The format is
 * Recast's rcPack raw form (`\u28FF\u28FD`); Recast's own stores add deflate (`\u28FF\u28FE`), which only Recast reads. */
const TSB_PACK = '\u28FF\u28FD';
function tsbPacked(s) { return typeof s === 'string' && s.charCodeAt(0) === 0x28FF; }
function tsbPack(str) {
	const b = new TextEncoder().encode(String(str == null ? '' : str));
	const parts = [TSB_PACK];
	for (let i = 0; i < b.length; i += 8192) parts.push(String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 8192), (x) => 0x2800 + x)));
	return parts.join('');
}
/* A store page's NAME is searched too ("113JF...:plan" came up for "plan"), so it is packed the same way. tsbKeyOf reads a
 * name either way: a page named before packing is still found, and renamed packed when it is. */
function tsbKeyOf(name) { return tsbPacked(name) ? tsbUnpack(name) : name; }
function tsbUnpack(s) {
	if (!tsbPacked(s)) return s;
	if (!s.startsWith(TSB_PACK)) return '';
	const b = new Uint8Array(s.length - 2);
	for (let i = 2; i < s.length; i++) b[i - 2] = s.charCodeAt(i) - 0x2800;
	return new TextDecoder().decode(b);
}
/* (14) A store is hidden from searches (his rule 2026-10-08: "All data collections we create must be hidden from
 * searches"). show_cmdpal_items:false keeps its PAGES out of the command palette, but the collection itself was still
 * listed there (its name, Open Collection, New Page, Collection Settings, "Create 'x' in"), and with no default
 * collection set Thymer offers the NEWEST collection that can take a page as the palette's first "Create in". Only
 * the collection's own code drops those: getJumpToPaletteOptions() empty, supportsCreateItem() true only inside a
 * createNewRecord() call, so the owner's createRecord() still works. Written only over Thymer's default stub, never
 * over code someone wrote. Nothing keeps a page out of the Search panel or of Recents (playbook, 2026-10-08). */
const TSB_DATA_CODE = '// Plugin-owned data. Kept out of the command palette, and never offered as a place to create a page.\n' +
	'// The owning plugin\'s own createRecord still works: supportsCreateItem is true only inside that call.\n' +
	'class Plugin extends CollectionPlugin {\n' +
	'\tgetJumpToPaletteOptions() { return []; }\n' +
	'\tsupportsCreateItem() { return this._dataCreate === true; }\n' +
	'\tcreateNewRecord(...args) { this._dataCreate = true; try { return super.createNewRecord(...args); } finally { this._dataCreate = false; } }\n' +
	'}\n';
async function tsbDataCode(data, guid) {
	try {
		const api = guid ? data.getPluginByGuid(guid) : null;
		if (!api || typeof api.saveCode !== 'function' || typeof api.getExistingCodeAndConfig !== 'function') return false;
		const cur = String(((await Promise.resolve(api.getExistingCodeAndConfig())) || {}).code || '').trim();
		if (cur === TSB_DATA_CODE.trim()) return true;
		if (cur && !/^class Plugin extends CollectionPlugin \{\s*onLoad\(\) \{\s*\/\/ Put your custom code here\.\.\.\s*\}\s*\}$/.test(cur)) return false;
		await Promise.resolve(api.saveCode(TSB_DATA_CODE));
		return true;
	} catch (e) { return false; }
}
/* ── (22) data pages stay out of every picker ──────────────────────────────
 * Thymer's record-property picker (and group-by, kanban columns) lists EVERY page of the workspace
 * through `getRecordsInWorkspace()` on the plugin base class, and reads no hiding flag at all
 * (bundle 2026-10-15: `qa()` filters only deleted rows). So the host wraps that one method, once per
 * window: rows whose collection carries `custom.tsbData` are dropped, except for the collection
 * asking about its own rows (sidebars, descendants, move-to of a data collection keep working).
 * The data API's `getAllRecords()` goes through `getRecordsInWorkspaceMap()`, which is left alone, so
 * every store still reads and writes. The set of marked collections is refreshed from the config
 * every minute and whenever a store shapes itself. */
function tsbHideDataPages(plugin) {
	const st = window.__tsbDataPatch || (window.__tsbDataPatch = { guids: new Set(), timer: 0, plugin: null, proto: null, orig: null });
	st.plugin = plugin;
	const refresh = async () => {
		const p = st.plugin; if (!p || !p.data) return;
		try {
			const all = (await Promise.resolve(p.data.getAllCollections())) || [];
			const next = new Set();
			for (const c of all) { try { const cfg = c.getConfiguration() || {}; if (cfg.custom && cfg.custom.tsbData === true) next.add(c.getGuid()); } catch (e) {} }
			st.guids = next;
		} catch (e) {}
	};
	window.__tsbDataCollsRefresh = refresh;
	clearInterval(st.timer); st.timer = setInterval(refresh, 60000);
	refresh();
	if (st.proto) return;
	let proto = Object.getPrototypeOf(plugin);
	while (proto && proto !== Object.prototype && !Object.prototype.hasOwnProperty.call(proto, 'getRecordsInWorkspace')) proto = Object.getPrototypeOf(proto);
	if (!proto || proto === Object.prototype) return;
	const orig = proto.getRecordsInWorkspace;
	proto.getRecordsInWorkspace = function (e) {
		const rows = orig.call(this, e);
		try {
			const g = window.__tsbDataPatch && window.__tsbDataPatch.guids;
			if (!g || !g.size || !Array.isArray(rows)) return rows;
			let own = null; try { own = this.collectionRoot && this.collectionRoot.guid; } catch (x) {}
			return rows.filter((r) => !r || !r.pguid || r.pguid === own || !g.has(r.pguid));
		} catch (x) { return rows; }
	};
	st.proto = proto; st.orig = orig;
}
async function tsbStoreCollection(data, spec, create) {
	const list = async () => (await Promise.resolve(data.getAllCollections())) || [];
	const remembered = () => { try { return localStorage.getItem(spec.memKey) || null; } catch (e) { return null; } };
	const remember = (g) => { try { if (g) localStorage.setItem(spec.memKey, g); } catch (e) {} };
	const guidOf = (c) => { try { return c.getGuid(); } catch (e) { return null; } };
	const byGuid = (all, g) => (g && all.find((x) => guidOf(x) === g)) || null;
	/* several of the name (a device running an older copy made duplicates, 2026-10-04): the one holding
	 * the most records is the real one; first in the list only when none has any */
	const byName = async (all) => {
		const named = all.filter((x) => { try { return x.getName() === spec.name && !(x.isJournalPlugin && x.isJournalPlugin()); } catch (e) { return false; } });
		if (named.length <= 1) return named[0] || null;
		let best = named[0], bestN = -1;
		for (const x of named) { let n = 0; try { n = ((await Promise.resolve(x.getAllRecords())) || []).length; } catch (e) {} if (n > bestN) { best = x; bestN = n; } }
		return best;
	};
	const find = async () => { const all = await list(); return byGuid(all, remembered()) || (await byName(all)); };
	/* the shape every store has: hidden everywhere, ti-skull, one text field; true when it had to change */
	const shape = (cfg) => {
		let dirty = false;
		if (cfg.name !== spec.name) { cfg.name = spec.name; dirty = true; }
		if (cfg.icon !== spec.icon) { cfg.icon = spec.icon; dirty = true; }
		if (cfg.show_sidebar_items !== false) { cfg.show_sidebar_items = false; dirty = true; }
		if (cfg.show_cmdpal_items !== false) { cfg.show_cmdpal_items = false; dirty = true; }
		if (!cfg.sidebar_display_mode || cfg.sidebar_display_mode.mode !== 'hidden_completely') { cfg.sidebar_display_mode = { mode: 'hidden_completely' }; dirty = true; }
		/* (22) the mark the picker patch reads: this collection is a plugin's data, never a page to link */
		if (!cfg.custom || cfg.custom.tsbData !== true) { cfg.custom = Object.assign({}, cfg.custom || {}, { tsbData: true }); dirty = true; }
		const fields = cfg.fields || [];
		if (!fields.some((f) => f && f.label === spec.field)) {
			fields.push({ id: spec.fieldId, label: spec.field, type: 'text', icon: 'ti-code', active: true, many: false, read_only: false });
			cfg.fields = fields; dirty = true;
		}
		return dirty;
	};
	let c = await find();
	for (let i = 0; i < 5 && !c && create; i++) { await tsbSleep(1000); c = await find(); }
	if (!c && create) {
		c = await Promise.resolve(data.createCollection());
		if (!c) return null;
		remember(guidOf(c));   /* found by guid from now on, even while it is still nameless */
	}
	if (!c) return null;
	const guid = guidOf(c);
	for (let i = 0; i < 25; i++) {
		const cfg = c.getConfiguration() || {};
		if (!shape(cfg)) { remember(guid); try { if (window.__tsbDataPatch) window.__tsbDataPatch.guids.add(guid); } catch (e) {} if (create) await tsbDataCode(data, guid); return c; }
		await Promise.resolve(c.saveConfiguration(cfg));
		await tsbSleep(200);
		c = byGuid(await list(), guid) || c;
	}
	return null;
}
// >>>COPY

function rsTouchUI() {
	try {
		if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
		/* NOT WIDTH (his 2026-10-08 report): Quick Capture's ⌘⇧Y panel is a
		 * narrow web window driven by a mouse, and the old `innerWidth <= 700`
		 * fallback gave it the touch box. The phone fallback is Thymer's own
		 * verdict now, and the capture panel never takes the touch shape. */
		if (document.body && document.body.classList.contains('qc-panel-mode')) return false;
		/* data-mobile-type alone is width (phone under 740 px, playbook), so it
		 * also needs Thymer to call the DEVICE mobile */
		const h = document.documentElement;
		return h.getAttribute('data-device') === 'mobile' && h.getAttribute('data-mobile-type') === 'phone';
	} catch (e) { return false; }
}

/* ── VIEW OPTIONS: registration ─────────────────────────────────────────────
 * The ⋯ chip on a line and the menu behind it belong to the View Options
 * plugin. We contribute ONE provider record — plain data plus our own
 * callbacks — and it does all of the rendering: the chip, the menu surface,
 * the in-block filter, the geometry. Nothing here draws anything.
 *
 * With View Options not installed every call below is a no-op: there is no
 * host to poke, our record simply sits in a list nobody reads, and this plugin
 * keeps all its other features. That is the whole dependency, and it is on the
 * plugin that provides the menu, not on another contributor.
 *
 * THIS SNIPPET IS STABLE — the contract is what is shared, not this code, so
 * there is nothing to re-sync when the menu changes. Its canonical text, the
 * provider shape and the contract live in
 * Thymer_plugins/shared/SHARED-VIEW-OPTIONS.md. */
const RS_VO_GLOBAL = '__thymerViewOptions';
const RS_VO_CONTRACT = 1;
/* OUR STABLE IDENTITY in the registry, and the one thing in this snippet a
 * plugin must change: registering replaces the record with the same id, and
 * unregistering removes it by id. */
const RS_VO_ID = 'supertask.section';

/* Either side may create the record — load order between plugins is nobody's
 * to decide — so we seed it too. It holds DATA and never implementation, which
 * is what makes that safe: nothing of ours can end up imposed on anyone else,
 * whatever version each plugin happens to be. */
function rsVoRoot() {
	let R = null;
	try { R = window[RS_VO_GLOBAL]; } catch (e) { return null; }
	if (!R) {
		R = { contract: RS_VO_CONTRACT, providers: [], rev: 0, host: null };
		try { window[RS_VO_GLOBAL] = R; } catch (e) { return null; }
		return R;
	}
	/* a contract we do not know is a shape we cannot write safely: stand down
	 * entirely rather than guess */
	if (R.contract !== RS_VO_CONTRACT) return null;
	if (!Array.isArray(R.providers)) R.providers = [];
	if (typeof R.rev !== 'number') R.rev = 0;
	return R;
}

/* Registering REPLACES the record with the same id, which is what keeps a hot
 * reload — a fresh evaluation of this file while the previous one's record is
 * still in the registry — from contributing our rows twice. */
function rsVoRegister(rec) {
	const R = rsVoRoot();
	if (!R || !rec || !rec.id) return;
	const i = R.providers.findIndex((p) => p && p.id === rec.id);
	if (i >= 0) R.providers.splice(i, 1, rec); else R.providers.push(rec);
	rsVoPoke(R);
}

/* onUnload. Safe on an instance whose onLoad never ran (playbook §2). */
function rsVoUnregister(id) {
	const R = rsVoRoot();
	if (!R) return;
	const i = R.providers.findIndex((p) => p && p.id === id);
	if (i >= 0) R.providers.splice(i, 1);
	rsVoPoke(R);
}

/* "What I contribute just changed" — bump the shared rev and ask the renderer
 * to repaint NOW. Its own cycle would get there on the next scroll or pointer
 * release, which is fine for a passive change and reads as "it did nothing"
 * after a direct user action (measured at ~0.5s, his report 2026-08-13). */
function rsVoPoke(R) {
	const RR = R || rsVoRoot();
	if (!RR) return;
	RR.rev++;
	const h = RR.host;
	if (h && typeof h.poke === 'function') { try { h.poke(); } catch (e) {} }
}

// <<<SHARED option-menu — GENERATED, DO NOT EDIT HERE.
// Source: shared/option-menu.js  |  regenerate: node tools/sync-option-menu.mjs
const rsM = { el: null, key: null, outside: null, type: '', typeAt: 0, focusAfter: null, closeExtra: null };

const rsENUM_COLORS = ["red", "orange", "green", "cyan", "blue", "purple", "pink",
	"fuchsia", "rose", "stone", "teal", "sky", "indigo", "zinc", "yellow"];

function rsEnumVar(idx) {
	const n = rsENUM_COLORS[parseInt(idx, 10)] || "zinc";
	return "var(--enum-" + n + "-fg)";
}

function rsMenu(anchor, items, current, onPick, cfg) {
	rsCloseMenu();
	cfg = cfg || {};
	if (cfg.sheet == null && typeof rsM.sheetDefault === "function" && rsM.sheetDefault()) cfg.sheet = true;
	anchor.classList.add("qb-open");
	// Picking with the MOUSE leaves focus on <body>, so the rebuild that follows
	// has nothing to restore and Tab starts over from the top of the panel.
	// Remember the control the menu belongs to and hand focus back to it, so Tab
	// carries on to the next column from where you just were.
	rsM.focusAfter = (cfg.controlRef ? cfg.controlRef(anchor) : null);
	// Thymer's own picker markup, class for class — the app styles it for us.
	const menu = document.createElement("div");
	menu.className = "cmdpal--inline active qb-menu" + (cfg.dark ? " qb-menu-dark" : "") + (cfg.checks === false ? " qb-menu-nocheck" : "");
	menu.style.position = "fixed";
	menu.addEventListener("mousedown", (e) => e.stopPropagation());
	rsM.el = menu;

	// Rows marked `head` live above the search field, in their own list, and never take part in filtering.
	const headItems = items.filter((it) => it.head);
	let headList = null;
	if (headItems.length) {
		const hs = document.createElement("div");
		hs.className = "autocomplete clickable qb-menu-head";
		headList = document.createElement("div");
		headList.className = "vcontent";
		hs.appendChild(headList);
		menu.appendChild(hs);
	}
	let search = null;
	if (cfg.search) {
		const ic = document.createElement("div");
		ic.className = "cmdpal--inline-input-container";
		const row = document.createElement("div");
		row.className = "cmdpal--inline-input-row";
		search = document.createElement("input");
		search.className = "cmdpal--inline-input";
		search.type = "text";
		search.spellcheck = false;
		search.placeholder = cfg.searchPlaceholder || "Search option ...";
		search.addEventListener("keydown", (e) => {
			// arrows + Enter belong to the list; the rest is typing
			if (["ArrowDown", "ArrowUp", "Enter", "Escape"].indexOf(e.key) < 0) e.stopPropagation();
		});
		search.addEventListener("input", () => paint());
		row.appendChild(search);
		ic.appendChild(row);
		menu.appendChild(ic);
	}
	const scroller = document.createElement("div");
	scroller.className = "autocomplete clickable";
	scroller.style.position = "relative";
	scroller.style.overflow = "hidden";
	const vnode = document.createElement("div");
	vnode.className = "vscroll-node";
	vnode.style.height = "100%";
	const list = document.createElement("div");
	list.className = "vcontent";
	vnode.appendChild(list);
	scroller.appendChild(vnode);
	menu.appendChild(scroller);

	let cells = [], active = -1;
	// Native marks the row under the cursor with `autocomplete--option-selected`
	// — the green fill and light text. Walking the list moves that mark, so the
	// row you are on always reads in the contrast colour, never grey.
	const highlight = (i, scroll) => {
		if (!cells.length) return;
		active = (i + cells.length) % cells.length;
		cells.forEach((c, k) => c.classList.toggle("autocomplete--option-selected", k === active));
		if (scroll !== false && cells[active].scrollIntoView) cells[active].scrollIntoView({ block: "nearest" });
	};
	const makeRow = (it, into) => {
		const row = document.createElement("div");
		row.className = "autocomplete--option";
		row.setAttribute("data-v", it.v == null ? "" : String(it.v));
		if (cfg.dots !== false || it.icon || it.glyph || it.svg) {
			const ic = document.createElement("span");
			ic.className = "autocomplete--option-icon";
			if (it.svg) {
				ic.innerHTML = it.svg;
			} else if (it.glyph) {
				ic.textContent = it.glyph;
			} else if (it.icon) {
				const g = document.createElement("span");
				g.className = "ti " + it.icon;
				ic.appendChild(g);
			} else {
				// No glyph on this option — a dot in its enum colour, like native.
				const d = document.createElement("span");
				d.className = "qb-mi-dot";
				d.style.color = rsEnumVar(it.color);
				ic.appendChild(d);
			}
			row.appendChild(ic);
		}
		const lb = document.createElement("span");
		lb.className = "autocomplete--option-label";
		lb.textContent = it.label;
		row.appendChild(lb);
		// Multi-select hosts mark chosen rows with a trailing check AND a class
		// they can tint. The row's own icon stays put — a picker row always
		// shows its real icon.
		if (cfg.isChecked && cfg.isChecked(it.v)) {
			row.classList.add("qb-checked");
			// `checks: false` hosts show the chosen rows by background only (an active-button look), no glyph.
			if (cfg.checks !== false) {
				const ck = document.createElement("span");
				ck.className = "qb-mi-check";
				ck.textContent = "\u2713";
				row.appendChild(ck);
			}
		}
		row.addEventListener("mouseenter", () => highlight(cells.indexOf(row), false));
		row.addEventListener("click", (e) => {
			e.stopPropagation();
			if (cfg.keepOpen) { onPick(it.v); paint(); return; }   // multi-select: stay open
			rsCloseMenu();
			onPick(it.v);
		});
		into.appendChild(row);
		cells.push(row);
		return row;
	};
	const paint = () => {
		const q = (search && search.value || "").trim();
		// "+" is an AND across parts, and ranking is prefix-first — the same
		// contract as the Move To / Quick Capture picker.
		const parts = q ? q.toLowerCase().split("+").map((s) => s.trim()).filter(Boolean) : [];
		const scored = [];
		for (const it of items) {
			if (it.head) continue;                    // drawn above the search field, never filtered
			if (it.hidden && !parts.length) continue; // a wider set the search can reach, hidden until something is typed
			if (it.idle && parts.length) continue;    // the mirror: a short default list the search replaces
			if (it.title) { scored.push({ it, s: 0 }); continue; }
			// Match against the label plus any alternate text (a keyword's @form).
			const lab = ((it.label || "") + (it.alt ? " " + it.alt : "")).toLowerCase();
			if (it.sep) { if (!parts.length) scored.push({ it, s: 0 }); continue; }
			if (!parts.length) { scored.push({ it, s: 0 }); continue; }
			let total = 0, ok = true;
			for (const p of parts) {
				let s = 0;
				if (lab === p) s = 100;
				else if (lab.indexOf(p) === 0) s = 45;
				else if (new RegExp("\\b" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(lab)) s = 25;
				else if (lab.indexOf(p) >= 0) s = 8;
				if (!s) { ok = false; break; }
				total += s;
			}
			if (ok) scored.push({ it, s: total });
		}
		if (parts.length) scored.sort((a, b) => b.s - a.s || a.it.label.length - b.it.label.length || a.it.label.localeCompare(b.it.label));
		list.innerHTML = "";
		cells = [];
		if (headList) {
			headList.innerHTML = "";
			headItems.forEach((it) => {
				if (it.sep) { const d = document.createElement("div"); d.className = "qb-menu-sep"; headList.appendChild(d); return; }
				if (it.title) { const t = document.createElement("div"); t.className = "qb-menu-title" + (it.caps ? " qb-caps" : ""); t.textContent = it.title; headList.appendChild(t); return; }
				makeRow(it, headList);
			});
		}
		if (!scored.length) {
			const e = document.createElement("div");
			e.className = "qb-menu-empty";
			e.textContent = "No matches";
			list.appendChild(e);
			return;
		}
		scored.slice(0, cfg.maxRows || 200).forEach(({ it }) => {
			if (it.sep) { const d = document.createElement("div"); d.className = "qb-menu-sep"; list.appendChild(d); return; }
			if (it.title) { const t = document.createElement("div"); t.className = "qb-menu-title" + (it.caps ? " qb-caps" : ""); t.textContent = it.title; list.appendChild(t); return; }
			makeRow(it, list);
		});
		// Start on whatever is already chosen, else the first row. cfg.startTop: begin at the top (long, searchable
		// lists where the current item may sit far down; Down then walks from the first row, not from the current one).
		const at = cfg.startTop ? -1 : cells.findIndex((c) => c.getAttribute("data-v") === String(current == null ? "" : current));
		highlight(at >= 0 ? at : 0, false);
	};
	paint();
	rsM.repaint = paint;

	// Up/Down walk the list, Enter takes the highlighted row — the menu is
	// keyboard-drivable whether or not it has a search box.
	const onKey = (e) => {
		if (!rsM.el) return;
		if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); highlight(active + 1); }
		else if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); highlight(active - 1); }
		else if (e.key === "Enter") {
			if (active < 0 || !cells[active]) return;
			e.preventDefault(); e.stopPropagation();
			cells[active].dispatchEvent(new MouseEvent("click", { bubbles: true }));
		} else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); rsCloseMenu(); }
		else if (!search && e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
			// TYPE-AHEAD for the menus that have no search box — the joiner
			// (AND/OR/NOT), Show/NOT, the operators. They are three or four
			// items wide, so a search row would dwarf them, but a keyboard
			// user still has to be able to say which one ("man ska kunna
			// skriva AND/OR/NOT", his ask 2026-08-15). Same behaviour as a
			// native select: the letters pick the first label that starts
			// with what you typed, Enter takes it.
			const now = Date.now();
			if (now - (rsM.typeAt || 0) > 800) rsM.type = "";
			rsM.typeAt = now;
			rsM.type = (rsM.type || "") + e.key.toLowerCase();
			const hit = cells.findIndex((c) =>
				(c.textContent || "").trim().toLowerCase().indexOf(rsM.type) === 0);
			// One repeated letter walks the matches, the way a select does.
			if (hit < 0 && rsM.type.length > 1
				&& rsM.type.split("").every((ch) => ch === rsM.type[0])) {
				rsM.type = e.key.toLowerCase();
				const from = active + 1;
				const n = cells.length;
				for (let k = 0; k < n; k++) {
					const idx = (from + k) % n;
					if ((cells[idx].textContent || "").trim().toLowerCase().indexOf(rsM.type) === 0) {
						e.preventDefault(); e.stopPropagation(); highlight(idx);
						return;
					}
				}
				return;
			}
			if (hit >= 0) { e.preventDefault(); e.stopPropagation(); highlight(hit); }
		}
	};
	rsM.key = onKey;
	rsM.type = ""; rsM.typeAt = 0;
	document.addEventListener("keydown", onKey, true);

	document.body.appendChild(menu);
	/* cfg.alignTo lets a host line the menu up with the FIELD rather than with
	 * the control that opened it. A "+" button at the end of a row is a tiny
	 * anchor, and hanging a 300px menu off its left edge puts the menu far out
	 * to the right of the thing it belongs to (his 2026-08-15 report). */
	const r = (cfg.alignTo || anchor).getBoundingClientRect();
	const M = cfg.edge != null ? cfg.edge : 8;
	// Native picker width, never narrower than the control it belongs to.
	menu.style.width = Math.max(r.width, cfg.width != null ? cfg.width : 320) + "px";
	menu.style.maxWidth = "calc(100vw - 20px)";
	// The list scrolls at the native 350px, or shrinks to fit a short one. Measured
	// from the rendered content, not counted: native rows are 26px and the estimate
	// here was 30, which left a visible strip of dead space under a short list.
	const seps = list.querySelectorAll(".qb-menu-sep").length;
	const wanted = Math.max(list.scrollHeight || 0, (list.children.length - seps) * 26 + seps * 9); // scrollHeight can lag a row or two behind the rendered list; the count is the floor, and a separator is 9px, not a row
	scroller.style.height = Math.min(cfg.maxHeight || 350, Math.max(30, wanted)) + "px"; // cfg.maxHeight lets a short fixed menu show every row without scrolling
	// the virtual list settles a frame later; grow to the real content once, so nothing is left to scroll for
	requestAnimationFrame(() => { const real = vnode.scrollHeight || 0; const cap = cfg.maxHeight || 350; if (real > wanted) scroller.style.height = Math.min(cap, real) + "px"; else if (real > 0 && real < cap && Math.abs(real - wanted) > 2) scroller.style.height = Math.max(30, real) + "px"; });
	const h = menu.offsetHeight;
	// Value menus align on their RIGHT edge with the control; the rest hang left.
	const left = cfg.alignRight ? (r.right - menu.offsetWidth) : r.left;
	menu.style.left = Math.max(M, Math.min(left, window.innerWidth - menu.offsetWidth - M)) + "px";
	let top = r.bottom + 4;
	if (top + h > window.innerHeight - M) top = Math.max(M, r.top - 4 - h);
	menu.style.top = top + "px";
	if (cfg.sheet) {
		// hand the placement to Thymer's phone sheet rule: full viewport width, pinned to the bottom above the keyboard
		menu.classList.add("cmdpal--sheet", "qb-menu-sheet");
		menu.style.left = "var(--mobile-viewport-left, 0px)"; menu.style.top = "auto"; menu.style.right = "auto";
		menu.style.width = "var(--mobile-viewport-width, 100vw)"; menu.style.maxWidth = "none";
		scroller.style.height = Math.min(Math.round(window.innerHeight * 0.6), Math.max(30, wanted)) + "px";
	}
	if (search) search.focus();

	rsM.outside = (e) => {
		if (menu.contains(e.target) || anchor.contains(e.target)) return;
		rsCloseMenu();
	};
	document.addEventListener("mousedown", rsM.outside, true);
}

function rsCloseMenu() {
	if (rsM.closeExtra) { try { rsM.closeExtra(); } catch (e) {} }
	if (rsM.key) { document.removeEventListener("keydown", rsM.key, true); rsM.key = null; }
	if (rsM.outside) { document.removeEventListener("mousedown", rsM.outside, true); rsM.outside = null; }
	if (rsM.el) { rsM.el.remove(); rsM.el = null; }
	rsM.repaint = null;
	document.querySelectorAll(".qb-sel.qb-open").forEach((b) => b.classList.remove("qb-open"));
}

// The menu's stylesheet, appended to the host's CSS string.
const rsMENU_CSS = `
.qb-sel.qb-open, .qb-val:focus { border-color: var(--ed-button-primary-bg, #4caea1); }
.qb-menu { z-index: 100002; padding-top: 5px; padding-bottom: 5px; border-radius: var(--radius-normal, 3px); }
.qb-menu .vscroll-node { overflow-y: auto; scrollbar-width: none; }
.qb-menu .vscroll-node::-webkit-scrollbar { width: 0; height: 0; }
.qb-menu .autocomplete--option { cursor: pointer; }
.qb-menu .autocomplete--option { gap: 11px; }
.qb-menu .cmdpal--inline-input { font-size: var(--text-size-smaller, .8125rem); }
.qb-menu-empty { padding: 6px 10px; opacity: .6; }
.qb-menu-title { padding: 5px 10px 3px; font-size: var(--text-size-smaller, .8125rem); color: var(--text-color-muted, rgba(196,196,196,.55)); text-transform: none; }
.qb-menu-title.qb-caps { text-transform: uppercase; letter-spacing: .06em; }
.qb-menu-sep { height: 1px; margin: 4px 8px; background: var(--border-color, rgba(196,196,196,.14)); }
/* head rows sit above the search field. The host draws its own divider with a head sep row, because it decides which of
   those rows the line belongs under. NO BACKTICKS: this block is a template literal. */
.qb-menu .qb-menu-head { padding-bottom: 2px; }
.qb-menu.qb-menu-sheet { border-radius: var(--radius-normal, 3px) var(--radius-normal, 3px) 0 0 !important; }
.qb-menu.qb-menu-sheet .autocomplete--option { min-height: 44px; }
.autocomplete--option-icon svg { width: 14px; height: 14px; display: block; }
.qb-menu .autocomplete--option-icon {
	flex: 0 0 16px; width: 16px; min-width: 16px; height: 16px;
	display: inline-flex; align-items: center; justify-content: center;
}
.qb-menu .autocomplete--option-icon > .ti { line-height: 1; }
.qb-mi-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.qb-menu .qb-mi-check { margin-left: auto; padding-left: 10px; opacity: .9; }
.qb-menu .autocomplete--option.qb-checked { border-radius: 4px; }
.qb-menu.qb-menu-nocheck .autocomplete--option.qb-checked { background: color-mix(in srgb, var(--color-primary-500, #65c8bb) 16%, transparent); color: var(--color-primary-500, #65c8bb); }
.qb-menu.qb-menu-dark .autocomplete--option { color: #AFAFB0; justify-content: center; font-weight: 600; letter-spacing: .04em; }
.qb-menu.qb-menu-dark .autocomplete--option:hover { background: #3B3B42; }
.qb-menu.qb-menu-dark .autocomplete--option-selected:hover { background: #313E44; color: var(--ed-button-primary-bg, #4caea1); }
.qb-menu.qb-menu-dark .autocomplete--option-selected[data-v="NOT"]:hover { color: var(--enum-red-fg, #e06c6c); }
`;
// >>>SHARED


/* ── TIME SPENT: the clock, the log and the chips ───────────────────────────
 * WHERE THINGS LIVE. A finished session is a page in Time Log, an ordinary
 * collection he can filter, edit and export. The RUNNING clock, the pages and
 * collections tracked as projects, and when a repeating task was last done are
 * two pages in Supertask Data ('clock', 'time'): written once per gesture,
 * synced to every device, and no settings save, which would reload the plugin.
 * Nothing is written while the clock ticks.
 * KEYS. 'L' + line guid for a line, 'R' + record guid for a page. A session
 * also keeps the page it was on and its parents, so totals add up for pages
 * that are not loaded; where the line is loaded, its parents are read live.
 * A row's When and Time win over what we wrote: he may correct them there. */
const RS_LOG = {
	name: 'Time Log', icon: 'ti-stopwatch',
	proj: { id: 'FRST0PR0JECT001', label: 'Project', type: 'choice', icon: 'ti-folder' },
	when: { id: 'FRST0WHEN000001', label: 'When', type: 'datetime', icon: 'ti-calendar' },
	time: { id: 'FRST0T1ME000001', label: 'Time', type: 'text', icon: 'ti-stopwatch' },
	note: { id: 'FRST0N0TE000001', label: 'Note', type: 'text', icon: 'ti-notes' },
	data: { id: 'FRST0DATA000001', label: 'Task Link', type: 'text', icon: 'ti-link' },
};
const RS_CLOCK_KEY = 'clock', RS_TIME_KEY = 'time';
const RS_ASK_HOURS = [[0, 'Never'], [1, 'After 1 hour'], [2, 'After 2 hours'], [4, 'After 4 hours'], [8, 'After 8 hours']];
const KEY_CLOCK = IS_MAC ? '⌃T' : 'Alt+T';
const RS_SVG = {
	watch: '<path d="M5 13a7 7 0 1 0 14 0a7 7 0 0 0 -14 0"/><path d="M14.5 10.5l-2.5 2.5"/><path d="M17 8l1 -1"/><path d="M14 3h-4"/>',
	pause: '<path d="M6 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z"/><path d="M14 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z"/>',
	play: '<path d="M7 4v16l13 -8z"/>',
};
const rsEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const rsHM = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const rsDay0 = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
/* the date itself, never "Today": a session is read for billing later (his ask 2026-12-28) */
function rsDayLabel(ms) {
	const d = new Date(ms), day = d.getDate() + ' ' + RS_MON[d.getMonth()], y = d.getFullYear();
	return y === new Date().getFullYear() ? RS_WDAY[d.getDay()] + ' ' + day : day + ' ' + y;
}

/* Dragonfly: a dragonfly that is in fact a small dragon. Flies a loop, sneezes a flame of petals, startles itself, leaves.
 * Plain data + WAAPI, no library. Every moving part is a <g class="a-…"> drawn around its own joint at 0,0. */
const RS_DRAGON = (() => {
	const C = { body: '#2fb3a1', dark: '#1d8a7d', deep: '#0f4f4a', lite: '#74d8c6', belly: '#ffe3a6', bellyD: '#f6c56f', coral: '#ff7d6b', coralD: '#e4574a', pink: '#ffb3a4', ink: '#12302f', white: '#fffdf6' };
	const g = (cls, x, y, inner) => `<g transform="translate(${x} ${y})"><g class="${cls}">${inner}</g></g>`;
	const leaf = (len, w, fill, mid) => `<path d="M0 0C${len * .2} ${-w} ${len * .7} ${-w} ${len} 0C${len * .7} ${w} ${len * .2} ${w} 0 0Z" fill="${fill}"/>` + (mid ? `<path d="M${len * .12} 0H${len * .8}" stroke="${mid}" stroke-width="1.6" stroke-linecap="round" fill="none"/>` : '');
	const at = (x, y, r, s) => `<g transform="translate(${x} ${y}) rotate(${r})">${s}</g>`;

	/* a wing, hinge at 0,0, tip to the right */
	const wing = (L, f, id) => { const k = L / 150; const p = (n) => (n * k).toFixed(1);
		return `<path d="M0 0C${p(18)} ${p(-24)} ${p(78)} ${p(-40)} ${p(122)} ${p(-30)}C${p(150)} ${p(-23)} ${p(156)} ${p(-4)} ${p(138)} ${p(6)}C${p(108)} ${p(20)} ${p(38)} ${p(16)} 0 0Z" fill="url(#${id})"/>
<path d="M${p(6)} ${p(-3)}C${p(50)} ${p(-17)} ${p(95)} ${p(-21)} ${p(134)} ${p(-15)}M${p(40)} ${p(-13)}C${p(60)} ${p(-3)} ${p(84)} ${p(4)} ${p(108)} ${p(7)}M${p(74)} ${p(-19)}C${p(92)} ${p(-9)} ${p(112)} ${p(-5)} ${p(132)} ${p(-3)}" fill="none" stroke="${f}" stroke-width="${(2.2 * k).toFixed(1)}" stroke-linecap="round" opacity=".75"/>
<path d="M${p(112)} ${p(-29)}L${p(130)} ${p(-24)}" stroke="${C.coralD}" stroke-width="${p(7)}" stroke-linecap="round"/>`; };

	/* tail: nested beads, so a wave travels down it */
	const SEG = [[30, 21], [28, 18], [26, 15.5], [24, 13], [22, 11], [20, 9]];
	const tail = (i) => { if (i === SEG.length) return g('rs-ca-tip', -14, 0, at(0, 0, 180, leaf(46, 19, C.coral, C.coralD)) + at(-4, 3, 215, leaf(26, 9, C.coralD)) + at(-4, -3, 145, leaf(26, 9, C.coralD)));
		const [l, r] = SEG[i];
		return g('rs-ca-t' + i, i ? -SEG[i - 1][0] * .8 : 0, 0, tail(i + 1) + at(-l * .5, -r * .8, -118, leaf(r * 1.1, r * .44, C.bellyD)) +
			`<ellipse cx="${-l * .42}" cy="0" rx="${l * .72}" ry="${r}" fill="${i % 2 ? C.dark : C.body}"/><path d="M${-l * .95} ${r * .42}Q${-l * .42} ${r * 1.25} ${l * .1} ${r * .42}Q${-l * .42} ${r * .72} ${-l * .95} ${r * .42}Z" fill="${C.belly}" opacity=".9"/>`); };

	const limb = (x, y, cls, c, s = 1) => g(cls, x, y, `<g transform="scale(${s})"><path d="M0 0C10 4 16 12 14 22" stroke="${c}" stroke-width="13" stroke-linecap="round" fill="none"/><path d="M9 27C12 21 22 20 26 26" stroke="${c}" stroke-width="8" stroke-linecap="round" fill="none"/></g>`);

	const eye = (x, y, r) => `<g transform="translate(${x} ${y})"><g class="rs-ca-open"><circle r="${r}" fill="${C.white}"/><g class="rs-ca-look"><circle cx="${r * .2}" cy="${r * .06}" r="${r * .7}" fill="${C.ink}"/><path d="M${-r * .32} ${r * .34}A${r * .6} ${r * .6} 0 0 0 ${r * .72} ${r * .34}Q${r * .2} ${r * .62} ${-r * .32} ${r * .34}Z" fill="#ffb648"/><circle cx="${r * .44}" cy="${-r * .24}" r="${r * .24}" fill="#fff"/><circle cx="${-r * .14}" cy="${-r * .02}" r="${r * .1}" fill="#fff" opacity=".85"/></g></g>
<g class="rs-ca-shut" opacity="0"><path d="M${-r * .7} ${-r * .5}L${r * .45} ${r * .02}L${-r * .7} ${r * .54}" fill="none" stroke="${C.ink}" stroke-width="${r * .28}" stroke-linecap="round" stroke-linejoin="round"/></g></g>`;

	const head = `
${at(4, -66, -138, leaf(38, 9, C.bellyD) )}${at(24, -74, -112, leaf(40, 9.5, C.belly, C.bellyD))}
${at(-14, -50, -168, leaf(32, 12, C.belly, C.bellyD))}${at(-20, -30, 176, leaf(30, 11, C.bellyD))}${at(-18, -10, 158, leaf(26, 10, C.belly, C.bellyD))}
<g transform="translate(24 -8)"><g class="rs-ca-mouth" style="transform:scale(0)"><path d="M0 -8L64 -14L58 22L10 16Z" fill="#7c2231"/><path d="M14 12Q34 -4 54 12L48 22L16 18Z" fill="${C.coral}"/></g><g class="rs-ca-jaw"><path d="M-14 -8C-4 14 34 18 58 2C62 -4 58 -10 52 -10Z" fill="${C.dark}"/><path d="M4 7C20 14 38 12 53 2" stroke="${C.belly}" stroke-width="5" stroke-linecap="round" fill="none"/></g></g>
<circle cx="57" cy="-56" r="18" fill="#3fc7b3"/>
<path d="M-22 -32C-24 -66 4 -82 32 -76C52 -72 62 -60 66 -46C84 -47 95 -36 93 -22C91 -8 74 -1 50 0C14 4 -20 -2 -22 -32Z" fill="url(@hd)"/>
<path d="M-8 -58C0 -72 20 -78 36 -71C20 -72 6 -66 -8 -58Z" fill="${C.lite}"/>
<path d="M66 -45C80 -45 89 -38 90 -28C82 -36 74 -38 66 -39Z" fill="${C.lite}"/>
<ellipse cx="82" cy="-30" rx="3.2" ry="4.2" fill="${C.deep}" transform="rotate(20 82 -30)"/><ellipse cx="70" cy="-32" rx="2.8" ry="3.8" fill="${C.deep}" transform="rotate(20 70 -32)"/>
<ellipse cx="14" cy="-18" rx="11" ry="7" fill="#f79a86" opacity=".85"/>
<g class="rs-ca-smile"><path d="M42 -11C56 -5 74 -8 84 -16" stroke="${C.deep}" stroke-width="3.4" stroke-linecap="round" fill="none"/><path d="M58 -8l4 8l5 -9z" fill="${C.white}"/></g>
${eye(57, -54, 13.5)}${eye(25, -45, 19)}
<g class="rs-ca-brow"><path d="M9 -69Q22 -76 37 -68" stroke="${C.deep}" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M50 -76Q59 -79 67 -71" stroke="${C.deep}" stroke-width="3.6" stroke-linecap="round" fill="none"/></g>`;

	const flame = `<g class="rs-ca-flame" opacity="0">${at(0, 0, -16, leaf(150, 26, '#ff9a5a'))}${at(0, 0, 15, leaf(158, 26, C.coral))}${at(0, 0, -2, leaf(190, 34, C.coral))}${at(0, 0, 6, leaf(140, 24, '#ffc857'))}${at(0, 0, -5, leaf(104, 17, '#fff0b8'))}</g>`;

	const petal = (i) => { const c = [C.coral, '#ffc857', C.pink, '#ff9a5a', C.belly][i % 5]; const s = 13 + (i * 7) % 11; return `<g class="rs-ca-p" data-i="${i}" opacity="0"><path d="M0 0C${s * .2} ${-s * .8} ${s * 1.1} ${-s * .9} ${s * 1.5} ${-s * .18}Q${s * 1.25} 0 ${s * 1.5} ${s * .2}C${s * 1.1} ${s * .9} ${s * .2} ${s * .8} 0 0Z" fill="${c}"/></g>`; };
	const N = 40;

	const svg = (id = 'd') => paint(id);
	function paint(id) { return  `<svg class="df" viewBox="-190 -150 380 300" width="380" height="300" style="overflow:visible;display:block" role="img" aria-label="Dragonfly, a small dragon with dragonfly wings">
<defs><linearGradient id="${id}wn" x1="0" x2="1"><stop offset="0" stop-color="${C.coral}" stop-opacity=".95"/><stop offset="1" stop-color="${C.pink}" stop-opacity=".8"/></linearGradient><linearGradient id="${id}wf" x1="0" x2="1"><stop offset="0" stop-color="${C.coralD}" stop-opacity=".8"/><stop offset="1" stop-color="${C.coral}" stop-opacity=".55"/></linearGradient>
<linearGradient id="${id}hd" x1=".3" y1="0" x2=".5" y2="1"><stop offset="0" stop-color="#3fc7b3"/><stop offset=".55" stop-color="${C.body}"/><stop offset="1" stop-color="#219585"/></linearGradient>
<linearGradient id="${id}ch" x1=".2" y1="0" x2=".5" y2="1"><stop offset="0" stop-color="#219585"/><stop offset=".4" stop-color="${C.body}"/><stop offset="1" stop-color="#259d8d"/></linearGradient>
<clipPath id="${id}be"><path d="M50 -4C48 24 14 44 -18 40C2 34 16 14 22 -10C30 -22 46 -20 50 -4Z"/></clipPath></defs>
<g class="rs-ca-rig">
${g('rs-ca-wf1', 6, -30, at(0, 0, -72, wing(138, C.pink, id + 'wf')))}${g('rs-ca-wf2', -8, -26, at(0, 0, -118, wing(118, C.pink, id + 'wf')))}
${limb(26, 14, 'rs-ca-arm2', C.dark, .85)}${limb(-10, 28, 'rs-ca-leg2', C.dark, .9)}
${g('rs-ca-tail', -30, 14, tail(0))}
<g class="rs-ca-chest"><path d="M-46 12C-50 -20 -16 -46 18 -44C44 -42 56 -18 48 8C40 36 6 46 -20 40C-36 36 -45 28 -46 12Z" fill="url(@ch)"/><path d="M50 -4C48 24 14 44 -18 40C2 34 16 14 22 -10C30 -22 46 -20 50 -4Z" fill="${C.belly}"/><path d="M24 -4Q38 0 49 2M18 10Q32 15 44 16M8 24Q20 29 32 28" stroke="${C.bellyD}" stroke-width="3.4" stroke-linecap="round" fill="none" clip-path="url(@be)"/></g>
${g('rs-ca-wn2', -14, -26, at(0, 0, -146, wing(126, '#fff', id + 'wn')))}${g('rs-ca-wn1', 0, -32, at(0, 0, -104, wing(150, '#fff', id + 'wn')))}
${limb(20, 20, 'rs-ca-arm1', C.body)}${limb(-20, 32, 'rs-ca-leg1', C.body, 1.05)}
${g('rs-ca-head', 24, -30, head + `<g transform="translate(92 -4)">${flame}</g>`)}
</g></svg>`.replaceAll('@', '#' + id); }

	const css = `.df .rs-ca-mouth,.df .rs-ca-flame{transform:scale(0)}`;

	/* ---- the animation: tracks of [ms, value]. Position is sampled from a real path. ---- */
	const T = { loop0: 620, loop1: 1500, hover: 1850, sneeze: 2300, calm: 2950, off: 3150, end: 3700 };
	const eIO = (t) => t < .5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t), eO = (t) => 1 - Math.pow(1 - t, 3), eI = (t) => t * t * t, cl = (t) => Math.max(0, Math.min(1, t));
	const place = (ms, W, H) => {
		const R = Math.min(150, H * .22), cx = W * .46, cy = H * .5, yb = cy + R, hx = W * .56, hy = cy + R * .35;
		if (ms <= T.loop0) { const u = ms / T.loop0; return [-260 + (cx + 260) * u, yb + 60 * (1 - u) * (1 - u), -10 * (1 - u) * 1.2]; }
		if (ms <= T.loop1) { const u = (ms - T.loop0) / (T.loop1 - T.loop0); const a = 2 * Math.PI * (u + .06 * Math.sin(2 * Math.PI * u)); return [cx + R * Math.sin(a), cy + R * Math.cos(a), -a * 180 / Math.PI]; }
		if (ms <= T.hover) { const u = eO((ms - T.loop1) / (T.hover - T.loop1)); return [cx + (hx - cx) * u, yb + (hy - yb) * u, -360 - 6 * Math.sin(Math.PI * u)]; }
		const bob = Math.sin((ms - T.hover) / 150) * 3;
		if (ms <= T.sneeze) { const u = eIO((ms - T.hover) / (T.sneeze - T.hover)); return [hx - 26 * u, hy - 10 * u + bob, -360 - 12 * u]; }
		if (ms <= T.calm) { const u = eO((ms - T.sneeze) / 420 > 1 ? 1 : (ms - T.sneeze) / 420), k = (ms - T.sneeze) / (T.calm - T.sneeze); return [hx - 26 - 130 * u, hy - 10 - 34 * u + bob, -360 - 12 + 20 * Math.exp(-k * 14) - 14 * Math.sin(Math.PI * cl(k * 1.4)) + 12 * k]; }
		const x0 = hx - 156, y0 = hy - 44; if (ms <= T.off) { const u = eIO((ms - T.calm) / (T.off - T.calm)); return [x0 - 30 * u, y0 + 14 * u + bob * (1 - u), -360 + 8 * u]; }
		const u = eI(cl((ms - T.off) / (T.end - T.off))); return [x0 - 30 + (W + 300 - x0) * u, y0 + 14 - (H * .55) * u, -360 + 8 - 36 * cl(u * 4)];
	};
	const kf = (list, f, ease) => list.map(([t, ...v]) => ({ offset: t / T.end, transform: f(...v), easing: ease || 'ease-in-out' }));
	const rot = (r) => `rotate(${r}deg)`, sc = (x, y = x) => `scale(${x},${y})`;

	/* host = the element that holds the svg; returns every Animation so the caller can cancel or scrub */
	const play = (host, petals, W, H, size) => {
		const out = [], q = (c) => host.querySelectorAll('.' + c), o = { duration: T.end, fill: 'both' };
		const an = (c, k, x) => q(c).forEach((e) => out.push(e.animate(k, Object.assign({}, o, x))));
		const pts = []; for (let i = 0; i <= 148; i++) { const [x, y, r] = place(T.end * i / 148, W, H); pts.push({ transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${r.toFixed(2)}deg) scale(${size})` }); }
		out.push(host.animate(pts, { duration: T.end, fill: 'both', easing: 'linear' }));
		/* wings: fast, the hind pair half a beat behind */
		const beat = (c, a, b, d, dl) => q(c).forEach((e) => out.push(e.animate([{ transform: `rotate(${a}deg) scale(1,1)` }, { transform: `rotate(${b}deg) scale(.96,.5)` }], { duration: d, delay: -dl, iterations: Math.ceil(T.end / d) + 2, direction: 'alternate', easing: 'ease-in-out' })));
		beat('rs-ca-wn1', -10, 24, 74, 0); beat('rs-ca-wn2', 14, -20, 74, 74); beat('rs-ca-wf1', -10, 22, 74, 20); beat('rs-ca-wf2', 14, -18, 74, 94);
		/* tail wave */
		for (let i = 0; i < SEG.length; i++) q('rs-ca-t' + i).forEach((e) => { const k = []; for (let j = 0; j <= 74; j++) { const ms = T.end * j / 74; const amp = 5 + i * 1.7, lp = ms > T.loop0 - 100 && ms < T.loop1 ? 9 : 0; let r = Math.sin(ms / 125 - i * .75) * amp + 6 - lp;
			const s = (ms - T.sneeze) / 1000; if (s > -.42 && s <= 0) r += 14 * (1 + s / .42) ; if (s > 0 && s < .7) r += -26 * Math.exp(-s * 5) * Math.cos(s * 16 - i * .5); k.push({ transform: rot(r.toFixed(2)) }); } out.push(e.animate(k, Object.assign({ easing: 'linear' }, o))); });
		const s = T.sneeze;
		an('rs-ca-tip', kf([[0, 0], [s - 420, 0], [s, 18], [s + 90, -34], [s + 420, 16], [s + 700, 0], [T.end, 0]], rot));
		an('rs-ca-head', kf([[0, 4], [T.loop1, 6], [T.hover, 0], [s - 330, -14], [s - 230, -10], [s - 40, -30], [s + 60, 24], [s + 260, 10], [s + 420, -12], [T.calm - 60, -8], [T.off, 6], [T.end, 0]], rot));
		an('rs-ca-chest', kf([[0, 1, 1], [T.hover, 1, 1], [s - 330, 1.07, 1.05], [s - 230, 1.05, 1.03], [s - 30, 1.18, 1.14], [s + 70, .9, .94], [s + 300, 1.04, 1.03], [s + 500, 1, 1], [T.end, 1, 1]], sc));
		an('rs-ca-jaw', kf([[0, 0], [T.hover, 0], [s - 330, 10], [s - 230, 8], [s - 40, 16], [s + 50, 30], [s + 230, 28], [s + 330, 9], [T.calm - 40, 8], [T.off, 0], [T.end, 0]], rot));
		an('rs-ca-mouth', kf([[0, 1, 0], [T.hover, 1, 0], [s - 330, 1, .35], [s - 40, 1, .6], [s + 50, 1, 1.05], [s + 230, 1, 1], [s + 330, .8, .45], [T.calm - 40, .8, .4], [T.off, 1, 0], [T.end, 1, 0]], sc));
		const steps = (c, l) => an(c, l.map(([t, v]) => ({ offset: t / T.end, opacity: v, easing: 'step-end' })));
		const shut = [[0, 0], [s - 250, 1], [s + 300, 0], [T.calm - 190, 1], [T.calm - 110, 0], [T.end, 0]];
		steps('rs-ca-shut', shut); steps('rs-ca-open', shut.map(([t, v]) => [t, 1 - v])); steps('rs-ca-smile', [[0, 1], [T.hover + 60, 0], [T.off - 60, 1], [T.end, 1]]);
		an('rs-ca-open', kf([[0, 1], [s + 299, 1], [s + 300, 1.24], [s + 420, 1.14], [T.calm - 190, 1.14], [T.calm, 1], [T.end, 1]], sc));
		an('rs-ca-look', kf([[0, 1], [s + 299, 1], [s + 300, .5], [T.calm - 100, .58], [T.off, 1], [T.end, 1]], sc));
		an('rs-ca-brow', kf([[0, 0, 0], [T.hover, 0, 0], [s - 100, 0, -5], [s, 0, 7], [s + 290, 0, 7], [s + 300, 0, -4], [T.calm, 0, -3], [T.off, 0, 0], [T.end, 0, 0]], (x, y) => `translate(${x}px,${y}px)`));
		for (const c of ['rs-ca-arm1', 'rs-ca-arm2']) an(c, kf([[0, 34], [T.loop1, 40], [T.hover, 0], [s - 30, -40], [s + 90, 46], [s + 420, -62], [T.calm, -54], [T.off, 20], [T.end, 60]], rot));
		for (const c of ['rs-ca-leg1', 'rs-ca-leg2']) an(c, kf([[0, 50], [T.loop1, 54], [T.hover, 14], [s - 30, 34], [s + 90, -36], [s + 420, 26], [T.calm, 14], [T.off, 40], [T.end, 64]], rot));
		an('rs-ca-flame', [{ offset: 0, transform: 'scale(0)', opacity: 0 }, { offset: (s + 19) / T.end, transform: 'scale(0)', opacity: 0 }, { offset: (s + 20) / T.end, transform: 'scale(.1)', opacity: 1, easing: 'cubic-bezier(.1,.8,.3,1)' }, { offset: (s + 170) / T.end, transform: 'scale(1.08,1)', opacity: 1, easing: 'ease-in' }, { offset: (s + 280) / T.end, transform: 'translate(80px,0) scale(.9,.2)', opacity: 0 }, { offset: 1, transform: 'scale(0)', opacity: 0 }]);
		/* petals live on the stage, not on the dragon: they stay behind and fall */
		const [mx, my] = place(s + 40, W, H); const ox = mx + 112 * size, oy = my - 20 * size;
		petals.querySelectorAll('.rs-ca-p').forEach((e) => { const i = +e.dataset.i, r = (n) => { const v = Math.sin((i + 1) * n) * 43758.5453; return v - Math.floor(v); };
			const ang = (r(12.98) - .5) * 1.25 - .06, sp = (150 + 400 * r(78.23)) * size, fall = (70 + 150 * r(39.42)) * size, sw = (14 + 26 * r(11.13)) * size, spin = (r(5.7) - .5) * 900, life = 1000 + 480 * r(9.31), d = s + 25 + 170 * r(3.77), k = [];
			for (let j = 0; j <= 24; j++) { const u = j / 24, f = 1 - Math.pow(1 - u, 3.2); k.push({ transform: `translate(${(ox + Math.cos(ang) * sp * f + Math.sin(u * 7 + i) * sw * u).toFixed(1)}px,${(oy + Math.sin(ang) * sp * f + fall * u * u).toFixed(1)}px) rotate(${(spin * u).toFixed(0)}deg) scale(${(size * (u < .08 ? u / .08 : 1) * 1.15).toFixed(3)},${(size * 1.15 * (.45 + .55 * Math.abs(Math.cos(u * 6 + i)))).toFixed(3)})`, opacity: u < .02 ? 0 : u > .72 ? (1 - u) / .28 : 1 }); }
			out.push(e.animate(k, { duration: life, delay: d, fill: 'both', easing: 'linear' })); });
		return out;
	};
	return { C, svg, css, play, place, T, petals: () => Array.from({ length: N }, (_, i) => petal(i)).join('') };
})();

/* Star Mole, Earwing, Meadowhog, Rocket Snail. Same rules as dragonfly.js: SVG groups drawn around their own joint, moved with WAAPI.
 * Each: { svg(id), stage(), play(host, stage, W, H, size), end }. Origin 0,0 of a ground figure is the ground under it. */
const RS_CREATURES = (() => {
	const INK = '#12302f', WHITE = '#fffdf6', GOLD = '#ffc857', CREAM = '#ffe3a6', CREAMD = '#f6c56f', CORAL = '#ff7d6b', CORALD = '#e4574a', PINK = '#ffb3a4', LEAF = '#4fb977', LEAFD = '#2f8f63';
	const g = (cls, x, y, inner) => `<g transform="translate(${x} ${y})"><g class="${cls}">${inner}</g></g>`;
	const at = (x, y, r, s) => `<g transform="translate(${x} ${y}) rotate(${r})">${s}</g>`;
	const leaf = (len, w, fill, mid) => `<path d="M0 0C${len * .2} ${-w} ${len * .7} ${-w} ${len} 0C${len * .7} ${w} ${len * .2} ${w} 0 0Z" fill="${fill}"/>` + (mid ? `<path d="M${len * .12} 0H${len * .8}" stroke="${mid}" stroke-width="1.6" stroke-linecap="round" fill="none"/>` : '');
	const line = (d, c, w) => `<path d="${d}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
	const el = (x, y, rx, ry, f, x2 = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${f}" ${x2}/>`;
	const star = (R, r, f, w) => { let d = ''; for (let i = 0; i < 10; i++) { const a = Math.PI * i / 5 - Math.PI / 2, q = i % 2 ? r : R; d += (i ? 'L' : 'M') + (Math.cos(a) * q).toFixed(1) + ' ' + (Math.sin(a) * q).toFixed(1); } return `<path d="${d}Z" fill="${f}" stroke="${f}" stroke-width="${w}" stroke-linejoin="round"/>`; };
	const spark = (s, f) => `<path d="M0 ${-s}Q${s * .16} ${-s * .16} ${s} 0Q${s * .16} ${s * .16} 0 ${s}Q${-s * .16} ${s * .16} ${-s} 0Q${-s * .16} ${-s * .16} 0 ${-s}Z" fill="${f}"/>`;
	const eye = (x, y, r, flip) => `<g transform="translate(${x} ${y})"><g class="rs-ca-open"><circle r="${r}" fill="${WHITE}"/><g class="rs-ca-look"><circle cx="${r * .16}" cy="${r * .06}" r="${r * .7}" fill="${INK}"/><path d="M${-r * .36} ${r * .34}A${r * .6} ${r * .6} 0 0 0 ${r * .68} ${r * .34}Q${r * .16} ${r * .62} ${-r * .36} ${r * .34}Z" fill="#ffb648"/><circle cx="${r * .4}" cy="${-r * .24}" r="${r * .24}" fill="#fff"/><circle cx="${-r * .18}" cy="${-r * .02}" r="${r * .1}" fill="#fff" opacity=".85"/></g></g>
<g class="rs-ca-shut" opacity="0"><g transform="scale(${flip ? -1 : 1} 1)">${line(`M${-r * .6} ${-r * .5}L${r * .5} 0L${-r * .6} ${r * .5}`, INK, r * .28)}</g></g><g class="rs-ca-joy" opacity="0">${line(`M${-r * .72} ${r * .22}Q0 ${-r * .8} ${r * .72} ${r * .22}`, INK, r * .28)}</g>
<g class="rs-ca-diz" opacity="0"><circle r="${r}" fill="${WHITE}"/><g class="rs-ca-spin">${line(`M0 0C${r * .3} ${-r * .3} ${r * .5} ${r * .1} ${r * .2} ${r * .34}C${-r * .2} ${r * .6} ${-r * .66} ${r * .2} ${-r * .5} ${-r * .24}C${-r * .3} ${-r * .8} ${r * .5} ${-r * .76} ${r * .74} ${-r * .2}`, INK, r * .17)}</g></g></g>`;
	const flower = (r, kind) => { const c = [[WHITE, GOLD], [CORAL, '#7c2231'], ['#a78bea', GOLD], [GOLD, '#e48a2a'], [PINK, CORALD]][kind % 5], n = kind % 5 === 1 ? 5 : 7; let s = ''; for (let i = 0; i < n; i++) s += `<ellipse cx="${(r * .62).toFixed(1)}" cy="0" rx="${(r * .46).toFixed(1)}" ry="${(r * (n === 5 ? .42 : .27)).toFixed(1)}" fill="${c[0]}" transform="rotate(${(360 / n * i).toFixed(0)})"/>`; return s + `<circle r="${(r * .3).toFixed(1)}" fill="${c[1]}"/>`; };
	const grad = (id, a, b, c, v = [.3, 0, .5, 1]) => `<linearGradient id="@${id}" x1="${v[0]}" y1="${v[1]}" x2="${v[2]}" y2="${v[3]}"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`;
	const wrap = (id, label, defs, inner) => `<svg viewBox="-190 -150 380 300" width="380" height="300" style="overflow:visible;display:block" role="img" aria-label="${label}"><defs>${defs}</defs>${inner}</svg>`.replaceAll('id="@', `id="${id}`).replaceAll('url(@', `url(#${id}`);
	const parts = (n, f) => Array.from({ length: n }, (_, i) => `<g class="rs-ca-p" data-i="${i}" opacity="0">${f(i)}</g>`).join('');

	const rnd = (i, n) => { const v = Math.sin((i + 1) * n) * 43758.5453; return v - Math.floor(v); };
	const cl = (t) => Math.max(0, Math.min(1, t)), eO = (t) => 1 - Math.pow(1 - cl(t), 3), eI = (t) => Math.pow(cl(t), 3), eIO = (t) => { t = cl(t); return t < .5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t); };
	const rot = (r) => `rotate(${r}deg)`, sc = (x, y = x) => `scale(${x},${y})`, mv = (x, y, r = 0, s = 1) => `translate(${x}px,${y}px) rotate(${r}deg) scale(${s})`;
	const rig = (host, end) => { const out = [], q = (c) => typeof c === 'string' ? [...host.querySelectorAll('.' + c)] : [c], o = { duration: end, fill: 'both' };
		return { out, q, an: (c, k, x) => q(c).forEach((e) => out.push(e.animate(k, Object.assign({}, o, x)))),
			tr: (c, l, f, ease) => q(c).forEach((e) => out.push(e.animate(l.map(([t, ...v]) => ({ offset: t / end, transform: f(...v), easing: ease || 'ease-in-out' })), o))),
			sm: (c, f, n = 120) => q(c).forEach((e) => { const k = []; for (let i = 0; i <= n; i++) k.push({ transform: f(end * i / n) }); out.push(e.animate(k, Object.assign({ easing: 'linear' }, o))); }),
			st: (c, l) => q(c).forEach((e) => out.push(e.animate(l.map(([t, v]) => ({ offset: t / end, opacity: v, easing: 'step-end' })), o))),
			/* faces: [ms, 'open'|'shut'|'joy'|'diz'] */
			face(l) { for (const s of ['open', 'shut', 'joy', 'diz']) this.st('rs-ca-' + s, l.concat([[end, l[l.length - 1][1]]]).map(([t, v]) => [t, v === s ? 1 : 0])); },
			fly(e, p) { const k = []; for (let j = 0; j <= 24; j++) { const u = j / 24, f = 1 - Math.pow(1 - u, 3); k.push({ transform: `translate(${(p.x + Math.cos(p.a) * p.v * f + Math.sin(u * 7 + p.i) * (p.sway || 0) * u).toFixed(1)}px,${(p.y + Math.sin(p.a) * p.v * f + p.fall * u * u).toFixed(1)}px) rotate(${((p.spin || 0) * u).toFixed(0)}deg) scale(${(p.s * (u < .08 ? u / .08 : p.shrink ? 1 - u * p.shrink : 1)).toFixed(3)})`, opacity: u < .02 ? 0 : u > .7 ? (1 - u) / .3 : 1 }); } out.push(e.animate(k, { duration: p.life, delay: p.d, fill: 'both', easing: 'linear' })); } }; };

	/* ---------- Star Mole ---------- */
	const mole = (() => {
		const V = '#7d5fc0', VD = '#5b4396', VL = '#a58be0', PAW = '#ffa7a1', PAWD = '#e8807d', SOIL = '#8d5d47', SOILD = '#6c4435', end = 3000;
		const paw = (f) => `<g transform="scale(${f} 1)"><path d="M4 8C22 6 40 22 40 50" stroke="${VD}" stroke-width="30" stroke-linecap="round" fill="none"/><path d="M-24 -10C-26 -30 -8 -34 6 -28C22 -24 26 -4 20 10C12 24 -14 22 -22 8C-26 2 -24 -4 -24 -10Z" fill="${PAW}"/>${[-22, -9, 4, 16].map((x, i) => `<path d="M${x - 5} ${-22 - (i === 1 || i === 2 ? 5 : 0)}L${x + 1} ${-42 - (i === 1 || i === 2 ? 6 : 0)}L${x + 7} ${-20 - (i === 1 || i === 2 ? 5 : 0)}Z" fill="${CREAM}" stroke="${CREAM}" stroke-width="3" stroke-linejoin="round"/>`).join('')}${line('M-12 -4C-4 4 6 4 12 -2', PAWD, 3)}</g>`;
		const svg = (id = 'm') => wrap(id, 'Star Mole, a mole whose nose is a glowing star', grad('b', VL, V, VD) + `<radialGradient id="@g"><stop offset="0" stop-color="#fff3bf" stop-opacity=".95"/><stop offset=".35" stop-color="${GOLD}" stop-opacity=".55"/><stop offset="1" stop-color="${GOLD}" stop-opacity="0"/></radialGradient>` + grad('s', '#a87358', SOIL, SOILD, [0, 0, 0, 1]), `
<g class="rs-ca-rig"><g transform="translate(0 -86)"><g class="rs-ca-halo" style="transform:scale(0)"><circle r="120" fill="url(@g)"/></g></g>${g('rs-ca-sprout', 0, -156, line('M0 6C-2 -8 2 -18 0 -26', LEAFD, 5) + at(0, -24, -28, leaf(34, 11, LEAF, LEAFD)) + at(0, -22, -150, leaf(28, 10, '#74d08f', LEAFD)))}
${el(-56, -134, 15, 15, VD)}${el(56, -134, 15, 15, VD)}
<path d="M-86 60C-92 -70 -70 -160 0 -162C70 -160 92 -70 86 60Z" fill="url(@b)"/><path d="M-46 -138C-30 -154 -8 -158 12 -155C-10 -152 -30 -144 -46 -138Z" fill="#c3afef"/>
<path d="M-50 60C-54 0 -36 -34 0 -34C36 -34 54 0 50 60Z" fill="${CREAM}"/>${line('M-22 -14Q0 -8 22 -14', CREAMD, 3.4)}
<g class="rs-ca-face">${el(0, -78, 48, 33, '#d9c8f6')}<g transform="translate(0 -86)"><g class="rs-ca-glow" style="transform:scale(.42)"><circle r="120" fill="url(@g)"/></g></g>${el(-54, -88, 11, 7, '#f79a86', 'opacity=".85"')}${el(54, -88, 11, 7, '#f79a86', 'opacity=".85"')}
<g class="rs-ca-smile">${line('M-22 -60Q0 -44 22 -60', '#3b2a68', 3.6)}<path d="M-7 -53h14v8q-7 5 -14 0z" fill="${WHITE}"/></g><g class="rs-ca-oh" opacity="0">${el(0, -54, 9, 8, '#7c2231')}</g>
${eye(-27, -118, 15, false)}${eye(27, -118, 15, true)}
<g class="rs-ca-brow">${line('M-42 -138Q-28 -146 -14 -140', '#3b2a68', 4)}${line('M14 -140Q28 -146 42 -138', '#3b2a68', 4)}</g>
<g transform="translate(0 -86)"><g class="rs-ca-nose">${star(23, 11.5, '#f3a93b', 9)}<g transform="translate(0 -2)">${star(21, 10.5, '#ffd967', 7)}</g>${el(-6, -9, 5, 3.4, '#fff6cf', 'transform="rotate(-30 -6 -9)"')}</g></g></g>
${g('rs-ca-pl', -92, -34, paw(-1))}${g('rs-ca-pr', 92, -34, paw(1))}</g>
<g class="rs-ca-mound"><path d="M-172 40C-150 -8 -120 -14 -96 -12C-76 -30 -44 -20 -28 -18C-6 -32 26 -28 40 -17C66 -30 92 -22 104 -11C134 -14 156 0 172 40Z" fill="url(@s)"/>${el(-70, 6, 12, 6, SOILD)}${el(30, -2, 14, 6, SOILD)}${el(100, 10, 9, 5, SOILD)}${at(-128, -6, -70, leaf(24, 7, LEAF))}${at(-124, -6, -110, leaf(20, 6, LEAFD))}${at(136, -4, -66, leaf(22, 7, LEAFD))}${at(132, -4, -104, leaf(24, 7, LEAF))}</g>`);
		const stage = () => parts(34, (i) => i < 16 ? `<path d="M-${8 + i % 5} 2L-4 -${7 + i % 4}L${7 + i % 3} -5L${8 + i % 4} 5L0 9Z" fill="${i % 2 ? SOIL : SOILD}" stroke="${i % 2 ? SOIL : SOILD}" stroke-width="4" stroke-linejoin="round"/>` : i % 2 ? star(9 + i % 4, 4.6, i % 4 === 1 ? GOLD : '#fff0b8', 3.5) : spark(11 + i % 5, i % 4 ? GOLD : '#fff0b8'));
		const play = (host, pt, W, H, size) => { const r = rig(host, end), x = W * .6, y = H + 4;
			r.an(host, [{ transform: `translate(${x}px,${y}px) scale(${size})` }, { transform: `translate(${x}px,${y}px) scale(${size})` }]);
			r.tr('rs-ca-mound', [[0, 1, 0], [160, .9, .5], [320, 1.05, 1.15], [460, 1, 1], [2560, 1, 1], [2640, 1.06, 1.1], [2900, 1, 0], [end, 1, 0]], sc);
			r.tr('rs-ca-rig', [[0, 0, 260, 1, 1], [250, 0, 250, 1, 1], [520, 0, -26, .94, 1.08], [680, 0, 8, 1.05, .95], [800, 0, 0, 1, 1], [1560, 0, 0, 1, 1], [1640, 0, 12, 1.05, .94], [1760, 0, 2, 1, 1], [2300, 0, 0, 1, 1], [2400, 0, -14, .97, 1.05], [2640, 0, 260, .95, 1.06], [end, 0, 260, 1, 1]], (a, b, c, d) => `translate(${a}px,${b}px) scale(${c},${d})`);
			r.tr('rs-ca-face', [[0, 0, 0], [760, 0, 0], [880, -13, 0], [1080, -13, 0], [1200, 13, 0], [1360, 13, 0], [1460, 0, 2], [1580, 0, 4], [1680, 0, -8], [2280, 0, -6], [2380, 0, 0], [end, 0, 0]], (a, b) => mv(a, b));
			/* looks left, looks right, then down at its own nose */
			r.q('rs-ca-look').forEach((e, i) => r.tr(e, [[0, -1, 0], [760, -1, 0], [860, -5, 0], [1080, -5, 0], [1190, 3, 0], [1360, 3, 0], [1450, i ? -7 : 5, 5], [end, i ? -7 : 5, 5]], (a, b) => mv(a, b)));
			r.face([[0, 'open'], [1580, 'shut'], [2330, 'joy']]); r.st('rs-ca-smile', [[0, 1], [1440, 0], [2300, 1], [end, 1]]); r.st('rs-ca-oh', [[0, 0], [1440, 1], [2300, 0], [end, 0]]);
			r.tr('rs-ca-brow', [[0, 0], [1400, 0], [1470, -6], [1570, -7], [1620, 7], [2280, 7], [2340, -3], [end, -3]], (a) => mv(0, a));
			r.tr('rs-ca-glow', [[0, .35], [700, .5], [1000, .42], [1300, .55], [1460, .6], [1640, .8], [2300, .5], [end, .4]], sc);
			r.tr('rs-ca-halo', [[0, 0], [1400, 0], [1560, 1.1], [1640, 3.1], [1800, 2.2], [1950, 2.6], [2250, 2.2], [2420, 0], [end, 0]], sc);
			r.tr('rs-ca-nose', [[0, 1, 0], [1440, 1, 0], [1560, 1.12, -10], [1640, 1.5, 16], [1800, 1.2, -6], [2300, 1, 0], [end, 1, 0]], (a, b) => `rotate(${b}deg) scale(${a})`);
			for (const [c, f] of [['rs-ca-pl', -1], ['rs-ca-pr', 1]]) r.tr(c, [[0, 0, 0, 0], [480, 4 * f, -26, 10 * f], [680, 0, 6, 0], [1580, 0, 0, 0], [1720, -58 * f, -78, -34 * f], [2220, -58 * f, -76, -32 * f], [2340, 6 * f, -60, 24 * f], [2420, 2 * f, -50, 10 * f], [2560, 0, 0, 0], [end, 0, 0, 0]], (a, b, d) => mv(a, b, d));
			r.sm('rs-ca-sprout', (t) => rot((Math.sin(t / 90) * (6 + 16 * Math.exp(-Math.pow((t - 640) / 200, 2)) + 14 * Math.exp(-Math.pow((t - 1700) / 180, 2)))).toFixed(1)));
			pt.querySelectorAll('.rs-ca-p').forEach((e) => { const i = +e.dataset.i, up = i < 16, a = up ? -Math.PI / 2 + (rnd(i, 12.98) - .5) * 1.9 : Math.PI * 2 * (i - 16) / 18 + rnd(i, 3.1) * .3;
				r.fly(e, { i, x: x + (up ? (rnd(i, 7.7) - .5) * 130 * size : 0), y: up ? H - 14 : H - 86 * size, a, v: (up ? 90 + 150 * rnd(i, 78.2) : 130 + 130 * rnd(i, 5.3)) * size, fall: (up ? 330 : 26) * size, spin: (rnd(i, 9.1) - .5) * 700, s: size, life: up ? 900 : 1050 + 400 * rnd(i, 2.2), d: up ? 170 + 210 * rnd(i, 4.4) : 1600 + 70 * rnd(i, 4.4), shrink: up ? 0 : .5 }); });
			return r.out; };
		return { svg, stage, play, end: 3300 };
	})();

	/* ---------- Earwing ---------- */
	const hare = (() => {
		const B = '#6f97e0', BD = '#4c72bd', BL = '#9dbcf3', end = 3300;
		const ear = (c, inn, id) => `<path d="M9 2C24 -30 26 -92 5 -136C-10 -140 -22 -128 -24 -114Q-37 -110 -36 -91Q-48 -84 -43 -65Q-51 -53 -42 -38Q-40 -14 -10 3Z" fill="${c}"/><path d="M3 -14C11 -44 12 -90 2 -118C-9 -108 -14 -98 -15 -88Q-25 -80 -23 -66Q-31 -56 -25 -42C-20 -28 -10 -18 3 -14Z" fill="${inn}"/>${line('M-23 -112C-19 -106 -16 -100 -14 -94M-35 -89C-30 -84 -26 -78 -24 -72M-42 -63C-37 -58 -32 -52 -29 -46', id, 3)}`;
		const hind = (c) => `${el(0, 6, 29, 27, c)}<path d="M-14 26C-8 34 2 36 12 38" stroke="${c}" stroke-width="18" stroke-linecap="round" fill="none"/>${el(18, 41, 27, 9.5, c)}`;
		const fore = (c) => `<path d="M0 0C5 12 7 22 5 33" stroke="${c}" stroke-width="15" stroke-linecap="round" fill="none"/>${el(10, 38, 13, 8, c)}`;
		const svg = (id = 'h') => wrap(id, 'Earwing, a hare that flies with its ears', grad('b', BL, B, BD) + grad('e', BL, B, B, [0, 0, 1, 0]), `<g class="rs-ca-rig">
${g('rs-ca-leg2', -14, 12, hind(BD))}${g('rs-ca-arm2', 40, 14, fore(BD))}
${g('rs-ca-tail', -52, -6, [[0, 0, 15], [-9, -6, 11], [-10, 6, 11], [2, -10, 10]].map(([x, y, r]) => el(x, y, r + 2.5, r + 2.5, '#b9cdf5')).join('') + [[0, 0, 15], [-9, -6, 11], [-10, 6, 11], [2, -10, 10]].map(([x, y, r]) => el(x, y, r, r, WHITE)).join(''))}
<path d="M-54 4C-56 -30 -22 -42 14 -40C46 -38 58 -14 50 10C40 36 0 40 -24 37C-46 33 -54 22 -54 4Z" fill="url(@b)"/><path d="M52 -10C56 14 34 36 -4 38C14 26 24 8 26 -14C34 -24 48 -22 52 -10Z" fill="${CREAM}"/>
${g('rs-ca-leg1', -28, 12, hind(B) + line('M-18 -8C-10 -18 6 -20 16 -12', BL, 4))}${g('rs-ca-arm1', 28, 18, fore(B))}
${g('rs-ca-head', 38, -24, `<g transform="translate(20 -44)"><g class="rs-ca-ear2">${ear(BD, '#e58f8a', BD)}</g></g><g transform="translate(2 -42)"><g class="rs-ca-ear1">${ear('url(@e)', PINK, BL)}</g></g>
<circle cx="45" cy="-34" r="14" fill="${BL}"/><path d="M-18 -20C-20 -52 8 -64 32 -55C48 -49 52 -38 58 -28C74 -24 76 -4 60 5C42 15 6 15 -8 3C-15 -4 -18 -12 -18 -20Z" fill="url(@b)"/><path d="M-8 -42C0 -54 18 -58 32 -53C16 -52 4 -48 -8 -42Z" fill="#c4d8fb"/>
<path d="M34 6C34 -8 44 -18 60 -18C72 -14 72 -2 60 4C52 8 42 9 34 6Z" fill="${WHITE}"/>${el(66, -20, 6.5, 5, CORAL)}${el(3, -8, 10, 6.5, '#f79a86', 'opacity=".9"')}
<path d="M51 4h13v11q-6.500 4 -13 0z" fill="${WHITE}" stroke="#b9cdf5" stroke-width="1.5"/>${line('M57.500 5v9', '#d8d2c4', 1.6)}${line('M42 -3Q52 6 64 -3', '#27437c', 3.2)}${line('M40 -4L20 0M42 1L24 8', WHITE, 1.8)}
${eye(44, -34, 10.5)}${eye(18, -29, 15)}<g class="rs-ca-brow">${line('M5 -50Q18 -57 31 -50', '#27437c', 4)}${line('M38 -51Q46 -54 53 -48', '#27437c', 3.4)}</g>`)}</g>`);
		const stage = () => parts(26, (i) => i < 14 ? at(0, 0, 0, leaf(15 + i % 6, 6, i % 2 ? LEAF : '#74d08f', LEAFD)) : `<path d="M0 0C6 -8 20 -9 30 -2C20 7 8 7 0 0Z" fill="${i % 2 ? BL : '#c4d8fb'}"/>${line('M2 0H24', B, 1.6)}`);
		const play = (host, pt, W, H, size) => { const r = rig(host, end), gy = H - 62 * size, x1 = W * .13, x2 = W * .34, hx = W * .58, hy = H * .46, L = { a: 470, b: 560, c: 1110, d: 1230, up: 1850, off: 2600 };
			const place = (t) => { if (t <= L.a) { const u = t / L.a; return [-170 + (x1 + 170) * u, gy - 150 * size * 4 * u * (1 - u), -14 + 28 * u]; } if (t <= L.b) return [x1, gy, 0];
				if (t <= L.c) { const u = (t - L.b) / (L.c - L.b); return [x1 + (x2 - x1) * u, gy - 200 * size * 4 * u * (1 - u), -18 + 34 * u]; } if (t <= L.d) return [x2, gy, 0];
				if (t <= L.up) { const u = eO((t - L.d) / (L.up - L.d)); return [x2 + (hx - x2) * u, gy + (hy - gy) * u, -34 * (1 - u) * Math.min(1, (t - L.d) / 60)]; }
				const bob = Math.sin((t - L.up) / 125) * 11 * size * cl((t - L.up) / 150); if (t <= L.off) return [hx + 8 * Math.sin((t - L.up) / 260), hy + bob, 5 * Math.sin((t - L.up) / 260)];
				const u = eI((t - L.off) / (end - L.off)); return [hx + (W + 260 - hx) * u, hy + bob * (1 - u) - H * .5 * u, -24 * cl(u * 5)]; };
			r.sm(host, (t) => { const [x, y, a] = place(t); return `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${a.toFixed(2)}deg) scale(${size})`; }, 150);
			const dn = 'translate(0,22px) scale(1.14,.78)', nr = 'translate(0,0) scale(1,1)', up = 'translate(0,0) scale(.93,1.09)';
			r.tr('rs-ca-rig', [[0, up], [L.a - 60, nr], [L.a + 25, dn], [L.b, up], [L.b + 200, nr], [L.c - 50, nr], [L.c + 45, dn], [L.d - 10, dn], [L.d + 40, up], [L.d + 340, nr], [end, nr]], (s) => s);
			/* ears: trail in the hops, beat like wings from the third one */
			const ears = (t, o) => { if (t < L.b) { const u = cl(t / L.a); return -70 + 34 * Math.sin(u * 3.1) + (t > L.a - 40 ? 60 * Math.sin((t - L.a + 40) / 130 * 1.5) : 0); } if (t < L.c) { const u = (t - L.b) / (L.c - L.b); return -48 - 52 * Math.sin(u * Math.PI * 4 + o); } if (t < L.d) return -118 + 40 * (t - L.c) / (L.d - L.c); const f = t < L.up ? 34 : t < L.off ? 40 : 30; return -52 - 56 * Math.sin((t - L.d) / f + o); };
			r.sm('rs-ca-ear1', (t) => rot(ears(t, 0).toFixed(1)), 330); r.sm('rs-ca-ear2', (t) => rot((ears(t, .5) + 14).toFixed(1)), 330);
			for (const [c, k] of [['rs-ca-leg1', 0], ['rs-ca-leg2', 8]]) r.tr(c, [[0, 52 - k], [230, 20], [L.a - 30, -22 + k], [L.a + 30, 0], [L.b, 0], [L.b + 50, 62 - k], [L.b + 330, 20], [L.c - 30, -24 + k], [L.c + 40, 0], [L.d, 0], [L.d + 60, 70 - k], [L.up - 200, 40], [L.up, 8 + k], [L.up + 250, 22 - k], [L.up + 500, 6 + k], [L.off, 20], [L.off + 200, 60 - k], [end, 64 - k]], rot);
			for (const [c, k] of [['rs-ca-arm1', 0], ['rs-ca-arm2', 10]]) r.tr(c, [[0, 40 - k], [230, -20], [L.a - 30, -46 + k], [L.a + 30, 0], [L.b, 0], [L.b + 60, 46 - k], [L.c - 60, -46 + k], [L.c + 40, 0], [L.d, 0], [L.d + 80, 50 - k], [L.up, -20 - k], [L.up + 160, -76 + k], [L.up + 320, -40 - k], [L.up + 480, -76 + k], [L.off, -30], [L.off + 200, -84 + k], [end, -88 + k]], rot);
			r.tr('rs-ca-head', [[0, 6], [L.a, -4], [L.a + 40, 12], [L.b, 0], [L.c, -4], [L.c + 50, 16], [L.d, 4], [L.d + 60, 22], [L.up, 8], [L.up + 60, 20], [L.up + 330, 22], [L.up + 430, -8], [L.off, -10], [end, 10]], rot);
			r.tr('rs-ca-look', [[0, 0, 0, 1], [L.up - 40, 0, 0, 1], [L.up + 40, 1, 4, .62], [L.up + 370, 1, 4, .62], [L.up + 420, 0, 0, 1], [end, 0, 0, 1]], (a, b, s) => mv(a, b, 0, s)); r.tr('rs-ca-open', [[0, 1], [L.up - 20, 1], [L.up + 50, 1.26], [L.up + 370, 1.18], [L.up + 420, 1], [end, 1]], sc);
			r.tr('rs-ca-brow', [[0, 0], [L.up - 20, 0], [L.up + 50, -7], [L.up + 380, -7], [L.up + 440, -2], [end, -2]], (a) => mv(0, a)); r.face([[0, 'open'], [L.a, 'shut'], [L.b, 'open'], [L.c, 'shut'], [L.d - 20, 'open'], [L.up + 420, 'joy'], [L.off + 60, 'open']]);
			pt.querySelectorAll('.rs-ca-p').forEach((e) => { const i = +e.dataset.i; if (i < 14) { const k = i % 2; r.fly(e, { i, x: (k ? x2 : x1) + (rnd(i, 3.3) - .5) * 60 * size, y: H - 12, a: -Math.PI / 2 + (rnd(i, 12.9) - .5) * 2.5, v: (60 + 90 * rnd(i, 78.2)) * size, fall: 90 * size, spin: (rnd(i, 5.1) - .5) * 700, s: size, life: 750, d: (k ? L.d : L.b) - 40 + 40 * rnd(i, 2.1), sway: 8 }); return; }
				const d = L.d + 120 + (i - 14) * 125, [px, py] = place(Math.min(d, end)); r.fly(e, { i, x: px - 30 * size, y: py - 60 * size, a: Math.PI * (.75 + .5 * rnd(i, 8.8)), v: (40 + 70 * rnd(i, 7.1)) * size, fall: (130 + 60 * rnd(i, 1.9)) * size, spin: (rnd(i, 5.1) - .5) * 300, s: size, life: 1200, d, sway: 26 * size }); });
			return r.out; };
		return { svg, stage, play, end: 3600 };
	})();

	/* ---------- Meadowhog ---------- */
	const hog = (() => {
		const F = '#eebb86', FD = '#d2935c', FL = '#fbdcb4', G1 = '#63c47f', G2 = '#3fa069', G3 = '#2a7a52', end = 3700, R = 68;
		const ring = (r0, len, w, from, to, n, cols) => Array.from({ length: n }, (_, i) => { const a = from + (to - from) * i / (n - 1), q = a * Math.PI / 180; return at((Math.cos(q) * r0).toFixed(1), (Math.sin(q) * r0).toFixed(1), (a + (i % 3 - 1) * 9).toFixed(1), leaf(len + (i * 5) % 9, w, cols[i % cols.length])); }).join('');
		const fl = (x, y, r, k, a = 0) => at(x, y, a, flower(r, k));
		const svg = (id = 'g') => wrap(id, 'Meadowhog, a hedgehog with a flowering meadow on its back', grad('f', FL, F, FD) + grad('m', G1, G2, G3), `<g class="rs-ca-rig">
<g class="rs-ca-hog">${g('rs-ca-f2', 46, -6, el(4, 2, 12, 7, FD))}${g('rs-ca-f4', -26, -6, el(4, 2, 12, 7, FD))}
<g class="rs-ca-back" ><g transform="translate(-8 -60)">${ring(44, 36, 9, 128, 334, 19, [G3, G2])}${ring(36, 32, 9, 134, 328, 14, [G1, G2, '#7fd394'])}<circle r="52" fill="url(@m)"/>${ring(16, 25, 7, 140, 330, 8, [G1, '#7fd394'])}
${fl(-34, -42, 15, 0)}${fl(4, -58, 17, 1, 20)}${fl(-58, -10, 13, 2)}${fl(-20, -14, 13, 3, 10)}${fl(20, -30, 12, 4)}${fl(-34, 18, 12, 1)}</g></g>
<path d="M70 -74m-13 0a13 13 0 1 0 26 0a13 13 0 1 0 -26 0" fill="${FL}"/><path d="M14 -84C40 -96 66 -84 80 -62C92 -56 112 -50 113 -40C113 -28 94 -20 76 -14C62 -2 30 0 0 0L-38 0C-58 -2 -62 -18 -56 -30C-38 -22 -14 -22 2 -34C16 -46 10 -68 14 -84Z" fill="url(@f)"/>
<g transform="translate(6 -38)">${[[10, -48, 196], [4, -30, 186], [0, -14, 170], [-12, 0, 150], [-30, 6, 135]].map(([x, y, a], i) => at(x, y, a, leaf(26, 8, i % 2 ? G1 : G2))).join('')}</g>
${el(26, -72, 12, 13, FD)}${el(27, -71, 7, 8, '#f79a86')}${el(46, -32, 11, 7, '#f79a86', 'opacity=".85"')}
<g class="rs-ca-smile">${line('M66 -23Q80 -14 95 -27', '#6b3d1f', 3.4)}</g>${el(111, -42, 8.5, 7.5, '#3a2430')}${el(108.500, -44.500, 2.6, 2, '#fff', 'opacity=".8"')}
${eye(76, -62, 11)}${eye(51, -56, 16)}<g class="rs-ca-brow">${line('M38 -77Q51 -84 64 -77', '#6b3d1f', 4)}${line('M70 -80Q78 -83 86 -76', '#6b3d1f', 3.4)}</g>
${g('rs-ca-f1', 30, -4, el(4, 2, 13, 7.5, F))}${g('rs-ca-f3', -42, -4, el(4, 2, 13, 7.5, F))}</g>
<g class="rs-ca-ball" opacity="0"><g transform="translate(0 -70)"><g class="rs-ca-roll">${ring(42, 32, 10, 0, 345, 24, [G3, G2])}${ring(32, 28, 9, 8, 350, 18, [G1, G2, '#7fd394'])}<circle r="44" fill="url(@m)"/>${ring(12, 24, 7, 0, 330, 10, [G1, '#7fd394'])}${[0, 1, 2, 3, 4, 5, 6].map((i) => fl((Math.cos(i * .9) * 42).toFixed(1), (Math.sin(i * .9) * 42).toFixed(1), 14 + i % 3, i)).join('')}<path d="M-12 12C-6 -8 14 -8 20 8C16 22 -6 24 -12 12Z" fill="${F}"/>${el(18, 6, 6, 5, '#3a2430')}</g></g></g></g>`);
		const stem = (i) => { const h = 34 + 46 * rnd(i, 6.1), b = (rnd(i, 2.7) - .5) * 26; return `<g class="rs-ca-f" data-i="${i}" opacity="0">${line(`M0 4Q${(b * .2).toFixed(1)} ${(-h * .5).toFixed(1)} ${b.toFixed(1)} ${(-h).toFixed(1)}`, i % 2 ? LEAFD : G2, 4.5)}${at((b * .3).toFixed(1), (-h * .35).toFixed(1), -28, leaf(20, 6, G1))}${at((b * .4).toFixed(1), (-h * .5).toFixed(1), -152, leaf(18, 6, G2))}<g transform="translate(${b.toFixed(1)} ${(-h).toFixed(1)})">${flower(13 + i % 4 * 2, i)}</g></g>`; };
		const N = 17, stage = () => Array.from({ length: N }, (_, i) => stem(i)).join('') + parts(26, (i) => i % 3 ? `<path d="M0 0C3 -11 17 -12 22 -2Q18 0 22 3C16 12 3 11 0 0Z" fill="${[CORAL, WHITE, GOLD, '#a78bea', PINK][i % 5]}"/>` : leaf(20, 6, i % 2 ? G1 : G2));
		const play = (host, pt, W, H, size) => { const r = rig(host, end), T = { stop: 1180, un: 1290, shake: 1880, calm: 2240, curl: 2620, go: 2700, out: 3300 }, sx = W * .6, x0 = -130 * size, gy = H - 2;
			const X = (t) => t <= T.stop ? x0 + (sx - x0) * (1 - Math.pow(1 - t / T.stop, 1.7)) : t <= T.go ? sx : sx + (W + 170 * size - sx) * Math.pow(cl((t - T.go) / (T.out - T.go)), 1.9);
			r.sm(host, (t) => `translate(${X(t).toFixed(1)}px,${(gy - (t < 1000 ? Math.abs(Math.sin(t / 118)) * 9 * (1 - t / 1000) : 0)).toFixed(1)}px) scale(${size})`, 150);
			r.sm('rs-ca-roll', (t) => rot(((X(t) - sx) / (R * size) * 57.3).toFixed(1)), 200); r.st('rs-ca-ball', [[0, 1], [T.un - 60, 0], [T.curl + 40, 1], [end, 1]]); r.st('rs-ca-hog', [[0, 0], [T.un - 60, 1], [T.curl + 40, 0], [end, 0]]);
			r.tr('rs-ca-rig', [[0, 1, 1], [T.stop - 40, 1, 1], [T.un - 60, .86, .9], [T.un + 60, 1.1, 1.12], [T.un + 180, .98, .97], [T.un + 280, 1, 1], [T.curl - 60, 1, 1], [T.curl + 30, .84, .86], [T.go, 1.08, 1.06], [T.go + 120, 1, 1], [end, 1, 1]], sc);
			r.sm('rs-ca-hog', (t) => { const d = t > T.un && t < T.shake ? Math.sin((t - T.un) / 105) * 7 * (1 - (t - T.un) / (T.shake - T.un) * .5) : 0, s = t > T.shake && t < T.calm ? Math.sin((t - T.shake) / 17) * 5 : 0; return `translate(${s.toFixed(1)}px,0) rotate(${d.toFixed(1)}deg)`; }, 370);
			r.sm('rs-ca-back', (t) => { const s = t > T.shake && t < T.calm + 60 ? Math.sin((t - T.shake) / 15) * 5 : 0; return `translate(${(-s).toFixed(1)}px,${(-Math.abs(s)).toFixed(1)}px)`; }, 370);
			r.sm('rs-ca-spin', (t) => rot((-t * .9).toFixed(0)), 60); r.face([[0, 'open'], [T.un - 60, 'diz'], [T.shake, 'shut'], [T.calm, 'joy']]);
			r.tr('rs-ca-brow', [[0, 0], [T.un, -6], [T.shake, -4], [T.shake + 30, 6], [T.calm, 6], [T.calm + 60, -3], [end, -3]], (a) => mv(0, a));
			/* flowers come up where it rolled, and go down once it has left */
			pt.querySelectorAll('.rs-ca-f').forEach((e) => { const i = +e.dataset.i, fx = W * (.03 + .93 * (i + .5) / N) + (rnd(i, 4.9) - .5) * 30; let t = 0; while (t < T.out && X(t) < fx + 34 * size) t += 10; const s = size * (.82 + .4 * rnd(i, 8.3)), p = (k) => `translate(${fx.toFixed(1)}px,${H}px) scale(${(s * k).toFixed(3)},${(s * k).toFixed(3)})`, D = 4200, L = 3500 + i * 22;
				const near = Math.abs(fx - sx) < 105 * size; r.out.push(e.animate([{ offset: 0, transform: p(0), opacity: 0 }, { offset: t / D, transform: p(0), opacity: near ? 0 : 1, easing: 'cubic-bezier(.2,.9,.3,1)' }, { offset: (t + 190) / D, transform: p(1.22) + ' rotate(7deg)', opacity: near ? 0 : 1 }, { offset: (t + 330) / D, transform: p(.94) + ' rotate(-4deg)', opacity: near ? 0 : 1 }, { offset: (t + 450) / D, transform: p(1), opacity: near ? 0 : 1 }, { offset: L / D, transform: p(1), opacity: near ? 0 : 1, easing: 'ease-in' }, { offset: Math.min(1, (L + 240) / D), transform: p(0), opacity: near ? 0 : 1 }, { offset: 1, transform: p(0), opacity: 0 }], { duration: D, fill: 'both' })); });
			pt.querySelectorAll('.rs-ca-p').forEach((e) => { const i = +e.dataset.i; r.fly(e, { i, x: sx + (-10 + (rnd(i, 3.7) - .5) * 80) * size, y: H - (70 + 40 * rnd(i, 6.6)) * size, a: -Math.PI / 2 + (rnd(i, 12.98) - .5) * 2.6, v: (110 + 170 * rnd(i, 78.2)) * size, fall: (120 + 90 * rnd(i, 2.9)) * size, spin: (rnd(i, 5.7) - .5) * 800, s: size, life: 1150 + 300 * rnd(i, 1.7), d: T.shake + 300 * rnd(i, 3.77), sway: 20 * size }); });
			return r.out; };
		return { svg, stage, play, end: 4200 };
	})();

	/* ---------- Rocket Snail ---------- */
	const snail = (() => {
		const Y = '#ffcf73', YD = '#eda944', YL = '#ffe6ae', TEAL = '#2fb3a1', TEALD = '#1d8a7d', end = 3000;
		const stalk = (x, y, r, c) => line(`M0 6C${x * .1} ${y * .4} ${x * .6} ${y * .6} ${x} ${y}`, c, 11) + `<circle cx="${x}" cy="${y - 4}" r="${r + 4}" fill="${c}"/>` + eye(x, y - 5, r);
		const svg = (id = 's') => wrap(id, 'Rocket Snail, the fastest snail in the world, in a helmet', grad('b', YL, Y, YD) + grad('s', '#ff9a86', CORAL, CORALD) + grad('h', '#74d8c6', TEAL, TEALD), `<g class="rs-ca-rig">
<g transform="translate(-60 -52)"><g class="rs-ca-fire" style="transform:scale(0)">${at(0, 0, 180, leaf(92, 20, CORAL))}${at(0, 0, 170, leaf(70, 13, '#ff9a5a'))}${at(0, 0, 189, leaf(66, 12, GOLD))}${at(0, 0, 180, leaf(46, 9, '#fff0b8'))}</g></g>
<g class="rs-ca-body"><path d="M-112 0C-92 -4 -72 -26 -30 -30C14 -34 38 -40 50 -66C58 -86 84 -92 100 -78C116 -62 110 -34 96 -14C88 -3 76 0 60 0Z" fill="url(@b)"/><path d="M-104 -1C-70 -10 20 -8 92 -9C86 -3 76 0 60 0L-104 0Z" fill="${YD}"/>${line('M58 -26Q74 -20 90 -28M54 -14Q72 -9 88 -15', YD, 3)}
${el(72, -50, 10, 6.5, '#f79a86', 'opacity=".95"')}<g class="rs-ca-smile">${line('M84 -46Q96 -38 105 -50', '#7a4a12', 3.4)}</g><g class="rs-ca-grit" opacity="0"><path d="M80 -50Q94 -44 107 -54L104 -42Q92 -35 82 -40Z" fill="${WHITE}" stroke="#7a4a12" stroke-width="2.600" stroke-linejoin="round"/>${line('M90 -47L91 -38M99 -49L99 -39', '#7a4a12', 2)}</g></g>
<g class="rs-ca-shell">${at(-62, -62, 180, `<path d="M-6 -17L16 -13V13L-6 17Z" fill="${TEALD}" stroke="${TEALD}" stroke-width="5" stroke-linejoin="round"/>${line('M12 -12V12', '#74d8c6', 4)}`)}${at(-46, -96, 208, leaf(44, 14, CREAMD, YD))}${at(-52, -34, 164, leaf(38, 12, CREAMD, YD))}
<circle cx="-14" cy="-68" r="53" fill="url(@s)"/><path d="M-56 -92C-44 -112 -22 -120 2 -115C-20 -112 -40 -104 -56 -92Z" fill="#ffc2b4"/><g transform="translate(-14 -68)"><g class="rs-ca-coil">${line('M2 2C6 -6 -6 -12 -12 -3C-19 10 -4 22 10 17C30 9 28 -20 6 -28C-22 -37 -46 -8 -36 18C-28 38 -4 44 16 39', CREAM, 8)}</g></g></g>
<g transform="translate(80 -78)"><g class="rs-ca-st2">${stalk(20, -46, 12, YD)}</g><g class="rs-ca-st1">${stalk(-10, -52, 15, Y)}</g></g>
<g transform="translate(80 -78)"><g class="rs-ca-helm"><path d="M-34 6C-36 -22 -16 -34 4 -32C24 -30 34 -14 32 4C12 12 -14 13 -34 6Z" fill="url(@h)"/><path d="M-6 -32C-2 -20 -2 -4 -5 10L9 9C12 -6 10 -20 6 -32Z" fill="${CREAM}"/><path d="M-26 -14C-22 -22 -16 -26 -10 -27C-16 -22 -20 -16 -22 -10Z" fill="#c9f1e9"/>${line('M-36 7C-14 14 14 13 34 5', TEALD, 7)}${line('M-30 9C-32 24 -26 38 -14 48', TEALD, 4)}</g></g></g>`);
		const stage = () => `<g class="rs-ca-rib" opacity="0"><path d="M0 -2C.06 -12 .8 -12 1 -5V4C.8 6 .06 8 0 -2Z" fill="${CORAL}" opacity=".85"/></g><g class="rs-ca-rib" opacity="0"><path d="M.01 -2C.08 -8 .8 -8 1 -3V2C.8 3 .08 4 .01 -2Z" fill="${GOLD}"/></g><g class="rs-ca-rib" opacity="0"><path d="M.02 -2C.1 -5 .8 -4 1 -2V1C.8 1 .1 1 .02 -2Z" fill="#fff6d6"/></g>` + parts(44, (i) => i < 10 ? `<circle r="${8 + i % 5 * 3}" fill="${i % 2 ? PINK : CREAM}"/>` : i % 3 ? spark(10 + i % 7 * 1.8, [GOLD, '#fff0b8', CORAL, '#74d8c6'][i % 4]) : star(7 + i % 4, 3.6, GOLD, 3));
		const play = (host, pt, W, H, size) => { const r = rig(host, end), T = { halt: 820, helm: 1000, set: 1260, zoom: 1700, gone: 1900 }, x1 = W * .3, gy = H - 3;
			const X = (t) => { if (t <= T.halt) { const u = t / T.halt; return x1 - 330 * size * (1 - u) + Math.sin(u * Math.PI * 6) * 7 * size; } if (t <= T.set) return x1; if (t <= T.zoom) return x1 - 44 * size * eIO((t - T.set) / 200) + Math.sin(t / 7) * 2.4 * cl((t - T.set) / 300); return x1 - 44 * size + (W + 620 * size - x1) * Math.pow(cl((t - T.zoom) / (T.gone - T.zoom)), 1.5); };
			r.sm(host, (t) => `translate(${X(t).toFixed(1)}px,${gy}px) scale(${size})`, 300);
			r.sm('rs-ca-rig', (t) => { if (t <= T.halt) { const s = Math.sin(t / T.halt * Math.PI * 6 + 1.2); return `scale(${(1 + .07 * s).toFixed(3)},${(1 - .05 * s).toFixed(3)})`; } if (t <= T.set) return 'scale(1,1)'; if (t <= T.zoom) { const u = eIO((t - T.set) / 220); return `skewX(${(12 * u).toFixed(1)}deg) scale(${(1 - .16 * u).toFixed(3)},${(1 + .02 * u).toFixed(3)})`; } const u = cl((t - T.zoom) / 70); return `skewX(${(12 - 34 * u).toFixed(1)}deg) scale(${(.84 + 1.5 * u).toFixed(3)},${(1.02 - .3 * u).toFixed(3)})`; }, 300);
			r.tr('rs-ca-helm', [[0, 0, -760, -30], [T.halt - 20, 0, -760, -30], [T.helm, 0, 5, 6], [T.helm + 70, 0, -12, -5], [T.helm + 150, 0, 0, 0], [end, 0, 0, 0]], (a, b, d) => mv(a, b, d), 'ease-in'); r.st('rs-ca-helm', [[0, 0], [T.halt - 20, 1], [end, 1]]);
			r.sm('rs-ca-st1', (t) => { const s = t < T.halt ? Math.sin(t / 95) * 9 : 0, hit = t > T.helm ? 24 * Math.exp(-(t - T.helm) / 90) * Math.cos((t - T.helm) / 26) : 0, b = t > T.set ? -30 * eIO((t - T.set) / 220) : 0; return rot((s + hit + b).toFixed(1)); }, 200); r.sm('rs-ca-st2', (t) => { const s = t < T.halt ? Math.sin(t / 95 + 1) * 9 : 0, hit = t > T.helm ? -22 * Math.exp(-(t - T.helm) / 90) * Math.cos((t - T.helm) / 26) : 0, b = t > T.set ? -26 * eIO((t - T.set) / 220) : 0; return rot((s + hit + b).toFixed(1)); }, 200);
			r.tr('rs-ca-look', [[0, 0, 0, 1], [T.halt - 60, 0, 0, 1], [T.halt + 40, -3, -5, 1], [T.helm - 20, -2, -6, .9], [T.helm + 120, 0, 0, 1], [T.set, 1, 0, 1], [T.set + 160, 2, 0, .74], [end, 2, 0, .74]], (a, b, s) => mv(a, b, 0, s)); r.face([[0, 'open'], [T.helm - 10, 'shut'], [T.helm + 130, 'open']]);
			r.st('rs-ca-smile', [[0, 1], [T.set, 0], [end, 0]]); r.st('rs-ca-grit', [[0, 0], [T.set, 1], [end, 1]]);
			r.sm('rs-ca-shell', (t) => t > T.set ? `translate(${(Math.sin(t / 6) * 2.2 * cl((t - T.set) / 300)).toFixed(1)}px,${(Math.cos(t / 7) * 1.8 * cl((t - T.set) / 300)).toFixed(1)}px)` : 'translate(0px,0px)', 300); r.sm('rs-ca-coil', (t) => rot((t > T.set ? 900 * eI((t - T.set) / (T.zoom - T.set)) + (t > T.zoom ? (t - T.zoom) * 2.4 : 0) : 0).toFixed(0)), 200);
			r.sm('rs-ca-fire', (t) => { const p = cl((t - T.set - 160) / 280); return t < T.set + 160 ? 'scale(0)' : `scale(${((t < T.zoom ? .75 * p : 1.7) * (1 + .22 * Math.sin(t / 11))).toFixed(2)},${((t < T.zoom ? .8 * p : 1.2) * (1 + .12 * Math.cos(t / 9))).toFixed(2)})`; }, 300);
			const rx = x1 - 150 * size, D = 3500; pt.querySelectorAll('.rs-ca-rib').forEach((e, k) => { const p = (a, b) => `translate(${rx}px,${gy - 34 * size * 0 - 14}px) scale(${a},${b})`; r.out.push(e.animate([{ offset: 0, transform: p(0, size * 1.5), opacity: 0 }, { offset: (T.zoom + 10) / D, transform: p(0, size * 1.5), opacity: 0 }, { offset: (T.zoom + 20) / D, transform: p(20, size * 1.5), opacity: 1 }, { offset: (T.gone - 10) / D, transform: p(W - rx + 40, size * 1.5), opacity: 1 }, { offset: (2250 + k * 260) / D, transform: p(W - rx + 40, size * .9), opacity: 1 }, { offset: (2700 + k * 330) / D, transform: p(W - rx + 40, 0), opacity: 0 }, { offset: 1, transform: p(W - rx + 40, 0), opacity: 0 }], { duration: D, fill: 'both' })); });
			pt.querySelectorAll('.rs-ca-p').forEach((e) => { const i = +e.dataset.i; if (i < 10) { r.fly(e, { i, x: x1 - (120 + 30 * rnd(i, 3.3)) * size, y: H - (18 + 40 * rnd(i, 7.1)) * size, a: Math.PI + (rnd(i, 5.5) - .3) * .9, v: (60 + 110 * rnd(i, 9.7)) * size, fall: -26 * size, s: size, life: 620, d: T.set + 260 + i * 42, shrink: -.5 }); return; }
				const u = (i - 10) / 33; r.fly(e, { i, x: rx + (W - rx) * u, y: H - (16 + 30 * rnd(i, 4.1)) * size, a: -Math.PI / 2 + (rnd(i, 6.6) - .5) * 1.3, v: (30 + 120 * rnd(i, 7.9)) * size, fall: 40 * size, spin: (rnd(i, 5.7) - .5) * 260, s: size, life: 900 + 600 * rnd(i, 1.3), d: T.zoom + 30 + 190 * u + 90 * rnd(i, 3.1), shrink: .6 }); });
			return r.out; };
		return { svg, stage, play, end: 3500 };
	})();
	return { mole, hare, hog, snail };
})();

/* ---------- Spirit Animals (his name for them; "celebrations" while designing): one crosses the screen when a task is done ----------
 * Drawn and approved on the canvas "Supertask Celebrations" (design/celebrations). The two modules above are those files with
 * their class names prefixed; edit them there and splice again. */
const RS_PARTY = [
	{ k: 'dragonfly', name: 'Dragonfly', sub: 'Sneezes petals. Comes when the last sub-task is done.', box: '-215 -200 350 260', fig: RS_DRAGON, stage: () => RS_DRAGON.petals(), end: RS_DRAGON.T.end + 900, y: (H) => H * .5 },
	{ k: 'mole', name: 'Star Mole', sub: 'Dazzled by its own nose.', box: '-180 -200 360 238', fig: RS_CREATURES.mole },
	{ k: 'hare', name: 'Earwing', sub: 'Flies with its ears.', box: '-160 -215 340 285', fig: RS_CREATURES.hare, y: (H) => H * .5 },
	{ k: 'hog', name: 'Meadowhog', sub: 'Leaves flowers behind.', box: '-115 -155 250 170', fig: RS_CREATURES.hog },
	{ k: 'snail', name: 'Rocket Snail', sub: 'The fastest in the world.', box: '-125 -165 260 180', fig: RS_CREATURES.snail },
];
const RS_PARTY_MODES = [['off', 'Off'], ['some', 'Now and Then'], ['all', 'Every Task']];
const RS_PARTY_ODDS = 3; /* Now and Then: one task in three, */
const RS_PARTY_DRY = 3; /* and never more than three in a row without one (nine ticks brought none in his first try) */

/* Which creature, if any. Pure: `roll` and `pick` are 0..1. kind: 'whole' = the last sub-task of a task, 'sub' = a sub-task
 * with others still open, 'task' = anything else. Now and Then keeps quiet on the way to the last sub-task: otherwise one
 * creature came for the third and the dragon right after it for the fourth (his find 2026-12-29). */
function rsPartyPick(mode, off, kind, dry, last, roll, pick) {
	const whole = kind === 'whole';
	if (mode !== 'some' && mode !== 'all') return null;
	const on = RS_PARTY.map((x) => x.k).filter((k) => (off || []).indexOf(k) < 0);
	if (!on.length) return null;
	if (whole && on.indexOf('dragonfly') >= 0) return 'dragonfly';
	if (mode === 'some' && (kind === 'sub' || (kind === 'task' && dry < RS_PARTY_DRY && roll >= 1 / RS_PARTY_ODDS))) return null;
	let pool = on.filter((k) => k !== 'dragonfly');
	if (!pool.length) return whole ? on[0] : null;
	if (pool.length > 1) pool = pool.filter((k) => k !== last);
	return pool[Math.min(pool.length - 1, Math.floor(pick * pool.length))];
}

class RsParty {
	constructor(p) { this.p = p; this.el = null; this.dry = 0; this.last = null; this.seen = new Map(); this.touched = 0; }
	start() {
		if (this.onInput) return;
		this.onInput = () => { this.touched = Date.now(); };
		window.addEventListener('pointerdown', this.onInput, { capture: true, passive: true });
		window.addEventListener('keydown', this.onInput, { capture: true, passive: true });
	}
	stop() {
		if (this.onInput) { window.removeEventListener('pointerdown', this.onInput, true); window.removeEventListener('keydown', this.onInput, true); }
		this.onInput = null;
		this.clear();
	}
	clear() {
		clearTimeout(this.timer);
		(this.anims || []).forEach((a) => { try { a.cancel(); } catch (e) {} });
		this.anims = null;
		if (this.el) this.el.remove();
		this.el = null;
	}

	/* What was ticked: { kind, up } for rsPartyPick, up = the parent task; null when the line is not loaded. Cancelled counts as resolved, as in the progress bar. Groups made by
	 * Supertask (Done and the others) are looked through in both directions. */
	kind(guid) {
		const st = this.p.time.state('L' + guid);
		if (!st || st.parent_unknown || !st.parent || st.parent.children_unknown) return null;
		let up = st.parent;
		while (up && up.type !== 'task' && this.p.binKeyOf(up)) up = up.parent;
		if (!up || up.type !== 'task') return { kind: 'task' };
		const open = (n) => (n.children || []).some((k) => k && !k.is_trashed && !k.is_deleted && !k.is_virtual && k.guid !== guid
			&& (k.type === 'task' ? !(k.props && (k.props.done === 8 || k.props.done === 9)) : !!this.p.binKeyOf(k) && open(k)));
		return { kind: open(up) ? 'sub' : 'whole', up: up.guid };
	}

	/* The same for a line whose page is not open (a row in Timer or in a search): read the page's lines. */
	async kindFromPage(ev) {
		const rec = await ev.getRecord(), pl = rec && await this.p.pageLines(rec.guid);
		if (!pl) return { kind: 'task' };
		const raw = (x) => { try { return x._getItem ? x._getItem() : null; } catch (e) { return null; } };
		const isBin = (w) => !!w && w.type !== 'task' && !!(w.mp && (w.mp.rs_sweep_bin || w.mp.rs_done_bin));
		const upOf = (w) => (w && w.pguid && pl.byG.has(w.pguid) ? raw(pl.byG.get(w.pguid)) : null);
		let up = upOf(raw(pl.byG.get(ev.lineItemGuid) || {}));
		while (isBin(up)) up = upOf(up);
		if (!up || up.type !== 'task') return { kind: 'task' };
		const kids = pl.all.map((x) => [x, raw(x)]).filter(([x, w]) => w && !rsGone(w) && x.guid !== ev.lineItemGuid);
		const open = (g) => kids.some(([x, w]) => w.pguid === g && (w.type === 'task' ? ['done', 'canceled'].indexOf(x.getTaskStatus()) < 0 : isBin(w) && open(x.guid)));
		return { kind: open(up.guid) ? 'sub' : 'whole', up: up.guid };
	}

	/* key: 'L' + line guid or 'R' + page guid. Only for a person's own tick on this device: a plugin or a sync writing Done
	 * has no key press or click just before it. */
	async done(key, ev) {
		if (this.p.partyMode === 'off') return;
		const now = Date.now(), was = this.seen.get(key) || 0;
		if (now - was < 4000 || now - this.touched > 3000 || document.hidden) return;
		if (this.seen.size > 200) this.seen.clear();
		this.seen.set(key, now);
		let it = { kind: 'task' };
		if (key[0] === 'L') {
			it = this.kind(key.slice(1));
			if (!it) { try { it = await this.kindFromPage(ev); } catch (e) { it = { kind: 'task' }; } }
			/* ticking the parent itself afterwards: its last sub-task was the celebration */
			if (it.kind === 'task' && key.slice(1) === this.feted) it.kind = 'sub';
			if (it.kind === 'whole') this.feted = it.up;
		}
		const k = rsPartyPick(this.p.partyMode, this.p.partyOff, it.kind, this.dry, this.last, Math.random(), Math.random());
		if (!k) { if (it.kind === 'task') this.dry++; return; }
		/* one at a time, but a finished parent takes over from whoever is on */
		if (this.el && it.kind !== 'whole') return;
		if (it.kind === 'task') this.dry = 0;
		this.show(k);
	}

	show(k) {
		const c = RS_PARTY.find((x) => x.k === k);
		if (!c) return;
		if (this.el) { /* the one on screen fades instead of being cut off */
			const old = this.el;
			this.el = null;
			clearTimeout(this.timer);
			this.anims = null;
			old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' });
			setTimeout(() => old.remove(), 260);
		}
		this.last = k;
		const W = window.innerWidth, H = window.innerHeight, size = Math.max(.62, Math.min(1.5, W / 1100));
		const el = document.createElement('div');
		el.className = 'rs-party';
		el.setAttribute('aria-hidden', 'true');
		el.innerHTML = '<svg class="rs-party-stage" width="' + W + '" height="' + H + '">' + (c.stage ? c.stage() : c.fig.stage()) + '</svg><div class="rs-party-host">' + c.fig.svg('rsp') + '</div>';
		document.body.appendChild(el);
		this.el = el;
		const host = el.lastChild;
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			host.style.transform = 'translate(' + W * .6 + 'px,' + (c.y ? c.y(H) : H - 2) + 'px) scale(' + size + ')';
			this.anims = [host.animate([{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 1, offset: .75 }, { opacity: 0 }], { duration: 2200, fill: 'both' })];
			this.timer = setTimeout(() => this.clear(), 2300);
			return;
		}
		this.anims = c.fig.play(host, el.firstChild, W, H, size);
		this.timer = setTimeout(() => this.clear(), (c.end || c.fig.end) + 100);
	}
}

class RsTime {
	constructor(p) {
		this.p = p;
		this.rows = new Map();      /* session guid -> session */
		this.wrote = new Map();     /* session guid -> when we last wrote it: a read right after a write is stale */
		this.clock = null;          /* {k, pg, n, j, nj, s, a, up, un} while it runs */
		this.projects = {};         /* guid -> 'p' (page) | 'c' (collection) */
		this.epoch = {};            /* key -> when a repeating task was last done */
		this.off = {};              /* page guid -> 1: no chip, though its collection is a project */
		this.journals = new Set();
		this.colls = new Map();     /* guid -> name */
		this.lit = new Map();       /* data-guid on screen -> {k, run} */
		this.heads = [];
		this.ready = false;
		this.q = Promise.resolve();
		this.last = Date.now();
		try { this.last = +localStorage.getItem(this.activeKey()) || Date.now(); } catch (e) {}
	}
	get data() { return this.p.data; }
	activeKey() { return 'rs:active:' + (this.p.rsWorkspace() || ''); }
	logKey() { return 'rs:timelog:' + (this.p.rsWorkspace() || ''); }

	/* ---------- start and stop ---------- */
	start() {
		if (this.on || this.p.dead) return;
		this.on = true;
		const add = () => { const s = document.createElement('style'); s.setAttribute('data-rs-time', '1'); document.head.appendChild(s); return s; };
		try { for (const s of document.querySelectorAll('style[data-rs-time]')) s.remove(); } catch (e) {}
		this.sheet = add(); this.hoverSheet = add();
		this.onPress = (e) => this.press(e);
		for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) window.addEventListener(t, this.onPress, true);
		this.onMove = (e) => this.hover(e);
		window.addEventListener('pointermove', this.onMove, { capture: true, passive: true });
		this.onAct = () => this.active();
		for (const t of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(t, this.onAct, { capture: true, passive: true });
		/* Timer's rows: decorated from here, as Reading, Habits and Storyroom do.
		 * The callback runs before the next paint, so a redrawn row never shows
		 * without its chip. */
		this.rowObs = new MutationObserver((muts) => {
			if (!this.ready) return;
			let head = false;
			for (const m of muts) for (const n of m.addedNodes) {
				head = head || !!(m.target.closest && m.target.closest('.panel-heading')) || (n.nodeType === 1 && !!n.querySelector('.panel-heading'));
				if (n.nodeType !== 1) continue;
				if (n.matches('.cal-lrow[data-guid]')) this.timerRow(n);
				else if (n.firstElementChild) for (const r of n.querySelectorAll('.cal-lrow[data-guid]')) this.timerRow(r);
			}
			if (head) this.titles();
		});
		this.rowObs.observe(document.body, { childList: true, subtree: true });
		try { this.createdH = this.p.events.on('record.created', (ev) => this.onRecord(ev), { collection: '*' }); } catch (e) {}
		/* A title's chip hangs on the PANEL, which stays when he goes to another
		 * page: without this the next page wears the last project's time. */
		this.navH = [];
		for (const n of ['panel.navigated', 'panel.closed']) { try { this.navH.push(this.p.events.on(n, () => this.titles())); } catch (e) {} }
		this.load().catch(() => {});
	}
	stop() {
		if (!this.on) return;
		this.on = false; this.ready = false;
		this.close(); this.closeAsk(); if (this.did) this.didEnd(true);
		clearInterval(this.timer); this.timer = null;
		clearTimeout(this.pend); this.pend = null;
		for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) window.removeEventListener(t, this.onPress, true);
		window.removeEventListener('pointermove', this.onMove, true);
		for (const t of ['pointerdown', 'keydown', 'wheel']) window.removeEventListener(t, this.onAct, true);
		try { if (this.createdH) this.p.events.off(this.createdH); } catch (e) {}
		for (const h of this.navH || []) { try { this.p.events.off(h); } catch (e) {} }
		this.navH = null;
		try { this.sheet.remove(); this.hoverSheet.remove(); } catch (e) {}
		try { this.rowObs.disconnect(); } catch (e) {}
		for (const c of document.querySelectorAll('.rs-tchip')) c.remove();
		try { if (this.sbi) this.sbi.remove(); } catch (e) {}
		this.sbi = null; this.lit.clear();
		this.say();
	}
	say() { try { window.dispatchEvent(new CustomEvent('rs-time-changed')); } catch (e) {} }

	/* A client lists its collections over its first seconds, so both are looked
	 * for again and again; a read never creates (golden rule 11). */
	async load() {
		for (let i = 0; this.on && !this.ready; i++) {
			await this.readColls();
			const c = await this.p.ruleStoreColl(false);
			const log = await this.findLog();
			if (c && log) {
				await this.readStore(c);
				await this.readLog(log);
				this.ready = true;
				if (this.p.timeLog !== this.logGuid) this.p.timeLog = this.logGuid;
				this.changed();
				return;
			}
			await tsbSleep(i < 10 ? 1500 : 30000);
		}
	}
	async readColls() {
		try {
			for (const c of (await Promise.resolve(this.data.getAllCollections())) || []) {
				const g = c.getGuid();
				this.colls.set(g, c.getName());
				if (c.isJournalPlugin && c.isJournalPlugin()) this.journals.add(g);
			}
		} catch (e) {}
	}
	async readStore(c) {
		let recs = [];
		try { recs = (await Promise.resolve(c.getAllRecords())) || []; } catch (e) {}
		const best = {};
		for (const r of recs) {
			let key = '';
			try { key = tsbKeyOf(r.getName() || ''); } catch (e) {}
			if (key !== RS_CLOCK_KEY && key !== RS_TIME_KEY) continue;
			let v = null;
			try { v = JSON.parse(this.p.ruleStoreText(r)); } catch (e) {}
			if (!v) continue;
			/* two devices made the same page: the one written last is the one in use */
			if (!best[key] || (v.at || 0) > (best[key].v.at || 0)) best[key] = { v, g: r.guid };
		}
		for (const key in best) { this.p.ruleRecs.set(key, best[key].g); this.take(key, best[key].v); }
	}
	take(key, v) {
		if (key === RS_CLOCK_KEY) { this.clock = v.c || null; if (!this.clock) this.closeAsk(); }
		else { this.projects = v.pj || {}; this.epoch = v.ep || {}; this.off = v.off || {}; }
	}
	put(key) {
		const v = key === RS_CLOCK_KEY ? { c: this.clock, at: Date.now() } : { pj: this.projects, ep: this.epoch, off: this.off, at: Date.now() };
		const raw = JSON.stringify(v);
		this.q = this.q.then(() => this.p.writeRulePage(key, raw)).catch(() => this.p.toast('Could not save the clock. Check your connection.'));
		return this.q;
	}

	/* ---------- the Time Log collection ---------- */
	isLog(c) {
		try {
			const cfg = c.getConfiguration() || {};
			return (cfg.custom && cfg.custom.rsTimeLog === true) || (cfg.name === RS_LOG.name && (cfg.fields || []).some((f) => f && f.id === RS_LOG.data.id));
		} catch (e) { return false; }
	}
	async findLog() {
		let all = [];
		try { all = (await Promise.resolve(this.data.getAllCollections())) || []; } catch (e) {}
		let mem = null;
		try { mem = localStorage.getItem(this.logKey()); } catch (e) {}
		const by = (g) => (g && all.find((c) => { try { return c.getGuid() === g; } catch (e) { return false; } })) || null;
		const c = by(this.p.timeLog) || by(mem) || all.find((x) => this.isLog(x)) || null;
		if (c) { this.logColl = c; this.logGuid = c.getGuid(); try { localStorage.setItem(this.logKey(), this.logGuid); } catch (e) {} }
		return c;
	}
	/* Made only when he turns Track Time on. The list is waited out first, and
	 * the shape is saved on fresh handles until it reads back (the first save on
	 * a new handle is overwritten by the default config). */
	async makeLog() {
		await this.p.ruleStoreColl(true);
		let c = await this.findLog();
		for (let i = 0; i < 5 && !c; i++) { await tsbSleep(1000); c = await this.findLog(); }
		if (c) return c;
		c = await Promise.resolve(this.data.createCollection());
		if (!c) return null;
		this.logColl = c;
		const guid = this.logGuid = c.getGuid();
		try { localStorage.setItem(this.logKey(), guid); } catch (e) {}
		for (let i = 0; i < 25; i++) {
			const cfg = c.getConfiguration() || {};
			if (cfg.custom && cfg.custom.rsTimeLog === true && cfg.name === RS_LOG.name && this.isShaped(cfg)) return c;
			this.shape(cfg);
			await Promise.resolve(c.saveConfiguration(cfg));
			await tsbSleep(200);
			c = this.logHandle() || c;
		}
		return null;
	}
	isShaped(cfg) { const ids = (cfg.fields || []).map((f) => f.id); return ['proj', 'when', 'time', 'note', 'data'].every((k) => ids.indexOf(RS_LOG[k].id) >= 0); }
	shape(cfg) {
		const show = [RS_LOG.proj.id, RS_LOG.when.id, RS_LOG.time.id, RS_LOG.note.id];
		cfg.name = RS_LOG.name; cfg.icon = RS_LOG.icon; cfg.item_name = 'Session';
		cfg.description = 'Time spent on tasks and pages, one row per session. Filled in by Supertask.';
		cfg.custom = Object.assign({}, cfg.custom || {}, { rsTimeLog: true });
		const keep = (cfg.fields || []).filter((f) => f && !['proj', 'when', 'time', 'note', 'data'].some((k) => RS_LOG[k].id === f.id));
		cfg.fields = keep.concat(['proj', 'when', 'time', 'note', 'data'].map((k) => Object.assign({ active: true, many: false, read_only: k === 'data' }, RS_LOG[k], k === 'proj' ? { choices: [] } : {})));
		cfg.page_field_ids = show;
		cfg.sidebar_record_sort_field_id = RS_LOG.when.id; cfg.sidebar_record_sort_dir = 'desc';
		cfg.views = [{ id: 'table', type: 'table', icon: 'ti-table', label: 'Sessions', description: '', read_only: false, shown: true,
			field_ids: ['title'].concat(show), sort_field_id: RS_LOG.when.id, sort_dir: 'desc', group_by_field_id: null }];
	}
	logHandle() { try { return this.logGuid ? this.data.getPluginByGuid(this.logGuid) : null; } catch (e) { return null; } }
	/* our field in the log: by id, or by its label in a log whose ids differ */
	prop(rec, k) { return rec.prop(RS_LOG[k].id) || rec.prop(RS_LOG[k].label); }

	async readLog(c) {
		let recs = [];
		try { recs = (await Promise.resolve(c.getAllRecords())) || []; } catch (e) {}
		const rows = new Map();
		for (const r of recs) { const x = this.parse(r); if (x) rows.set(r.guid, x); }
		for (const [g, x] of this.rows) if (this.wrote.has(g) && !rows.has(g)) rows.set(g, x);
		this.rows = rows;
	}
	parse(r) {
		const txt = (k) => { try { const v = this.prop(r, k); return (v && v.text && v.text()) || ''; } catch (e) { return ''; } };
		let d = {};
		try { d = JSON.parse(tsbUnpack(txt('data')) || '{}'); } catch (e) {}
		const x = { g: r.guid, k: d.k || 'X' + r.guid, pg: d.pg || null, nj: !!d.nj, o: d.o || 0, up: d.up || [], un: d.un || [], name: r.getName() || 'Untitled', note: txt('note'), s: 0, e: 0, ms: 0, day: 0, j: null };
		try { const dt = this.prop(r, 'when').datetime(); this.span(x, dt); } catch (e) {}
		if (!x.e) x.ms = rsDurParse(txt('time')) || 0;
		try { x.j = (this.prop(r, 'proj').selectedChoices() || [])[0] || null; } catch (e) {}
		return x.day ? x : null;
	}
	span(x, dt) {
		const p = dt && dt.getParts();
		if (!p || p.year === undefined) return;
		x.day = new Date(p.year, p.month, p.day).getTime();
		if (p.hours === undefined) return;
		x.s = dt.toDate().getTime();
		const re = dt.getRangeEnd(), q = re && re.getParts();
		if (q && q.hours !== undefined) { x.e = re.toDate().getTime(); x.ms = Math.max(0, x.e - x.s); }
	}

	/* a page changed: ours when it is in the log or is one of our two store pages */
	onRecord(ev) {
		if (!this.on || !ev || !ev.recordGuid) return false;
		const g = ev.recordGuid;
		if (ev.trashed === true && this.rows.has(g)) { this.rows.delete(g); this.changed(); return true; }
		let rec = null, pg = null;
		try { rec = this.data.getRecord(g); pg = rec && rec._getRow ? (rec._getRow() || {}).pguid : null; } catch (e) {}
		if (!pg) return false;
		if (pg === this.logGuid) {
			if (!this.ready) return true;
			const at = this.wrote.get(g);
			if (at && Date.now() - at < 15000) { this.later(g); return true; }
			/* he changed When by hand: Time follows it, on the device he did it on */
			const had = this.rows.get(g), x = this.parse(rec);
			if (x) this.rows.set(g, x); else this.rows.delete(g);
			if (x && x.e && had && had.ms !== x.ms && ev.source && ev.source.isLocal) { this.wrote.set(g, Date.now()); try { this.prop(rec, 'time').set(rsDur(x.ms)); } catch (e) {} }
			this.changed();
			return true;
		}
		if (pg === this.p.ruleStoreGuid) {
			let key = '';
			try { key = tsbKeyOf(rec.getName() || ''); } catch (e) {}
			if (key !== RS_CLOCK_KEY && key !== RS_TIME_KEY) return false;
			if (ev.source && ev.source.isLocal) return true;
			let v = null;
			try { v = JSON.parse(this.p.ruleStoreText(rec)); } catch (e) {}
			if (v) { this.p.ruleRecs.set(key, g); this.take(key, v); this.changed(); }
			return true;
		}
		return false;
	}
	/* read our own row once more when the read can be trusted again */
	later(g) {
		if (this.laterT) return;
		this.laterT = setTimeout(() => {
			this.laterT = null;
			if (!this.on) return;
			for (const [k, at] of this.wrote) {
				if (Date.now() - at < 15000) { this.later(k); continue; }
				this.wrote.delete(k);
				const rec = this.data.getRecord(k), x = rec && this.parse(rec);
				if (x && this.rows.has(k)) this.rows.set(k, x);
			}
			this.changed();
		}, 16000);
	}

	/* ---------- what a key is ---------- */
	state(k) { return k && k[0] === 'L' ? ((window.g_universe && window.g_universe.itemsByGuid) || {})[k.slice(1)] || null : null; }
	recOf(k) { try { return k && k[0] === 'R' ? this.data.getRecord(k.slice(1)) : null; } catch (e) { return null; } }
	collOf(rec) { try { return (rec._getRow() || {}).pguid || null; } catch (e) { return null; } }
	isJournal(rec) { return !rec || /^S-/.test(rec.guid || '') || this.journals.has(this.collOf(rec)); }
	lineText(st) {
		const out = [], ts = (st && st.text_segments) || [];
		for (let i = 0; i + 1 < ts.length; i += 2) {
			const ty = String(ts[i]), v = ts[i + 1];
			if (ty === 'datetime' || ty === 'hashtag') continue;
			if (ty === 'ref') { let n = v && v.title; if (!n) { try { n = this.data.getRecord((v && v.guid) || v).getName(); } catch (e) {} } out.push(n || ''); continue; }
			if (typeof v === 'string') out.push(v);
			else if (v && typeof v === 'object') out.push(v.title || v.text || '');
		}
		return out.join('').replace(/\s+/g, ' ').trim();
	}
	nameOf(k, fallback) {
		if (this.clock && this.clock.k === k && !fallback) fallback = this.clock.n;
		const st = this.state(k), rec = this.recOf(k);
		let n = '';
		try { n = st ? this.lineText(st) : rec ? rec.getName() : ''; } catch (e) {}
		if (n) return n;
		if (!fallback) for (const x of this.rows.values()) if (x.k === k) { fallback = x.name; break; }
		return fallback || 'Untitled';
	}
	/* The tasks above a line, nearest first, then its page and the pages that is
	 * a sub-page of. A journal day is where a line stands, not what it is part of. */
	parents(k, pg) {
		const up = [], un = [];
		const st = this.state(k);
		if (k[0] === 'L' && !st) return null;
		for (let n = st && st.parent, i = 0; n && i < 60; n = n.parent, i++) if (n.type === 'task') { up.push('L' + n.guid); un.push(this.lineText(n)); }
		let rec = k[0] === 'R' ? this.recOf(k) : null;
		if (k[0] === 'L') { rec = null; try { rec = pg ? this.data.getRecord(pg) : null; } catch (e) {} if (rec && !this.isJournal(rec)) { up.push('R' + rec.guid); un.push(rec.getName() || ''); } else rec = null; }
		for (let i = 0; rec && i < 10; i++) {
			let nx = null;
			try { nx = rec.prop('parent_page').linkedRecord(); } catch (e) {}
			if (!nx || up.indexOf('R' + nx.guid) >= 0 || 'R' + nx.guid === k) break;
			up.push('R' + nx.guid); un.push(nx.getName() || ''); rec = nx;
		}
		return { up, un };
	}

	/* ---------- projects ---------- */
	projName(g) {
		if (!g) return 'None';
		if (this.projects[g] === 'c' || this.colls.has(g)) return this.colls.get(g) || 'Collection';
		try { const r = this.data.getRecord(g); if (r) return r.getName() || 'Untitled'; } catch (e) {}
		return 'Project';
	}
	/* tracked pages this task belongs to: its page, a page it links to, a page
	 * its page links to in any property; then tracked collections */
	projectsFor(k, pg) {
		const pages = new Set(), colls = new Set();
		const page = (g) => { if (this.projects[g] === 'p') pages.add(g); };
		const viaRec = (rec) => {
			if (!rec) return;
			page(rec.guid);
			const c = this.collOf(rec);
			if (this.projects[c] === 'c') colls.add(c);
			for (const g in this.projects) {
				if (this.projects[g] !== 'p' || pages.has(g) || g === rec.guid) continue;
				if (this.linksTo(rec, g)) pages.add(g);
			}
		};
		const st = this.state(k);
		if (st) for (let n = st, i = 0; n && i < 60; n = n.parent, i++) {
			const ts = n.text_segments || [];
			for (let j = 0; j + 1 < ts.length; j += 2) if (String(ts[j]) === 'ref') page((ts[j + 1] && ts[j + 1].guid) || ts[j + 1]);
		}
		try { viaRec(k[0] === 'R' ? this.recOf(k) : pg ? this.data.getRecord(pg) : null); } catch (e) {}
		return pages.size ? [...pages] : [...colls];
	}
	linksTo(rec, g) {
		try {
			const cfg = this.data.getPluginByGuid(this.collOf(rec)).getConfiguration();
			for (const f of cfg.fields || []) {
				if (!f || f.type !== 'record' || f.active === false) continue;
				for (const r of rec.prop(f.id).linkedRecords() || []) if (r && r.guid === g) return true;
			}
		} catch (e) {}
		return false;
	}
	/* A project and those it is inside, nearest first: the pages it is a sub-page
	 * of and the collections they are in. A sub-project's time counts in each
	 * (his ruling 2026-12-28), once per total. */
	outers(g) {
		const out = [g], colls = [], seen = new Set([g]), add = (x, l) => { if (this.projects[x] && l.indexOf(x) < 0) l.push(x); };
		let rec = null;
		try { rec = this.projects[g] === 'c' ? null : this.data.getRecord(g); } catch (e) {}
		for (let i = 0; rec && i < 10; i++) {
			add(this.collOf(rec), colls);
			let nx = null;
			try { nx = rec.prop('parent_page').linkedRecord(); } catch (e) {}
			if (!nx || seen.has(nx.guid)) break;
			seen.add(nx.guid); add(nx.guid, out); rec = nx;
		}
		return out.concat(colls);
	}
	/* The nearest project of a session, the one on its row: chosen there, else the
	 * page or collection it was on when that is tracked. */
	projOf(x) {
		if (x.j) return x.j;
		if (x.nj) return null;
		const g = x.k[0] === 'R' ? x.k.slice(1) : x.pg;
		if (!g) return null;
		if (this.projects[g] === 'p') return g;
		let c = null;
		try { c = this.collOf(this.data.getRecord(g)); } catch (e) {}
		return this.projects[c] === 'c' ? c : null;
	}
	async option(g) {
		for (let i = 0; i < 15; i++) {
			const c = this.logHandle(), cfg = c && c.getConfiguration();
			const f = cfg && (cfg.fields || []).find((y) => y && (y.id === RS_LOG.proj.id || y.label === RS_LOG.proj.label));
			if (!f) return false;
			const name = this.projName(g), had = (f.choices || []).find((o) => o.id === g);
			if (had && had.label === name) return true;
			if (had) had.label = name;
			else (f.choices || (f.choices = [])).push({ id: g, label: name, color: String((f.choices.length * 3 + 2) % 15), icon: '', active: true });
			await Promise.resolve(c.saveConfiguration(cfg));
			await tsbSleep(200);
		}
		return false;
	}

	/* ---------- totals ---------- */
	/* every session, the running one last, each with live parents where known */
	sessions() {
		const out = [];
		/* whole minutes, as they are written: the rows then add up to every total */
		for (const x of this.rows.values()) { x.ms -= x.ms % RS_MIN; out.push(x); }
		const c = this.clock;
		if (c) out.push({ g: null, run: true, k: c.k, pg: c.pg, j: c.j || null, nj: c.nj, name: c.n, s: c.s, e: Date.now(), ms: Math.max(0, Date.now() - c.s), day: rsDay0(c.s), o: Date.now(), up: c.up || [], un: c.un || [], note: c.nt || '' });
		for (const x of out) {
			const p = x.k[0] === 'X' ? null : this.parents(x.k, x.pg);
			x.ups = p ? p.up : x.up; x.uns = p ? p.un : x.un;
		}
		return out;
	}
	calc() {
		const list = this.sessions();
		const now = [], ever = [], proj = new Map(), inside = new Map();
		for (const x of list) {
			ever.push({ k: x.k, ms: x.ms, up: x.ups });
			/* a repeating task counts from its last Done, itself and as a parent */
			const at = x.o || x.s;
			const fits = (k) => at > (this.epoch[k] || 0);
			const up = x.ups.filter(fits);
			if (fits(x.k)) now.push({ k: x.k, ms: x.ms, up });
			else if (up.length) now.push({ k: '-', ms: x.ms, up });
			const j = this.projOf(x);
			if (j && !inside.has(j)) inside.set(j, this.outers(j));
			x.in = j ? inside.get(j) : [];
			for (const g of x.in) proj.set(g, (proj.get(g) || 0) + x.ms);
		}
		this.tot = { now: rsTimeTotals(now), ever: rsTimeTotals(ever), proj, list };
		return this.tot;
	}
	running(k) { return !!(this.clock && this.clock.k === k); }
	since(x) { return (x.o || x.s) > (this.epoch[x.k] || 0); }

	/* ---------- the clock ---------- */
	/* {k, pg} for what Supertask's shortcuts act on (caret line, page row, Timer row) */
	target() {
		if (this.pv && this.pv.k) return { k: this.pv.k, pg: this.pv.pg };
		const t = this.p.dateTarget();
		if (!t || t.err) return t && t.err ? t : null;
		if (t.kind === 'record') return { k: 'R' + t.guid, pg: t.guid };
		if (t.kind !== 'line') return null;
		const st = this.state('L' + t.line.lineGuid);
		if (st && !this.lineText(st)) return null;
		return { k: 'L' + t.line.lineGuid, pg: t.line.pageGuid || (st && rsRguid(st)) || null };
	}
	async key() {
		if (!this.isReady()) return;
		const t = this.target();
		if (t && t.err) { this.p.toast(t.err); return; }
		if (!t) {
			if (this.clock) return this.pause();
			/* no task under the caret: the page that is open */
			const h = this.here();
			if (h && !h.err && h.kind === 'p') return this.toggle('R' + h.g, h.g);
			this.p.toast('Put the caret on a task first.');
			return;
		}
		return this.toggle(t.k, t.pg);
	}
	isReady() {
		if (this.ready) return true;
		this.p.toast('Time Log is still loading. Try again in a moment.');
		return false;
	}
	toggle(k, pg) { return this.running(k) ? this.pause() : this.begin(k, pg); }
	/* `c` as a finished row; under a minute is a slip and is not kept */
	bank(c, end) {
		if (!c || end - c.s < RS_MIN) return null;
		return this.add({ k: c.k, pg: c.pg, name: this.nameOf(c.k, c.n), j: this.projOf(c), nj: c.nj, s: c.s, e: end, up: c.up, un: c.un, note: c.nt || '' });
	}
	async begin(k, pg) {
		if (!this.isReady()) return;
		const now = Date.now(), prev = this.clock, saved = this.bank(prev, now);
		const p = this.parents(k, pg) || { up: [], un: [] };
		const c = this.clock = { k, pg: pg || null, n: this.nameOf(k, ' ').trim() || 'Untitled', j: null, nj: false, s: now, a: now, up: p.up, un: p.un };
		/* the project of the last session on it, else what it belongs to */
		let was = null;
		for (const x of this.rows.values()) if (x.k === k && (!was || x.s + x.day > was.s + was.day)) was = x;
		let ask = null;
		if (was && (was.nj || (was.j && this.projects[was.j]))) { c.j = was.j; c.nj = was.nj; }
		else { const l = this.projectsFor(k, pg); if (l.length === 1) c.j = l[0]; else if (l.length > 1) ask = l; }
		this.put(RS_CLOCK_KEY);
		if (this.off[k.slice(1)]) { delete this.off[k.slice(1)]; this.put(RS_TIME_KEY); }
		this.changed();
		const undo = () => { if (this.clock === c) { this.clock = prev || null; if (saved) this.drop(saved); this.put(RS_CLOCK_KEY); this.changed(); } };
		if (saved) this.askDid(saved, undo, false, 'Now timing ' + c.n + '.');
		else this.p.toast('Timing ' + c.n + '.', prev ? undo : null);
		if (ask) this.askProject(c, ask);
	}
	/* `quiet`: what follows asks for the rest itself */
	pause(end, word, quiet) {
		const c = this.clock;
		if (!c || !this.isReady()) return null;
		const saved = this.bank(c, end || Date.now());
		this.clock = null;
		this.put(RS_CLOCK_KEY);
		this.changed();
		const undo = () => { if (this.clock) return; this.clock = c; if (saved) this.drop(saved); this.put(RS_CLOCK_KEY); this.changed(); };
		if (saved && !quiet) this.askDid(saved, undo, !word && !this.pv);
		else if (!saved) this.p.toast((word ? word + ' ' : '') + ('Under a minute on ' + this.nameOf(c.k, c.n) + ', so nothing was saved.'), undo);
		return saved;
	}
	/* One line about what was done, for the report. The time is saved already:
	 * left alone, the box goes away. It takes the keyboard only when he stopped
	 * the clock himself, never when he ticks a task or starts another. */
	askDid(x, undo, focus, more) {
		if (this.did) this.didEnd(true);
		const el = this.did = document.createElement('div'), back = document.activeElement;
		el.className = 'rs-tp rs-tp-did';
		el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'What did you do?');
		el.innerHTML = '<div class="rs-tp-sum"><b>' + rsEsc(x.name) + '</b><span>' + rsDur(x.ms) + ' saved</span></div>'
			+ '<input type="text" class="rs-tp-in" autocomplete="off" aria-label="What did you do?" placeholder="What did you do?" value="' + rsEsc(x.note) + '">'
			+ '<div class="rs-tp-read"><span>' + (more ? rsEsc(more) : rsHM(x.s) + ' to ' + rsHM(x.e)) + '<button type="button" class="rs-tp-link" data-d="undo">Undo</button></span>' + (rsTouchUI() ? '<button type="button" class="rs-tp-link" data-d="save">Save</button>' : '<kbd>Enter saves it</kbd>') + '</div>';
		const sb = document.querySelector('.statusbar--status-bar'), sr = sb && sb.getBoundingClientRect();
		el.style.bottom = (window.innerHeight - (sr && sr.height ? sr.top : window.innerHeight) + 16) + 'px';
		document.body.appendChild(el);
		this.p.shieldKeys(el);
		const inp = el.querySelector('input');
		const done = this.didEnd = (save) => {
			if (this.did !== el) return;
			const t = inp.value.trim(), had = el.contains(document.activeElement);
			this.closeDid();
			if (save && t !== x.note && this.rows.has(x.g)) { x.note = t; this.q = this.q.then(() => { if (this.rows.has(x.g)) this.change(x); }).catch(() => {}); this.changed(); }
			if (had && back && back.isConnected && back.focus) back.focus({ preventScroll: true });
		};
		/* gone after a while unless he is in it; what is typed is never lost */
		const wait = () => { clearTimeout(this.didT); this.didT = setTimeout(() => { if (el.matches(':hover') || (inp.value.trim() !== x.note && document.activeElement === inp)) wait(); else done(true); }, 12000); };
		for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick']) el.addEventListener(t, (e) => { e.stopPropagation(); if (e.target !== inp) e.preventDefault(); });
		el.addEventListener('click', (e) => { e.stopPropagation(); const b = e.target.closest('[data-d]'), a = b && b.getAttribute('data-d'); if (a === 'save') done(true); else if (a === 'undo') { this.closeDid(); undo(); } });
		inp.addEventListener('input', wait);
		this.didKeys = (e) => {
			if (!el.contains(e.target) || (e.key !== 'Enter' && e.key !== 'Escape')) return;
			e.preventDefault(); e.stopPropagation();
			done(e.key === 'Enter');
		};
		window.addEventListener('keydown', this.didKeys, true);
		wait();
		if (focus && !rsTouchUI()) inp.focus({ preventScroll: true });
	}
	closeDid() {
		if (!this.did) return;
		clearTimeout(this.didT);
		window.removeEventListener('keydown', this.didKeys, true);
		this.did.remove(); this.did = null;
	}
	/* a task or page was marked done, on this device */
	onDone(k) { if (this.on && this.ready && this.p.timeStopDone !== false && this.running(k)) this.pause(null, 'Done.'); }
	/* a repeating task moved on to its next time, which starts from zero */
	onNext(k) {
		if (!this.on || !this.ready) return;
		if (this.running(k)) { this.bank(this.clock, Date.now()); this.clock.s = this.clock.a = Date.now() + 2; this.put(RS_CLOCK_KEY); }
		if (!this.sessions().some((x) => x.k === k || x.ups.indexOf(k) >= 0)) return;
		this.epoch[k] = Date.now() + 1;
		this.put(RS_TIME_KEY);
		this.changed();
	}
	askProject(c, list) {
		const el = this.anchorEl(c.k) || document.querySelector('.panel.focused-panel') || document.body;
		const items = list.map((g) => ({ v: g, label: this.projName(g), icon: this.projects[g] === 'c' ? 'ti-folder' : 'ti-file-text' })).concat([{ v: '-', label: 'No Project', icon: 'ti-x' }]);
		rsMenu(el, items, null, (g) => { if (this.clock !== c) return; c.j = g === '-' ? null : g; c.nj = g === '-'; this.put(RS_CLOCK_KEY); this.changed(); },
			{ search: false, width: 280, alignTo: el, controlRef: () => el });
	}

	/* ---------- sessions: add, change, remove ---------- */
	when(x) {
		const at = (ms) => { const d = new Date(ms); return DateTime.dateAndTime(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()); };
		if (!x.s) { const d = new Date(x.day); return DateTime.dateOnly(d.getFullYear(), d.getMonth(), d.getDate()).value(); }
		const a = at(x.s);
		a.setRangeEnd(at(x.e));
		return a.value();
	}
	add(v) {
		const x = { g: null, k: v.k, pg: v.pg || null, nj: !!v.nj, o: v.o || Date.now(), up: v.up || [], un: v.un || [], name: v.name || 'Untitled', note: v.note || '', s: v.s || 0, e: v.e || 0, ms: v.s ? v.e - v.s : v.ms, day: v.s ? rsDay0(v.s) : v.day, j: v.j || null };
		let g = null;
		try { g = this.logColl.createRecord(x.name); } catch (e) {}
		if (!g) { this.p.toast('Could not write to Time Log.'); return null; }
		x.g = g;
		this.rows.set(g, x); this.wrote.set(g, Date.now()); this.later(g);
		this.q = this.q.then(async () => {
			let rec = null;
			for (let i = 0; i < 40 && !rec; i++) { try { const r = this.data.getRecord(g); if (r && this.prop(r, 'when')) rec = r; } catch (e) {} if (!rec) await tsbSleep(50); }
			if (!rec) throw new Error('row');
			if (!this.rows.has(g)) return; /* undone meanwhile */
			this.prop(rec, 'when').set(this.when(x));
			this.prop(rec, 'time').set(rsDur(x.ms));
			if (x.note) this.prop(rec, 'note').set(x.note);
			this.prop(rec, 'data').set(tsbPack(JSON.stringify({ k: x.k, pg: x.pg, nj: x.nj || undefined, o: x.o, up: x.up, un: x.un })));
			if (x.j && await this.option(x.j)) this.prop(this.data.getRecord(g), 'proj').setChoice([x.j]);
			this.wrote.set(g, Date.now());
		}).catch(() => this.p.toast('Could not write to Time Log.'));
		return x;
	}
	change(x) {
		this.wrote.set(x.g, Date.now()); this.later(x.g);
		const rec = this.data.getRecord(x.g);
		if (!rec) { this.p.toast('That session is gone from Time Log.'); return; }
		this.prop(rec, 'when').set(this.when(x));
		this.prop(rec, 'time').set(rsDur(x.ms));
		if (this.prop(rec, 'note').text() !== x.note) this.prop(rec, 'note').set(x.note || '');
		this.changed();
	}
	/* to the trash, where he can take it back */
	drop(x) {
		this.rows.delete(x.g); this.wrote.delete(x.g);
		this.q = this.q.then(async () => {
			for (let i = 0; i < 40; i++) { const r = this.data.getRecord(x.g); if (r) { r.trash(); return; } await tsbSleep(50); }
		}).catch(() => {});
	}
	remove(x) {
		this.drop(x);
		this.changed();
		this.p.toast('Session of ' + rsDur(x.ms) + ' moved to the trash.', () => {
			/* the plugin API cannot take a page out of the trash (no untrash,
			 * checked 2026-12-28), so the session is written again as it was */
			this.add(x);
			this.changed();
		});
	}
	/* his choice in the box: every session of the task, and the clock when it runs */
	setProject(k, g) {
		const nj = !g;
		if (this.running(k)) { this.clock.j = g; this.clock.nj = nj; this.put(RS_CLOCK_KEY); }
		const list = [...this.rows.values()].filter((x) => x.k === k && (x.j !== g || x.nj !== nj));
		for (const x of list) { x.j = g; x.nj = nj; this.wrote.set(x.g, Date.now()); this.later(x.g); }
		this.changed();
		this.q = this.q.then(async () => {
			if (g && list.length) await this.option(g);
			for (const x of list) {
				const r = this.data.getRecord(x.g);
				if (!r) continue;
				this.prop(r, 'proj').setChoice(g ? [g] : []);
				this.prop(r, 'data').set(tsbPack(JSON.stringify({ k: x.k, pg: x.pg, nj: nj || undefined, o: x.o, up: x.up, un: x.un })));
				await tsbSleep(30);
			}
		}).catch(() => {});
	}

	/* ---------- Track as Project ---------- */
	/* what the active panel shows: {g, kind, name}, a page or a collection */
	here(panel) {
		const p = panel || this.p.ui.getActivePanel();
		if (!p) return null;
		let r = null, c = null;
		try { r = p.getActiveRecord && p.getActiveRecord(); } catch (e) {}
		if (r && r.guid) return this.isJournal(r) ? { err: 'A journal day cannot be a project.' } : { g: r.guid, kind: 'p', name: r.getName() || 'Untitled' };
		try { c = p.getActiveCollection && p.getActiveCollection(); } catch (e) {}
		if (c) { const g = c.getGuid(); if (g === this.logGuid || this.journals.has(g)) return { err: 'This collection cannot be a project.' }; return { g, kind: 'c', name: c.getName() || 'Collection' }; }
		return null;
	}
	async track() {
		if (!this.isReady()) return;
		const h = this.here();
		if (!h || h.err) { this.p.toast((h && h.err) || 'Open the page or collection first.'); return; }
		if (h.kind === 'c') this.colls.set(h.g, h.name);
		if (this.projects[h.g]) { this.untrack(h.g); return; }
		this.projects[h.g] = h.kind; delete this.off[h.g];
		this.put(RS_TIME_KEY);
		this.changed();
		this.p.toast('Tracking time on ' + h.name + ' as a project.');
		/* sessions already there get the project on their row too, those of a project it is inside as well */
		const out = this.outers(h.g), list = [...this.rows.values()].filter((x) => !x.nj && (x.j ? out.indexOf(x.j) > 0 && (x.pg === h.g || x.k === 'R' + h.g) : this.projOf(x) === h.g));
		for (const x of list) { x.j = h.g; this.wrote.set(x.g, Date.now()); }
		if (list.length) this.changed();
		if (list.length) this.q = this.q.then(async () => {
			await this.option(h.g);
			for (const x of list) { const r = this.data.getRecord(x.g); if (!r) continue; this.wrote.set(x.g, Date.now()); this.prop(r, 'proj').setChoice([h.g]); await tsbSleep(30); }
			this.later(list[0].g);
		}).catch(() => {});
	}
	untrack(g) {
		const kind = this.projects[g], set = (on) => { if (on) this.projects[g] = kind; else delete this.projects[g]; this.put(RS_TIME_KEY); this.changed(); };
		const name = this.projName(g);
		set(false);
		this.p.toast(name + ' is no longer tracked as a project. Its sessions stay in Time Log.', () => set(true));
	}
	/* Remove Time: the sessions of a task or page go to the trash, with those
	 * under it when `all`, and a page in a tracked collection loses its chip */
	under(k, all) { return [...this.rows.values()].filter((x) => x.k === k || (all && x.ups && x.ups.indexOf(k) >= 0)); }
	clear(k, all) {
		const list = this.under(k, all), g = k.slice(1), c = this.clock, name = this.nameOf(k);
		const mine = c && (c.k === k || (all && ((this.tot.list.find((x) => x.run) || {}).ups || []).indexOf(k) >= 0));
		const hide = k[0] === 'R' && !this.off[g] && this.tracked(g) && (all || !this.under(k, true).some((x) => x.k !== k));
		if (mine) { this.clock = null; this.put(RS_CLOCK_KEY); }
		if (hide) { this.off[g] = 1; this.put(RS_TIME_KEY); }
		for (const x of list) this.drop(x);
		this.close();
		this.changed();
		this.p.toast(list.length ? (list.length === 1 ? '1 session' : list.length + ' sessions') + ' on ' + name + ' moved to the trash.' : 'Time removed from ' + name + '.', () => {
			if (mine && !this.clock) { this.clock = c; this.put(RS_CLOCK_KEY); }
			if (hide) { delete this.off[g]; this.put(RS_TIME_KEY); }
			for (const x of list) this.add(x);
			this.changed();
		});
	}

	/* ---------- drawing ---------- */
	changed() {
		if (!this.on) return;
		if (this.clock && !this.timer) this.timer = setInterval(() => this.tick(), 1000);
		if (!this.clock && this.timer) { clearInterval(this.timer); this.timer = null; }
		this.refresh();
		this.bar();
		if (this.pv) this.render();
		this.say();
	}
	tick() {
		if (!this.clock || !this.on) return;
		this.bar();
		const m = Math.floor((Date.now() - this.clock.s) / RS_MIN);
		if (m !== this.min) { this.min = m; this.refresh(); this.say(); if (this.pv) this.live(true); }
		else if (this.pv) this.live();
		if (!document.hidden) this.maybeAsk();
	}
	paint() {
		const el = document.createElement('span');
		el.style.cssText = 'position:absolute;visibility:hidden';
		document.body.appendChild(el);
		const c = (v) => { el.style.color = ''; el.style.color = v; return getComputedStyle(el).color; };
		const t = 'var(--text-color)', a = 'var(--rs-acc)';
		this.ink = { off: c('color-mix(in srgb,' + t + ' 66%,transparent)'), hi: c(t), run: c(a) };
		el.remove();
	}
	img(name, color) { return "url(\"data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + RS_SVG[name] + '</svg>') + "\")"; }
	/* which rows on screen show which key, embeds and search rows included */
	surfaces() {
		const by = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const has = (k) => this.tot.now.all.has(k) || this.running(k);
		const out = [];
		const line = (dom, st) => {
			const ref = st.props && st.props.itemref;
			if (ref) { if (has('L' + ref)) out.push([dom, 'L' + ref, by[ref] ? rsRguid(by[ref]) : null]); return; }
			if (has('L' + dom)) out.push([dom, 'L' + dom, rsRguid(st)]);
		};
		for (const g in by) { const st = by[g]; if (st && !st.is_trashed && !st.is_deleted) line(g, st); }
		try {
			for (const lv of window.g_universe.listviews || []) for (const c of lv.containers || []) {
				const m = c.items_by_guid || {};
				for (const vg in m) { const st = m[vg] && m[vg].state; if (st && st.is_virtual) line(vg, st); }
			}
		} catch (e) {}
		for (const t of this.p.pcTargets()) { const k = 'R' + t.recGuid; if ((this.shown(k) || this.running(k)) && !this.isJournal(this.recOf(k))) out.push([t.domGuid, k, t.recGuid]); }
		return out;
	}
	/* what a chip says: a project's own sum, else this time's total */
	total(k) {
		const g = k.slice(1);
		if (k[0] === 'R' && this.projects[g]) return this.tot.proj.get(g) || 0;
		return this.tot.now.all.get(k) || 0;
	}
	/* a page that is a project, or is in a collection that is one */
	tracked(g) {
		if (this.projects[g]) return true;
		if (this.off[g]) return false;
		try { return this.projects[this.collOf(this.data.getRecord(g))] === 'c'; } catch (e) { return false; }
	}
	/* a page shows a total when it is a project or a task itself; a page of notes
	 * with a timed line on it does not */
	shown(k) {
		const g = k.slice(1);
		if (!this.total(k)) return false;
		if (k[0] === 'R' && this.off[g] && !this.projects[g]) return false;
		if (k[0] !== 'R' || this.tracked(g) || this.tot.ever.own.has(k)) return true;
		try { return !!this.p.pcState(g); } catch (e) { return false; }
	}
	/* a panel shows something else: right away, and once more when it has settled */
	titles() { if (!this.ready) return; this.refresh(); this.schedule(); }
	schedule() { if (this.on && !this.pend) this.pend = setTimeout(() => { this.pend = null; if (this.on) this.refresh(); }, 60); }
	refresh() {
		if (!this.on || !this.ready || this.p.dead) return;
		this.calc();
		if (!this.ink) this.paint();
		this.lit.clear();
		const off = [], run = [];
		let css = '';
		const say = (sel, k, big) => {
			const r = this.running(k);
			(r ? run : off).push(sel);
			css += sel + '{content:' + JSON.stringify(rsDur(this.total(k))) + '}\n';
			return r;
		};
		for (const [dom, k, pg] of this.surfaces()) {
			const sel = '.listitem[data-guid="' + dom + '"] > .line-div > span:last-child::after';
			this.lit.set(dom, { k, pg, run: say(sel, k), sel });
		}
		/* the page's title, and a tracked collection's */
		this.heads = [];
		const big = [], head = [], light = document.documentElement.classList.contains('is-light');
		try {
			for (const p of this.p.ui.getPanels() || []) {
				const h = this.here(p);
				if (!h || h.err) continue;
				const k = (h.kind === 'c' ? 'C' : 'R') + h.g;
				/* a project's title has its chip from the start, "0m": that is where its clock is started */
				if (!this.tracked(h.g) && (h.kind === 'c' || (!this.shown(k) && !this.running(k)))) continue;
				const el = p.getElement().closest('.panel').querySelector('.panel-heading[data-cid]');
				if (!el) continue;
				const sel = '.panel-heading[data-cid="' + el.getAttribute('data-cid') + '"] h1.title.id--h1:not(:empty)::after'; /* empty: the next page is still loading */
				big.push(sel);
				/* a light theme's soft ink drowns in a banner: the title's own colour there */
				if (light && !this.running(k)) head.push([sel, getComputedStyle(el.querySelector('h1.title') || el).color]);
				if (h.kind === 'c') { off.push(sel); css += sel + '{content:' + JSON.stringify(rsDur(this.tot.proj.get(h.g) || 0)) + '}\n'; } else say(sel, k);
				this.heads.push({ cid: el.getAttribute('data-cid'), k, pg: h.g, sel, run: this.running(k) });
			}
		} catch (e) {}
		const look = (list, color, bg, icon) => list.length ? list.join(',\n') + '{display:inline-block;box-sizing:border-box;margin-left:8px;padding:0 6px 0 20px;height:20px;line-height:20px;border-radius:var(--radius-normal,3px);vertical-align:middle;position:relative;top:-1px;'
			+ 'font-size:12px;font-weight:400;font-style:normal;letter-spacing:0;text-decoration:none;white-space:nowrap;font-variant-numeric:tabular-nums;color:' + color + ';background:' + this.img(icon, color) + ' 5px 50% / 12px 12px no-repeat ' + bg + '}\n' : '';
		css = look(off, this.ink.off, 'color-mix(in srgb,var(--text-color) 8%,transparent)', 'watch')
			+ look(run, this.ink.run, 'color-mix(in srgb,' + this.ink.run + ' 15%,transparent)', 'pause')
			+ head.map(([sel, c]) => look([sel], c, 'color-mix(in srgb,' + c + ' 10%,transparent)', 'watch')).join('')
			+ (big.length ? big.join(',\n') + '{height:24px;line-height:24px;font-size:13px;margin-left:12px;padding:0 8px 0 26px;top:-2px;background-size:14px 14px;background-position:7px 50%}\n' : '') + css;
		if (this.sheet.textContent !== css) this.sheet.textContent = css;
		for (const r of document.querySelectorAll('.cal-lrow[data-guid]')) this.timerRow(r);
	}
	/* {ms, text, running} for a key, or null when it has nothing to show */
	face(k) {
		if (!this.on || !this.ready || !this.tot) return null;
		const run = this.running(k);
		return run || this.shown(k) ? { ms: this.total(k), text: rsDur(this.total(k)), running: run } : null;
	}
	/* the chip in a Timer row, first in its right-hand slot, before the date */
	timerRow(r) {
		const lm = !r.classList.contains('is-kid') && r.querySelector('.cal-lm');
		if (!lm) return;
		const k = (r.classList.contains('is-todo') ? 'L' : 'R') + r.getAttribute('data-guid'), f = this.face(k);
		let c = lm.querySelector('.rs-tchip');
		if (!f) { if (c) c.remove(); return; }
		const sig = k + f.text + f.running;
		if (c && c.getAttribute('data-sig') === sig) return;
		if (!c) { c = document.createElement('span'); lm.insertBefore(c, lm.firstChild); }
		c.className = 'rs-tchip' + (f.running ? ' is-run' : '');
		c.setAttribute('data-sig', sig); c.setAttribute('data-k', k);
		c.innerHTML = '<span class="rs-tchip-go ti ' + (f.running ? 'ti-player-pause' : 'ti-stopwatch') + '"></span>' + (f.running ? '' : '<span class="rs-tchip-go is-play ti ti-player-play"></span>') + '<span class="rs-tchip-tm">' + f.text + '</span>';
	}
	/* the page a line is on: from the line when it is loaded, else from its sessions */
	pageOf(k) {
		if (k[0] === 'R') return k.slice(1);
		if (this.running(k)) return this.clock.pg;
		const st = this.state(k);
		if (st) return rsRguid(st);
		for (const x of this.rows.values()) if (x.k === k) return x.pg;
		return null;
	}
	/* the drawn box of a chip: it ends the last text rect of its span or title */
	box(el, big) {
		const cs = getComputedStyle(el, '::after');
		if (!cs.content || cs.content === 'none') return null;
		const w = parseFloat(cs.width) || 0, h = parseFloat(cs.height) || 20;
		const rs = [...el.getClientRects()], r = rs[rs.length - 1];
		if (!r) return null;
		if (!big) return { left: r.right - w, right: r.right, top: r.top - 4, bottom: r.bottom + 4, go: 20 };
		/* a title is a block: measure where its text ends */
		const g = document.createRange(); g.selectNodeContents(el);
		const ts = [...g.getClientRects()], t = ts[ts.length - 1];
		if (!t) return null;
		let left = t.right + 12, top = t.top, bottom = t.bottom;
		if (left + w > r.right + 1) { left = r.left; top = t.bottom; bottom = r.bottom; }
		return { left, right: left + w, top, bottom, go: 26 };
	}
	hit(e) {
		const t = e.target;
		if (!t || !t.closest || (!this.lit.size && !this.heads.length)) return null;
		let info = null, el = null, big = false;
		const row = t.closest('.listitem[data-guid]');
		if (row) { info = this.lit.get(row.getAttribute('data-guid')); el = info && row.querySelector(':scope > .line-div > span:last-child'); }
		else {
			const h = t.closest('h1.title.id--h1'), ph = h && h.closest('.panel-heading[data-cid]');
			info = ph && this.heads.find((x) => x.cid === ph.getAttribute('data-cid')); el = h; big = true;
		}
		if (!info || !el) return null;
		const b = this.box(el, big);
		if (!b || e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) return null;
		return { info, rect: b, half: e.clientX < b.left + b.go ? 'go' : 'tm' };
	}
	hover(e) {
		if (e.pointerType === 'touch') return;
		const h = this.hit(e);
		const id = h ? h.info.sel + h.half + h.info.run : '';
		if (id === this.hov) return;
		this.hov = id;
		let css = '';
		if (h) {
			const run = h.info.run, ink = run ? this.ink.run : this.ink.hi, big = h.info.sel.indexOf('panel-heading') >= 0;
			const lift = run ? 'color-mix(in srgb,' + this.ink.run + ' 12%,transparent)' : 'color-mix(in srgb,var(--text-color) 10%,transparent)';
			const at = big ? '7px 50% / 14px 14px' : '5px 50% / 12px 12px', w = h.rect.go + 'px';
			const base = run ? 'color-mix(in srgb,' + this.ink.run + ' 15%,transparent)' : 'color-mix(in srgb,var(--text-color) 8%,transparent)';
			/* a collection has no clock of its own: all of its chip opens the box */
			const go = h.half === 'go' && h.info.k[0] !== 'C';
			css = h.info.sel.replace('::after', '') + '{cursor:pointer}\n' + h.info.sel + '{' + (go
				? 'background:' + this.img(run ? 'pause' : 'play', ink) + ' ' + at + ' no-repeat,linear-gradient(90deg,' + lift + ' ' + w + ',transparent ' + w + ') ' + base
				: 'color:' + ink) + '}';
		}
		this.hoverSheet.textContent = css;
	}
	/* The whole press is ours, or Thymer puts the caret there (or opens the
	 * title for editing); the click acts, so a scroll that starts on a chip on
	 * the phone does nothing. */
	press(e) {
		if (e.button || !this.ready) return;
		const c = e.target && e.target.closest && e.target.closest('.rs-tchip');
		const k0 = c && c.getAttribute('data-k'), cr = c && c.getBoundingClientRect();
		const h = c ? { info: { k: k0, pg: this.pageOf(k0) }, half: e.target.closest('.rs-tchip-go') ? 'go' : 'tm', rect: { left: cr.left, right: cr.right, top: cr.top, bottom: cr.bottom } } : this.hit(e);
		if (!h) return;
		e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
		if (e.type === 'pointerdown' && this.pv) { this.again = this.pv.k === h.info.k || this.pv.j === h.info.pg; this.close(); }
		if (e.type !== 'click') return;
		const again = this.again; this.again = false;
		const { k, pg } = h.info;
		if (h.half === 'go' && k[0] !== 'C') { this.toggle(k, pg); return; }
		if (again) return; /* a second press on the time closes the box */
		this.open(k, pg, h.rect);
	}
	anchorEl(k) {
		for (const [g, i] of this.lit) if (i.k === k) for (const el of document.querySelectorAll('.listitem[data-guid="' + g + '"]')) if (el.offsetParent) return el;
		for (const el of document.querySelectorAll('.cal-lrow[data-guid="' + k.slice(1) + '"]')) if (el.offsetParent) return el;
		return null;
	}

	/* the clock in the status bar: nothing there unless it runs */
	bar() {
		const c = this.clock;
		if (!c || !this.ready) { if (this.sbi) { try { this.sbi.remove(); } catch (e) {} this.sbi = null; } return; }
		let el = this.sbi && this.sbi.getElement();
		if (!el || !el.isConnected) {
			try { if (this.sbi) this.sbi.remove(); } catch (e) {}
			try { this.sbi = this.p.ui.addStatusBarItem({ label: '', tooltip: '', onClick: () => {} }); el = this.sbi.getElement(); } catch (e) { return; }
			if (!el) return;
			el.classList.add('rs-tbar');
			el.innerHTML = '<button type="button" class="rs-tbar-go ti ti-player-pause" aria-label="Pause clock"></button><button type="button" class="rs-tbar-nm"><b></b><span></span></button>';
			el.addEventListener('click', (e) => {
				e.stopPropagation();
				if (!this.clock) return;
				if (e.target.closest('.rs-tbar-go')) { this.pause(); return; }
				if (this.barShut && Date.now() - this.barShut < 400) return;
				const r = el.getBoundingClientRect();
				this.open(this.clock.k, this.clock.pg, { left: r.left, right: r.right, top: r.top, bottom: r.bottom, up: true });
			}, true);
		}
		const b = el.querySelector('b'), s = el.querySelector('.rs-tbar-nm span');
		const t = rsDurClock(Date.now() - c.s), n = this.nameOf(c.k, c.n);
		if (b.textContent !== t) b.textContent = t;
		if (s.textContent !== n) s.textContent = n;
	}

	/* ---------- the box ---------- */
	open(k, pg, rect) {
		if (!this.isReady()) return;
		this.close();
		this.p.refreshMenuColors();
		const g = k.slice(1), all = k === '*', proj = all || k[0] === 'C' || !!this.projects[g];
		this.pv = { k: all || k[0] === 'C' ? null : k, pg, j: all ? '*' : proj ? g : null, every: false, edit: null, text: '', rect, back: document.activeElement };
		if (proj) this.aim(this.pv.j);
		const el = this.el = document.createElement('div');
		el.className = 'rs-tp' + (rsTouchUI() ? ' is-sheet' : '') + (proj ? ' is-center' : '');
		el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', proj ? 'Time report' : 'Time spent'); el.tabIndex = -1;
		document.body.appendChild(el);
		this.p.shieldKeys(el);
		el.addEventListener('mousedown', (e) => { e.stopPropagation(); if (!e.target.closest('input,textarea')) e.preventDefault(); });
		for (const t of ['pointerup', 'mouseup', 'dblclick']) el.addEventListener(t, (e) => e.stopPropagation());
		el.addEventListener('click', (e) => { e.stopPropagation(); const b = e.target.closest('[data-t]'); if (b) this.act(b.getAttribute('data-t'), b); });
		el.addEventListener('input', (e) => this.typed(e.target));
		this.outside = (e) => {
			if (el.contains(e.target) || (rsM.el && rsM.el.contains(e.target)) || (e.target.closest && e.target.closest('.rs-minical, .id--toaster-area'))) return; /* the toast's Undo too */
			if (this.sbi && this.sbi.getElement() && this.sbi.getElement().contains(e.target)) this.barShut = Date.now();
			this.close();
		};
		setTimeout(() => { if (this.pv) document.addEventListener('pointerdown', this.outside, true); }, 0);
		this.keys = (e) => {
			if (rsM.el) return;
			if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (this.pv.edit) { this.pv.edit = null; this.render(); } else this.close(true); return; }
			if (!el.contains(e.target)) return;
			if (e.key === 'Enter' && (e.target.tagName === 'INPUT' || (e.target.tagName === 'TEXTAREA' && (e.metaKey || e.ctrlKey)))) { e.preventDefault(); e.stopPropagation(); this.act(this.pv.edit ? 'save' : 'add'); }
		};
		window.addEventListener('keydown', this.keys, true);
		this.render();
		this.place();
		if (!rsTouchUI()) (el.querySelector('.rs-tp-add') || el).focus({ preventScroll: true });
	}
	close(refocus) {
		if (!this.pv) return;
		const back = this.pv.back;
		this.pv = null;
		document.removeEventListener('pointerdown', this.outside, true);
		window.removeEventListener('keydown', this.keys, true);
		rsCloseMenu();
		document.querySelectorAll('.rs-minical').forEach((m) => m.remove());
		if (this.el) this.el.remove();
		this.el = null;
		if (refocus && back && back.isConnected && back.focus) back.focus({ preventScroll: true });
	}
	place() {
		const el = this.el, a = this.pv.rect;
		if (this.pv.j || el.classList.contains('is-sheet')) return;
		const sb = document.querySelector('.statusbar--status-bar'), sr = sb && sb.getBoundingClientRect();
		const floor = (sr && sr.height ? sr.top : window.innerHeight) - 8;
		const w = el.offsetWidth, h = el.offsetHeight;
		let top = a.bottom + 4;
		if (a.up) top = floor - h; else if (top + h > floor) top = a.top - h - 4 > 8 ? a.top - h - 4 : Math.max(8, floor - h);
		el.style.left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8)) + 'px';
		el.style.top = top + 'px';
		el.style.maxHeight = (floor - Math.max(8, top)) + 'px';
	}
	/* after it grew: only as far up as it must */
	settle() {
		const el = this.el;
		if (!el || this.pv.j || el.classList.contains('is-sheet')) return;
		el.style.maxHeight = '';
		const sb = document.querySelector('.statusbar--status-bar'), sr = sb && sb.getBoundingClientRect();
		const floor = (sr && sr.height ? sr.top : window.innerHeight) - 8, r = el.getBoundingClientRect();
		if (this.pv.rect.up) el.style.top = Math.max(8, floor - r.height) + 'px';
		else if (r.bottom > floor) el.style.top = Math.max(8, floor - r.height) + 'px';
		el.style.maxHeight = (floor - 8) + 'px';
	}
	live(all) {
		if (all) { this.render(); return; }
		const c = this.clock, el = this.el;
		if (!c || !el) return;
		const t = el.querySelector('[data-live="run"]');
		if (t) t.textContent = rsDur(Date.now() - c.s);
		const b = el.querySelector('[data-live="total"]');
		if (b) { const ms = +b.getAttribute('data-ms') + Date.now() - +b.getAttribute('data-at'); b.textContent = rsDur(ms) + ' ' + Math.floor(ms / 1000) % 60 + 's'; }
	}
	render() {
		const el = this.el, v = this.pv;
		if (!el || !v) return;
		this.calc();
		const f = el.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) ? document.activeElement : null;
		const keep = f && f.getAttribute('data-f') ? { f: f.getAttribute('data-f'), a: f.selectionStart, b: f.selectionEnd } : null;
		const sc = el.querySelector('.rs-tp-list'); if (sc) v.top = sc.scrollTop;
		el.classList.toggle('is-report', !!v.j && !v.edit);
		el.innerHTML = v.j ? this.reportHTML() : this.taskHTML();
		const sc2 = el.querySelector('.rs-tp-list'); if (sc2) sc2.scrollTop = v.top || 0;
		if (keep) { const n = el.querySelector('[data-f="' + keep.f + '"]'); if (n) { n.focus({ preventScroll: true }); try { n.setSelectionRange(keep.a, keep.b); } catch (e) {} } }
		this.live();
		this.settle();
	}
	row(a, b, cls, extra) { return '<div class="rs-tp-row ' + (cls || '') + '"><span class="rs-tp-n">' + a + '</span><span class="rs-tp-r">' + (extra || '') + '<span class="rs-tp-t">' + b + '</span></span></div>'; }
	taskHTML() {
		const v = this.pv, k = v.k, run = this.running(k), list = this.tot.list;
		const rep = !!this.epoch[k] || this.repeats(k), every = rep && v.every;
		const own = list.filter((x) => x.k === k && (every || this.since(x))).sort((a, b) => (b.s || b.day) - (a.s || a.day));
		const T = every ? this.tot.ever : this.tot.now;
		const total = T.all.get(k) || 0, ownMs = T.own.get(k) || 0;
		const btn = (t, label, icon, cls) => '<button type="button" class="rs-tp-btn ' + (cls || '') + '" data-t="' + t + '">' + (icon ? '<span class="ti ' + icon + '"></span>' : '') + label + '</button>';
		/* what is right under it, each with everything under that */
		const kids = new Map();
		for (const x of list) {
			const i = x.ups.indexOf(k);
			if (i < 0 || !(every || (x.o || x.s) > (this.epoch[k] || 0))) continue;
			const ck = i ? x.ups[i - 1] : x.k, n = kids.get(ck) || { ms: 0, run: false, name: i ? x.uns[i - 1] : x.name };
			n.ms += x.ms; n.run = n.run || !!x.run; kids.set(ck, n);
		}
		const sub = kids.size;
		const right = run ? 'Clock running' : every || !rep ? (sub ? sub + (sub === 1 ? ' sub-task' : ' sub-tasks') : own.length + (own.length === 1 ? ' session' : ' sessions')) : rsDur(this.tot.ever.all.get(k) || 0) + ' in total';
		const x0 = own[0], j = run ? this.projOf(own.find((x) => x.run) || x0) : x0 ? this.projOf(x0) : (this.projectsFor(k, v.pg)[0] || null);
		const gone = !v.edit && (run || this.under(k, true).length || (k[0] === 'R' && this.tracked(k.slice(1))));
		let h = '<div class="rs-tp-head"><h2>' + rsEsc(this.nameOf(k)) + (rep ? '<span class="ti ti-repeat"></span>' : '') + (gone ? '<button type="button" class="rs-tp-link" data-t="gone">Remove Time</button>' : '') + '</h2>'
			+ (rep ? '<div class="rs-tp-tabs"><button type="button" data-t="this"' + (every ? '' : ' class="is-on"') + '>This Time</button><button type="button" data-t="every"' + (every ? ' class="is-on"' : '') + '>Every Time</button></div>' : '')
			+ '<div class="rs-tp-sum"><b' + (run ? ' class="is-run" data-live="total" data-ms="' + total + '" data-at="' + Date.now() + '"' : '') + '>' + rsDur(total) + '</b><span>' + right + '</span></div>'
			+ (v.edit ? '' : '<div class="rs-tp-row rs-tp-proj"><span class="rs-tp-mut">Project</span><button type="button" class="rs-tp-pick" data-t="proj">' + rsEsc(this.projName(j)) + '<span class="ti ti-chevron-down"></span></button></div>') + '</div>';
		if (v.edit) return h + this.editHTML();
		if (sub) h += '<div class="rs-tp-sec">' + (ownMs ? this.row('This task', rsDur(ownMs), run ? 'is-run' : '') : '')
			+ [...kids].sort((a, b) => b[1].ms - a[1].ms).map(([ck, n]) => this.row(rsEsc(this.nameOf(ck, n.name)), rsDur(n.ms), n.run ? 'is-run' : '')).join('') + '</div>';
		/* the sub-tasks' sessions too, each under its own name */
		const at = (x) => x.s || x.day, all = list.filter((x) => (x.k === k || x.ups.indexOf(k) >= 0) && (every || (x.o || x.s) > (this.epoch[k] || 0))).sort((a, b) => at(b) - at(a));
		if (all.length) h += '<div class="rs-tp-sec rs-tp-list"><div class="rs-tp-cap">Sessions</div>' + all.map((x) => this.sessRow(x, x.k === k ? '' : this.nameOf(x.k, x.name))).join('') + '</div>';
		h += '<div class="rs-tp-sec"><div class="rs-tp-addrow"><input type="text" class="rs-tp-in rs-tp-add" data-f="add" autocomplete="off" spellcheck="false" aria-label="Add time" placeholder="' + (rsTouchUI() ? 'Add time: 1h 30m' : 'Add time: 1h 30m, 10:00 to 11:30') + '" value="' + rsEsc(v.text) + '">' + btn('new', 'Set Date', 'ti-calendar') + '</div><div class="rs-tp-read">' + this.readBack() + '</div></div>';
		return h + '<div class="rs-tp-foot">' + btn('clock', (run ? 'Pause Clock' : 'Start Clock') + (rsTouchUI() ? '' : '<kbd>' + KEY_CLOCK + '</kbd>'), run ? 'ti-player-pause' : 'ti-player-play', 'is-main')
			+ '<button type="button" class="rs-tp-link" data-t="log">Open Time Log<span class="ti ti-arrow-up-right"></span></button></div>';
	}
	/* one session: its day and times, what it was on, and its pencil and bin */
	sessRow(x, who, pad) {
		const when = '<span class="rs-tp-hi">' + rsDayLabel(x.s || x.day) + '</span>' + (x.run ? ' ' + rsHM(x.s) + ', still running' : x.s ? ' ' + rsHM(x.s) + ' to ' + rsHM(x.e) : '')
			+ (who ? '<span class="rs-tp-note">' + rsEsc(who) + '</span>' : '') + (x.note ? '<span class="rs-tp-note">' + rsEsc(x.note) + '</span>' : '');
		const h = x.run ? this.row(when, '<span data-live="run">' + rsDur(x.ms) + '</span>', 'is-sess is-run')
			: this.row(when, rsDur(x.ms), 'is-sess has-acts', '<span class="rs-tp-acts"><button type="button" class="ti ti-pencil" aria-label="Edit this session" data-t="edit" data-g="' + x.g + '"></button><button type="button" class="ti ti-trash" aria-label="Delete this session" data-t="del" data-g="' + x.g + '"></button></span>');
		return pad ? h.replace('<div ', '<div style="padding-left:' + pad + 'px" ') : h;
	}
	repeats(k) {
		const g = k.slice(1);
		if (k[0] === 'R') return !!(this.p.pageRules && this.p.pageRules[g]);
		const st = this.state(k);
		return !!(st && ((st.props && st.props.rs_recur) || (this.p.recurKnown && this.p.recurKnown.get(g))));
	}
	editHTML() {
		const ed = this.pv.edit, d = new Date(ed.day);
		const fld = (label, inner) => '<label><span>' + label + '</span>' + inner + '</label>';
		const day = d.getDate() + ' ' + RS_MON[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
		const note = '<div class="rs-tp-grid is-one">' + fld('Note', '<textarea class="rs-tp-in" data-f="note" rows="4" placeholder="What you did">' + rsEsc(ed.note) + '</textarea>') + '</div>';
		if (ed.run) return '<div class="rs-tp-sec"><div class="rs-tp-mut">' + rsEsc(ed.who) + '</div>' + note + '</div><div class="rs-tp-foot"><span></span><span class="rs-tp-r"><button type="button" class="rs-tp-btn" data-t="cancel">Cancel</button><button type="button" class="rs-tp-btn is-main" data-t="save">Save</button></span></div>';
		const inp = (f, val, ph) => '<input type="text" class="rs-tp-in" data-f="' + f + '" autocomplete="off" spellcheck="false" placeholder="' + (ph || '') + '" value="' + rsEsc(val) + '">';
		return '<div class="rs-tp-sec"><div class="rs-tp-cap">' + (ed.g ? 'Edit session' : 'Add session') + '</div>' + (ed.who ? '<div class="rs-tp-mut">' + rsEsc(ed.who) + '</div>' : '') + '<div class="rs-tp-grid">'
			+ fld('Day', '<button type="button" class="rs-tp-in" data-t="day">' + day + '</button>') + fld('From', inp('from', ed.from, '10:00')) + fld('To', inp('to', ed.to, '11:30')) + fld('Length', inp('len', ed.len, '1h 30m')) + '</div>'
			+ note + (ed.bad ? '<div class="rs-tp-bad" role="alert">Type From and To, like 10:00 and 11:30, or only a length.</div>' : '') + '</div>'
			+ '<div class="rs-tp-foot">' + (ed.g ? '<button type="button" class="rs-tp-link" data-t="del" data-g="' + ed.g + '"><span class="ti ti-trash"></span>Delete</button>' : '<span></span>') + '<span class="rs-tp-r"><button type="button" class="rs-tp-btn" data-t="cancel">Cancel</button><button type="button" class="rs-tp-btn is-main" data-t="save">' + (ed.g ? 'Save' : 'Add') + '</button></span></div>';
	}
	beginEdit(x) { this.pv.edit = { g: x.g, who: x.k === this.pv.k ? '' : this.nameOf(x.k, x.name), auto: x.s ? 'len' : 'to', s: x.s, e: x.e, day: x.day, from: x.s ? rsHM(x.s) : '', to: x.e ? rsHM(x.e) : '', len: rsDur(x.ms), note: x.note || '' }; this.render(); }
	beginNew() {
		const v = this.pv, r = this.parseAdd();   /* what he had begun to type comes along */
		v.edit = { g: null, who: '', auto: r && !r.s ? 'to' : '', s: 0, e: 0, day: r ? r.day : rsDay0(Date.now()), from: r && r.s ? rsHM(r.s) : '', to: r && r.s ? rsHM(r.e) : '', len: r ? rsDur(r.ms) : '', note: '' };
		this.render();
	}
	addTo(r) {
		const v = this.pv, p = this.parents(v.k, v.pg) || { up: [], un: [] }, last = this.tot.list.filter((y) => y.k === v.k).pop();
		const l = last ? null : this.projectsFor(v.k, v.pg);
		v.text = '';
		this.add(Object.assign({ k: v.k, pg: v.pg, name: this.nameOf(v.k), j: last ? this.projOf(last) : l.length === 1 ? l[0] : null, nj: last ? last.nj : false, up: p.up, un: p.un }, r));
		this.changed();
	}
	readBack() {
		const v = this.pv;
		if (!v.text.trim()) return '';
		const r = this.parseAdd();
		if (!r) return '<span>Try 1h 30m, 10:00 to 11:30, or 45m yesterday</span>';
		const d = new Date(r.s || r.day), day = RS_WDAY[d.getDay()] + ' ' + d.getDate() + ' ' + RS_MON[d.getMonth()];
		return '<span>' + day + ', ' + rsDur(r.ms) + '</span>' + (rsTouchUI() ? '<button type="button" class="rs-tp-link" data-t="add">Add</button>' : '<kbd>Enter adds it</kbd>');
	}
	parseAdd() {
		const r = rsTimeParse(this.pv.text, new Date(), (t) => { const d = rsParseDate(t), p = d && d.getParts(); return p && p.year !== undefined ? { y: p.year, m: p.month, d: p.day } : null; });
		if (!r) return null;
		return r.s ? { s: r.s, e: r.e, ms: r.e - r.s, day: rsDay0(r.s) } : { s: 0, e: 0, ms: r.ms, day: new Date(r.day.y, r.day.m, r.day.d).getTime() };
	}
	typed(t) {
		const f = t.getAttribute && t.getAttribute('data-f'), v = this.pv;
		if (!f || !v) return;
		if (f === 'add') { v.text = t.value; this.el.querySelector('.rs-tp-read').innerHTML = this.readBack(); this.settle(); return; }
		v.edit[f] = t.value;
		if (f === 'note') return;
		rsFormFill(v.edit, f);
		for (const o of ['to', 'len']) if (o !== f) this.el.querySelector('[data-f="' + o + '"]').value = v.edit[o];
	}
	/* ---------- the report ---------- */
	/* Everything on one project, or on all ('*'): the period he picks, a row per
	 * session, per task or per project. "What was done" is the session's note. */
	report() {
		if (!this.isReady()) return;
		const h = this.here();
		if (h && !h.err && this.projects[h.g]) this.open((h.kind === 'c' ? 'C' : 'R') + h.g, h.g, null);
		else this.open('*', null, null);
	}
	/* point the box at a project: this month, or the last one it has time in */
	aim(j) {
		const v = this.pv;
		this.calc();
		Object.assign(v, { j, k: this.projects[j] === 'p' ? 'R' + j : null, pg: j === '*' ? null : j, tab: j === '*' ? 'projects' : v.tab && v.tab !== 'projects' ? v.tab : 'days', miss: false, top: 0 });
		this.near(v.unit || 'month');
		this.readDone(this.tot.list).catch(() => {});
	}
	/* show `unit`, on a period that has time: the one he is in when it does, else
	 * the last in what he was looking at, else the last of all */
	near(unit) {
		const v = this.pv, was = v.unit ? rsSpan(v.unit, v.at) : null, at = v.at || Date.now(), [a, b] = rsSpan(unit, at);
		const days = this.tot.list.filter((x) => v.j === '*' || x.in.indexOf(v.j) >= 0).map((x) => x.day), seen = was ? days.filter((d) => d >= was[0] && d < was[1]) : [];
		v.unit = unit;
		v.at = !days.length || days.some((d) => d >= a && d < b) ? at : Math.max(...(seen.length ? seen : days));
	}
	/* a line's status is only on its handle, and its page may not be loaded */
	async readDone(list) {
		const pages = new Set(list.filter((x) => x.k[0] === 'L' && x.pg).map((x) => x.pg)), got = new Map();
		for (const g of pages) {
			let items = [];
			try { const rec = this.data.getRecord(g); items = (rec && await rec.getLineItems()) || []; } catch (e) {}
			for (const li of items) { try { const st = li.getTaskStatus(); if (st) got.set(li.guid, st); } catch (e) {} }
		}
		this.stat = got;
		if (this.pv && this.pv.j && !this.pv.edit) this.render();
	}
	/* true, false, or null for what is no task */
	isDone(k) {
		const g = k.slice(1);
		if (k[0] === 'L') { const s = this.stat && this.stat.get(g); return s ? s === 'done' : null; }
		try { const s = k[0] === 'R' && this.data.getRecord(g) ? this.p.pcState(g) : null; return s ? s === 'done' : null; } catch (e) { return null; }
	}
	projIcon(g) {
		if (g === '*' || g === '-') return 'ti-stopwatch';
		try {
			const i = this.projects[g] === 'c' ? this.data.getPluginByGuid(g).getConfiguration().icon : this.data.getRecord(g).getIcon(true);
			if (/^ti-[\w-]+$/.test(i || '')) return i;
		} catch (e) {}
		return this.projects[g] === 'c' ? 'ti-folder' : 'ti-file-text';
	}
	reportData() {
		const v = this.pv, g = v.j, [a, b] = rsSpan(v.unit, v.at), all = this.tot.list.filter((x) => g === '*' || x.in.indexOf(g) >= 0);
		const sum = (l) => l.reduce((n, x) => n + x.ms, 0), at = (x) => x.s || x.day;
		const list = all.filter((x) => x.day >= a && x.day < b).sort((x, y) => at(y) - at(x));
		/* what each session is under, inside this project */
		const up = new Map(list.map((x) => {
			const keep = x.ups.map((k, i) => [k, x.uns[i]]).filter(([k]) => k !== 'R' + g);
			/* a sub-project the task only links to still gets its row */
			const j = x.in[0], jk = 'R' + j;
			if (j && j !== g && x.k !== jk && !keep.some((y) => y[0] === jk)) keep.push([jk, this.projName(j)]);
			return [x, keep];
		}));
		const days = list.map((x) => x.day), show = v.miss ? list.filter((x) => !x.note) : list;
		return { list, show, up, total: sum(list), sum: sum(show), ever: sum(all), from: Math.min(...days), to: Math.max(...days), n: list.length, days: new Set(days).size, miss: list.filter((x) => !x.note).length, tasks: this.tasksIn(list, g) };
	}
	/* {n, done}: what was worked on, a project's own page aside */
	tasksIn(list, g) { const ks = [...new Set(list.map((x) => x.k))].filter((k) => k !== 'R' + g); return { n: ks.length, done: ks.filter((k) => this.isDone(k)).length }; }
	taskTree(d) { return rsTimeTree(d.show.map((x) => ({ k: x.k, name: x.name, ms: x.ms, up: d.up.get(x).map((y) => y[0]), upNames: d.up.get(x).map((y) => y[1]) }))); }
	projTree(d) { return rsTimeTree(d.list.map((x) => (x.in.length ? { k: x.in[0], name: this.projName(x.in[0]), ms: x.ms, up: x.in.slice(1), upNames: x.in.slice(1).map((g) => this.projName(g)) } : { k: '-', name: 'No project', ms: x.ms }))); }
	label(k, name) { return this.pv.k && k === this.pv.k ? 'This page' : this.nameOf(k, name); }
	dates(d, year) {
		if (!d.n) return '';
		const f = (ms, y) => { const t = new Date(ms); return t.getDate() + ' ' + RS_MON[t.getMonth()] + (y ? ' ' + t.getFullYear() : ''); };
		const two = new Date(d.from).getFullYear() !== new Date(d.to).getFullYear();
		return d.from === d.to ? f(d.from, year) : f(d.from, two) + ' to ' + f(d.to, year || two);
	}
	chartHTML(d) {
		const v = this.pv, bars = rsSpanBars(d.list, v.unit, v.at), max = Math.max(0, ...bars.map((x) => x.ms));
		if (!max) return '';
		const { step, top } = rsAxis(max);
		let h = '';
		for (let t = 0; t <= top; t += step) h += '<span class="rs-rp-l" style="bottom:' + t * 100 / top + '%"><b>' + (t ? rsDur(t) : '0') + '</b></span>';
		return '<div class="rs-rp-c"><div class="rs-rp-p">' + h + bars.map((x, i) => '<span class="rs-rp-b' + (i > bars.length * 0.75 ? ' is-end' : '') + '"' + (x.ms ? ' data-tip="' + x.tip + ', ' + rsDur(x.ms) + '"><i style="height:max(2px,' + (x.ms * 100 / top).toFixed(1) + '%)"></i>' : '>') + (x.label ? '<em>' + x.label + '</em>' : '') + '</span>').join('') + '</div></div>';
	}
	reportHTML() {
		const v = this.pv, d = this.reportData(), all = v.j === '*', run = this.clock && v.k && this.running(v.k), name = all ? 'All Projects' : this.projName(v.j);
		if (v.edit) return '<div class="rs-tp-head"><h2>' + rsEsc(name) + '</h2></div>' + this.editHTML();
		const ib = (t, icon, label, cls) => '<button type="button" class="rs-rp-ib ' + (cls || '') + '" data-t="' + t + '" aria-label="' + label + '"><span class="ti ' + icon + '"></span></button>';
		const fig = (label, val, big) => '<div' + (big ? ' class="is-big"' : '') + '><span>' + label + '</span><b>' + val + '</b></div>';
		const nice = (t) => t.n + (t.done ? ', ' + t.done + ' done' : '');
		const projects = all ? new Set(d.list.map((x) => x.in[0]).filter(Boolean)).size : 0;
		const tab = (id, label) => '<button type="button" data-t="tab" data-s="' + id + '"' + (v.tab === id ? ' class="is-on"' : '') + '>' + label + '</button>';
		let h = '<div class="rs-rp-h"><button type="button" class="rs-rp-pick" data-t="pick"><span class="ti ' + this.projIcon(v.j) + '"></span>' + rsEsc(name) + '<span class="ti ti-chevron-down"></span></button>'
			+ (v.unit === 'all' ? '' : ib('prev', 'ti-chevron-left', 'Earlier')) + '<button type="button" class="rs-tp-btn" data-t="unit">' + rsSpanLabel(v.unit, v.at) + '<span class="ti ti-chevron-down"></span></button>' + (v.unit === 'all' ? '' : ib('next', 'ti-chevron-right', 'Later'))
			+ ib('shut', 'ti-x', 'Close', 'rs-rp-x') + '</div>';
		if (d.n) h += '<div class="rs-rp-s"><div class="rs-rp-f">' + fig(d.ever > d.total ? 'Total (' + rsDur(d.ever) + ' in all)' : 'Total', rsDur(d.total), true)
			+ (all ? fig('Projects', projects, true) : d.tasks.n ? fig('Tasks worked on', nice(d.tasks), true) : fig('Sessions', d.n, true))
			+ fig('Days worked', d.days) + fig('Average day', rsDur(d.total / d.days)) + '</div>' + this.chartHTML(d) + '</div>'
			+ '<div class="rs-rp-t"><div class="rs-tp-tabs">' + (all ? tab('projects', 'Projects') : '') + tab('days', 'Days') + tab('tasks', 'Tasks') + '</div>'
			+ (v.tab !== 'projects' && (d.miss || v.miss) ? '<button type="button" class="rs-tp-link" data-t="miss">' + (v.miss ? 'Show All Sessions' : '<span class="ti ti-pencil"></span>' + (d.miss === 1 ? '1 session has' : d.miss + ' sessions have') + ' no note') + '</button>' : '') + '</div>';
		h += '<div class="rs-tp-list is-' + v.tab + '">' + (d.n ? this[v.tab + 'HTML'](d, nice) || '<div class="rs-rp-none">Every session has a note.</div>'
			: '<div class="rs-rp-none">' + (d.ever ? 'No time in ' + rsSpanLabel(v.unit, v.at) + '.<button type="button" class="rs-tp-link" data-t="ever">Show All Time</button>' : 'No time yet.') + '</div>') + '</div>';
		return h + '<div class="rs-tp-foot"><span class="rs-tp-r"><button type="button" class="rs-tp-btn" data-t="copy"' + (d.n ? '' : ' disabled') + '><span class="ti ti-copy"></span>Copy as Table</button>'
			+ (v.k ? '<button type="button" class="rs-tp-btn" data-t="clock"><span class="ti ' + (run ? 'ti-player-pause' : 'ti-player-play') + '"></span>' + (run ? 'Pause Clock' : 'Start Clock') + '</button><button type="button" class="rs-tp-btn" data-t="new"><span class="ti ti-calendar"></span>Add Time</button>' : '')
			+ '</span><span class="rs-tp-r">' + (all ? '' : '<button type="button" class="rs-tp-link" data-t="untrack">Stop Tracking</button>') + '<button type="button" class="rs-tp-link" data-t="log">Open Time Log<span class="ti ti-arrow-up-right"></span></button></span></div>';
	}
	tick0(k) { const s = this.isDone(k); return s === null ? '' : '<span class="rs-rp-cb' + (s ? ' is-on ti-check' : '') + '" role="img" aria-label="' + (s ? 'Done' : 'Not done') + '"></span>'; }
	/* the note, or a way to add it; a click opens the session */
	noteHTML(x, day) {
		const t = new Date(x.day);
		return '<button type="button" class="rs-rp-note' + (day ? ' is-day' : '') + '" data-n="1" ' + (x.run ? 'data-t="runnote"' : 'data-t="edit" data-g="' + x.g + '"') + '>' + (day ? '<span class="is-mut">' + t.getDate() + ' ' + RS_MON[t.getMonth()] + '</span><span>' : '')
			+ (x.note ? rsEsc(x.note) : '<span class="rs-tp-link"><span class="ti ti-pencil"></span>Add Note</span>') + (day ? '</span>' : '') + '</button>';
	}
	share(ms, total) { return '<div class="rs-rp-share"><div class="rs-rp-bar"><i style="width:' + (total ? ms * 100 / total : 0).toFixed(1) + '%"></i></div></div>'; }
	daysHTML(d) {
		return d.show.length ? '<div class="rs-rp-g is-hd"><span>When</span><span>Task</span><span>What was done</span><span class="is-r is-mut">Length</span></div>' + d.show.map((x) => {
			const path = d.up.get(x).map(([k, n]) => this.nameOf(k, n)).reverse().join(' / ');
			return '<div class="rs-rp-g"><div>' + rsDayLabel(x.s || x.day) + (x.s ? '<small>' + rsHM(x.s) + ' to ' + (x.run ? 'now' : rsHM(x.e)) + '</small>' : '') + '</div><div class="rs-rp-task"><div class="rs-rp-n">' + this.tick0(x.k) + '<span>' + rsEsc(this.label(x.k, x.name)) + '</span></div>' + (path ? '<small>' + rsEsc(path) + '</small>' : '') + '</div>'
				+ '<div class="rs-rp-what">' + this.noteHTML(x) + '</div><div class="is-r' + (x.run ? ' is-run' : '') + '">' + (x.run ? '' : '<span class="rs-tp-acts"><button type="button" class="ti ti-pencil" aria-label="Edit this session" data-t="edit" data-g="' + x.g + '"></button><button type="button" class="ti ti-trash" aria-label="Delete this session" data-t="del" data-g="' + x.g + '"></button></span>') + '<span' + (x.run ? ' data-live="run"' : '') + '>' + rsDur(x.ms) + '</span></div></div>';
		}).join('') : '';
	}
	tasksHTML(d) {
		if (!d.show.length) return '';
		const rows = [];
		const walk = (l, dep) => { for (const n of l) {
			const own = d.show.filter((x) => x.k === n.k).reverse(), pad = dep ? ' style="padding-left:' + dep * 22 + 'px"' : '';
			rows.push('<div class="rs-rp-g"><div' + pad + '><div class="rs-rp-n">' + this.tick0(n.k) + '<span>' + rsEsc(this.label(n.k, n.name)) + '</span></div>' + (n.own && n.kids.length ? '<small>' + rsDur(n.own) + ' here, ' + rsDur(n.ms - n.own) + ' in ' + (n.k[0] === 'L' ? 'sub-tasks' : 'tasks') + '</small>' : '') + '</div>'
				+ '<div class="rs-rp-what">' + (v => v.length ? v.map((x) => this.noteHTML(x, true)).join('') : '')(this.pv.miss ? own : own.filter((x) => x.note)) + '</div><div class="is-r is-mut rs-rp-cnt">' + (own.length || '') + '</div>' + this.share(n.ms, d.sum) + '<div class="is-r">' + rsDur(n.ms) + '</div></div>');
			walk(n.kids, dep + 1);
		} };
		walk(this.taskTree(d), 0);
		return '<div class="rs-rp-g is-hd"><span>Task</span><span>What was done</span><span class="is-r is-mut">Sessions</span><span>Share</span><span class="is-r is-mut">Time</span></div>' + rows.join('');
	}
	projectsHTML(d, nice) {
		const rows = [];
		const walk = (l, dep) => { for (const n of l) {
			const mine = d.list.filter((x) => (n.k === '-' ? !x.in.length : x.in.indexOf(n.k) >= 0)), last = new Date(Math.max(...mine.map((x) => x.day))), t = this.tasksIn(mine, n.k);
			rows.push('<div class="rs-rp-g"' + (n.k === '-' ? '' : ' data-t="goto" data-p="' + n.k + '"') + '><div' + (dep ? ' style="padding-left:' + dep * 22 + 'px"' : '') + '><div class="rs-rp-n' + (n.k === '-' ? ' is-mut' : '') + '"><span class="ti ' + this.projIcon(n.k) + '"></span>' + (n.k === '-' ? '<span>No project</span>' : '<button type="button" data-t="goto" data-p="' + n.k + '" style="text-align:left">' + rsEsc(n.name) + '</button>') + '</div></div>'
				+ '<div class="is-mut">' + (n.kids.length ? n.kids.length + (n.kids.length === 1 ? ' project' : ' projects') : t.n ? (t.n === 1 ? '1 task' : t.n + ' tasks') + (t.done ? ', ' + t.done + ' done' : '') : '') + '</div><div class="is-mut">' + last.getDate() + ' ' + RS_MON[last.getMonth()] + '</div>' + this.share(n.ms, d.total) + '<div class="is-r">' + rsDur(n.ms) + '</div></div>');
			walk(n.kids, dep + 1);
		} };
		walk(this.projTree(d), 0);
		return '<div class="rs-rp-g is-hd"><span>Project</span><span>Tasks</span><span>Last worked</span><span>Share</span><span class="is-r is-mut">Time</span></div>' + rows.join('');
	}
	/* What the tab shows, as rows of text. A parent's row has only its own time
	 * here, so the last two columns always add up to the total. */
	tableRows() {
		const d = this.reportData(), tab = this.pv.tab, flat = (t) => (t || '').replace(/\s*\n\s*/g, ' '), end = (ms) => [rsDur(ms), rsDurHours(ms)];
		const day = (ms) => { const t = new Date(ms); return RS_WDAY[t.getDay()] + ' ' + t.getDate() + ' ' + RS_MON[t.getMonth()] + ' ' + t.getFullYear(); };
		const name = new Map(), nodes = [];
		const walk = (l, pre) => { for (const n of l) { const t = pre + (tab === 'projects' ? n.name : this.label(n.k, n.name)); name.set(n.k, t); if (n.own) nodes.push(n); walk(n.kids, t + ' / '); } };
		walk(tab === 'projects' ? this.projTree(d) : this.taskTree(d), '');
		if (tab === 'projects') return { d, rows: [['Project', 'Time', 'Hours']].concat(nodes.map((n) => [name.get(n.k)].concat(end(n.own))), [['Total'].concat(end(d.total))]) };
		if (tab === 'tasks') return { d, rows: [['Task', 'What was done', 'Sessions', 'Time', 'Hours']].concat(nodes.map((n) => { const own = d.show.filter((x) => x.k === n.k).reverse(); return [name.get(n.k), own.map((x) => flat(x.note)).filter(Boolean).join(' '), String(own.length)].concat(end(n.own)); }), [['Total', '', String(d.show.length)].concat(end(d.sum))]) };
		return { d, rows: [['Date', 'From', 'To', 'Task', 'What was done', 'Time', 'Hours']].concat(d.show.slice().reverse().map((x) => [day(x.day), x.s ? rsHM(x.s) : '', x.s ? rsHM(x.e) : '', name.get(x.k) || x.name, flat(x.note)].concat(end(x.ms))), [['Total', '', '', '', ''].concat(end(d.sum))]) };
	}
	/* One copy, right wherever it lands: Thymer's own format makes a real table
	 * in Thymer, HTML one in a document or an e-mail, tabs in a spreadsheet. */
	async copy() {
		const { d, rows } = this.tableRows(), title = (this.pv.j === '*' ? 'All Projects' : this.projName(this.pv.j)) + ', ' + (this.pv.unit === 'all' ? this.dates(d, true) : rsSpanLabel(this.pv.unit, this.pv.at));
		const text = [title, ''].concat(rows.map((r) => r.join('\t'))).join('\n');
		const cell = (t, r) => '<' + t + '>' + r.map(rsEsc).join('</' + t + '><' + t + '>') + '</' + t + '>';
		const g32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', id = () => '1' + Array.from({ length: 25 }, () => g32[Math.floor(Math.random() * 32)]).join('');
		const key = id(), json = JSON.stringify(rsTableClip(title, rows, id));
		const html = '<div aria-thymer-id="' + key + '"><p><b>' + rsEsc(title) + '</b></p><table><thead><tr>' + cell('th', rows[0]) + '</tr></thead><tbody>' + rows.slice(1).map((r) => '<tr>' + cell('td', r) + '</tr>').join('') + '</tbody></table></div>';
		/* where the clipboard refuses Thymer's format, the HTML carries the key to this */
		try { localStorage.setItem('thymer_clipboard_fallback_v1', JSON.stringify({ id: key, thymerJson: json, ts: Date.now() })); } catch (e) {}
		const parts = { 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) };
		try {
			try { await navigator.clipboard.write([new ClipboardItem(Object.assign({ 'web text/thymer': new Blob([json], { type: 'text/thymer' }) }, parts))]); }
			catch (e) { try { await navigator.clipboard.write([new ClipboardItem(parts)]); } catch (e2) { await navigator.clipboard.writeText(text); } }
			this.p.toast('Copied ' + rsDur(this.pv && this.pv.tab === 'projects' ? d.total : d.sum) + ' as a table.');
		} catch (e) { this.p.toast('Could not reach the clipboard.'); }
	}
	act(t, b) {
		const v = this.pv;
		if (!v) return;
		const x = b && b.getAttribute('data-g') ? this.rows.get(b.getAttribute('data-g')) : null;
		if (t === 'clock') { this.toggle(v.k, v.pg); return; }
		if (t === 'log') { this.openLog(); return; }
		if (t === 'copy') { this.copy(); return; }
		if (t === 'this' || t === 'every') { v.every = t === 'every'; this.render(); return; }
		/* the report: another view of it starts from its top */
		const go = (o) => { const l = this.el.querySelector('.rs-tp-list'); if (l) l.scrollTop = 0; Object.assign(v, o); this.render(); };
		if (t === 'shut') { this.close(true); return; }
		if (t === 'tab') { go({ tab: b.getAttribute('data-s'), miss: false }); return; }
		if (t === 'miss') { go({ miss: !v.miss }); return; }
		if (t === 'ever') { go({ unit: 'all' }); return; }
		if (t === 'prev' || t === 'next') { go({ at: rsSpanStep(v.unit, v.at, t === 'next' ? 1 : -1), miss: false }); return; }
		if (t === 'goto') { this.aim(b.getAttribute('data-p')); go({}); return; }
		if (t === 'unit') {
			const items = [['week', 'Week', 'ti-calendar-week'], ['month', 'Month', 'ti-calendar-month'], ['year', 'Year', 'ti-calendar'], ['all', 'All Time', 'ti-infinity']].map(([id, label, icon]) => ({ v: id, label, icon }));
			rsMenu(b, items, v.unit, (u) => { if (this.pv !== v) return; this.near(u); go({ miss: false }); }, { search: false, width: 200, alignTo: b, controlRef: () => this.el && this.el.querySelector('[data-t="unit"]') });
			return;
		}
		if (t === 'pick') {
			const items = Object.keys(this.projects).map((g) => ({ v: g, label: this.projName(g), icon: this.projIcon(g) })).sort((a, c) => a.label.localeCompare(c.label));
			this.p.pcMenu(b, [{ v: '*', label: 'All Projects', icon: this.projIcon('*') }].concat(items), v.j, (g) => { if (this.pv !== v) return; this.aim(g); go({}); }, { alignTo: b, width: 320, controlRef: () => this.el && this.el.querySelector('[data-t="pick"]') });
			return;
		}
		if (t === 'runnote' && this.clock) { v.edit = { run: true, who: this.nameOf(this.clock.k, this.clock.n), note: this.clock.nt || '' }; this.render(); if (!rsTouchUI()) this.el.querySelector('[data-f="note"]').focus(); return; }
		if ((t === 'edit' && x) || t === 'new') {
			if (x) this.beginEdit(x); else this.beginNew();
			const n = this.el.querySelector('[data-f="' + (b.getAttribute('data-n') ? 'note' : x && !x.s ? 'len' : 'from') + '"]');
			if (!rsTouchUI()) { n.focus(); if (n.tagName === 'INPUT') n.select(); else n.setSelectionRange(n.value.length, n.value.length); }
			return;
		}
		if (t === 'untrack') { const g = v.j; this.close(); this.untrack(g); return; }
		if (t === 'gone') {
			const k = v.k, own = this.under(k).length, all = this.under(k, true).length, n = (c) => (c === 1 ? '1 Session' : c + ' Sessions');
			if (!all) { this.clear(k, true); return; }
			const items = [];
			if (own) items.push({ v: 'own', label: 'Remove ' + n(own) + (all > own ? ' on This ' + (k[0] === 'R' ? 'Page' : 'Task') : ''), icon: 'ti-trash' });
			if (all > own) items.push({ v: 'all', label: 'Remove ' + n(all) + ', Sub-tasks Included', icon: 'ti-trash' });
			rsMenu(b, items, null, (w) => this.clear(k, w === 'all'), { search: false, width: 320, alignTo: b, controlRef: () => b });
			return;
		}
		if (t === 'del' && x) { v.edit = null; this.remove(x); return; }
		if (t === 'cancel') { v.edit = null; this.render(); return; }
		if (t === 'day') { const d = new Date(v.edit.day); this.p.openMiniCal(b, { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() }, (y, m, dd) => { if (!this.pv || !this.pv.edit) return; this.pv.edit.day = new Date(y, m, dd).getTime(); this.render(); }); return; }
		if (t === 'save' && v.edit && v.edit.run) {
			if (this.clock) { this.clock.nt = v.edit.note.trim(); this.put(RS_CLOCK_KEY); }
			v.edit = null; this.render(); return;
		}
		if (t === 'save' && v.edit) {
			const n = rsFormTimes(v.edit), s = v.edit.g && this.rows.get(v.edit.g), note = v.edit.note.trim();
			if (!n || (v.edit.g && !s)) { v.edit.bad = true; this.render(); return; }
			v.edit = null;
			if (!s) { this.addTo(Object.assign(n, { note })); return; }
			Object.assign(s, n, { note });
			this.change(s);
			return;
		}
		if (t === 'add') { const r = this.parseAdd(); if (r) this.addTo(r); return; }
		if (t === 'proj') {
			const x0 = this.tot.list.filter((y) => y.k === v.k).pop(), cur = x0 ? this.projOf(x0) : null;
			const items = Object.keys(this.projects).map((g) => ({ v: g, label: this.projName(g), icon: this.projects[g] === 'c' ? 'ti-folder' : 'ti-file-text' })).sort((a, c) => a.label.localeCompare(c.label));
			if (!items.length) { this.p.toast('No projects yet. Open a page or collection and run Supertask: Track as Project.'); return; }
			if (!x0) { this.p.toast('Start the clock or add time first.'); return; }
			items.push({ v: '-', label: 'No Project', icon: 'ti-x' });
			this.p.pcMenu(b, items, cur || '-', (g) => this.setProject(v.k, g === '-' ? null : g), { alignTo: b, width: 260 });
		}
	}
	async openLog() {
		this.close();
		try {
			const p = this.p.ui.getActivePanel();
			p.navigateTo({ type: 'overview', rootId: this.logGuid, subId: null, workspaceGuid: this.p.rsWorkspace() });
		} catch (e) { this.p.toast('Could not open Time Log.'); }
	}

	/* ---------- a clock left running ---------- */
	active() {
		if (this.clock && Date.now() - this.last > 5 * RS_MIN) this.maybeAsk();
		if (this.ask) return; /* the box quotes the last time before he came back */
		this.last = Date.now();
		if (this.clock && this.last - (this.savedAt || 0) > 30000) { this.savedAt = this.last; try { localStorage.setItem(this.activeKey(), String(this.last)); } catch (e) {} }
	}
	maybeAsk() {
		const c = this.clock, h = this.p.timeAsk;
		if (!c || !h || this.ask || !this.ready || Date.now() - Math.max(c.s, c.a || 0) < h * 60 * RS_MIN) return;
		const idle = Date.now() - this.last > 5 * RS_MIN && this.last > c.s;
		const end = idle ? this.last : 0;
		const box = this.ask = document.createElement('div');
		box.className = 'rs-tp rs-tp-ask' + (rsTouchUI() ? ' is-sheet' : '');
		box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-label', 'Clock still running');
		box.innerHTML = '<div class="rs-tp-head"><h2>Still working on ' + rsEsc(this.nameOf(c.k, c.n)) + '?</h2><p>The clock has run for ' + rsDur(Date.now() - c.s) + '.' + (end ? ' You last touched Thymer at ' + rsHM(end) + '.' : '') + '</p></div>'
			+ '<div class="rs-tp-foot is-left"><button type="button" class="rs-tp-btn is-main" data-a="stop">' + (end ? 'Stop at ' + rsHM(end) : 'Stop Now') + '</button><button type="button" class="rs-tp-btn" data-a="keep">Keep Running</button><button type="button" class="rs-tp-btn" data-a="set">Set the Time</button></div>';
		document.body.appendChild(box);
		for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) box.addEventListener(t, (e) => { e.stopPropagation(); e.preventDefault(); });
		box.addEventListener('click', (e) => {
			e.stopPropagation();
			const b = e.target.closest('[data-a]');
			if (!b) return;
			const a = b.getAttribute('data-a');
			this.closeAsk(); this.last = Date.now();
			if (!this.clock) return;
			if (a === 'keep') { this.clock.a = Date.now(); this.put(RS_CLOCK_KEY); return; }
			const saved = this.pause(end || Date.now(), '', a === 'set');
			if (a === 'set' && saved) { const w = window.innerWidth / 2 - 180; this.open(saved.k, saved.pg, { left: w, right: w, top: 120, bottom: 120 }); if (this.pv.j) this.pv.j = null; this.beginEdit(saved); }
		});
	}
	closeAsk() { if (this.ask) { this.ask.remove(); this.ask = null; } }

	/* ---------- for other plugins (Timer) ---------- */
	contract() {
		const key = (t) => (t.kind === 'record' ? 'R' + t.guid : 'L' + t.lineGuid);
		return {
			v: 1, owner: 'supertask', event: 'rs-time-changed',
			on: () => !!(this.on && this.ready),
			shortcut: KEY_CLOCK,
			/* {ms, text, running}, or null for a row without time */
			total: (t) => this.face(key(t)),
			toggle: (t) => this.toggle(key(t), t.pageGuid || t.guid || null),
			open: (t, rect) => this.open(key(t), t.pageGuid || t.guid || null, rect),
		};
	}
}

class Plugin extends AppPlugin {
	onLoad() {
		/* the dev loop's proof that a hot push reached the running instance (playbook 2b, rule 3) */
		window.__rsGen = (window.__rsGen || 0) + 1;
		this.busy = false;
		this.recurBusy = new Set();
		/* The date box for OTHER plugins (Timeline's day-click, 2026-08-28).
		 * Per the shared-runtime contract the global carries data plus the
		 * OWNER's callback. The caller selects its row on the __thymerSel
		 * bridge first; openPicker() then finds it through dateTarget() exactly
		 * like ⌘⇧S — so with both plugins installed there is exactly ONE
		 * picker and ONE repeat engine on the page. */
		/* pick(anchorEl, ymd, onPick): the bare calendar (End Repeat's own), for a plugin's date FIELD
		 * (Reading's Finish By, 2026-10-11). It writes nothing: onPick gets the YMD integer, the host keeps it.
		 * Returns a close function. */
		try {
			window.__rsDateBox = {
				contract: 1, owner: 'supertask',
				open: () => { this.openPicker(); return true; },
				pick: (anchorEl, ymd, onPick) => {
					const p = ymd ? { year: Math.floor(ymd / 10000), month: Math.floor(ymd / 100) % 100 - 1, day: ymd % 100 } : null;
					this.openMiniCal(anchorEl, p, (y, m, d) => onPick(y * 10000 + (m + 1) * 100 + d));
					return () => document.querySelectorAll('.rs-minical').forEach((m) => m.remove());
				},
				/* pickField(anchorEl, value, onPick, opts): THE date box (typed natural
				 * language, calendar, Set time) for another plugin's date FIELD (Saved
				 * Searches' query builder, 2026-10-11, his OK on the condition that the
				 * box itself does not change). openPicker() is untouched: the field comes
				 * in through dateTarget(), goes out through writeDate()/clearDate(), and
				 * only Repeat and + End date are hidden afterwards, from outside. value
				 * and onPick's argument are {ymd, time: "HH:MM" | null}; onPick(null) is
				 * Clear. Writes nothing. Returns a close function. */
				pickField: (anchorEl, value, onPick, opts) => {
					let v = null;
					if (value && value.ymd) {
						const y = Math.floor(value.ymd / 10000), m = Math.floor(value.ymd / 100) % 100 - 1, d = value.ymd % 100;
						const tm = /^(\d{1,2}):(\d{2})$/.exec(value.time || '');
						v = tm ? DateTime.dateAndTime(y, m, d, +tm[1], +tm[2], 0) : DateTime.dateOnly(y, m, d);
					}
					const t = { kind: 'field', anchorEl, field: { value: v, label: (opts && opts.label) || 'Date', onPick } };
					this.fieldTarget = t;
					try { this.openPicker(); } finally { this.fieldTarget = null; }
					const pop = this.pop;
					if (!pop) return () => {};
					pop.__rsField = true;
					for (const sel of ['.rs-repbtn', '.rs-addend']) { const el = pop.querySelector(sel); if (el) el.style.display = 'none'; }
					this.place(pop, t);
					return () => { if (this.pop === pop) this.closePicker(); };
				},
			};
		} catch (e) {}
		/* The repeat ENGINE for other plugins (Habits, 2026-10-04): which days a PAGE's
		 * rule schedules, asked of this engine instead of a fork of it. Same
		 * shared-runtime contract as the date box: data plus the owner's callbacks,
		 * YMD integers in and out, null when the page has no schedule-based rule
		 * ("after completion" rules have no fixed days, so matches/next answer null). */
		try {
			const ruleOf = (guid) => { const pr = this.pageRuleFor(guid); return pr && pr.rule && pr.rule.f ? pr.rule : null; };
			window.__rsRecur = {
				contract: 1, owner: 'supertask',
				/* every page rule as stored, keyed by record guid (copies inside their
				 * original's `copies`). Read it again on window 'rs-rules-changed'.
				 * Since 2026-10-28 the rules live in a hidden store, and rs_prefs.pageRules
				 * is a copy that is only refreshed when settings are saved. */
				rules: () => JSON.parse(JSON.stringify(this.pageRules || {})),
				rule: (guid) => { const r = ruleOf(guid); return r ? { label: recurLabel(r), f: r.f, n: r.n || 1, wd: r.wd || null, a: r.a || null, u: r.u || null, from: r.from || 'a', dp: r.dp || null, sp: r.sp || null, dv: r.dv || null, rv: r.rv || null } : null; },
				next: (guid, fromYmd) => { const r = ruleOf(guid); if (!r || r.from === 'c') return null; return recurNext(r, +fromYmd) || null; },
				matches: (guid, ymd) => { const r = ruleOf(guid); if (!r || r.from === 'c') return null; return recurMatches(r, +ymd); },
				/* Habits switches a habit off and on (2026-10-04, stage 3). clear() removes a page's rule
				 * exactly as the date box's "Never" does (series copies reconciled, the rule deleted, prefs
				 * saved, which drops the glyph everywhere) and hands back a copy of the stored rule; the
				 * delete is synchronous, so a status write right after it is no longer a tick. restore()
				 * stores such a rule again on its own anchor, and refuses when the page already has a rule
				 * (one set in the meantime wins). Both write the rule store, which reloads nothing. */
				clear: (guid) => {
					const pr = this.pageRuleFor(guid);
					if (!pr || !pr.rule) return null;
					const snap = JSON.parse(JSON.stringify(pr.rule));
					const originRec = this.data.getRecord(pr.origin);
					delete this.pageRules[pr.origin];
					(async () => {
						if (originRec) { try { await this.reconcilePageSeries(originRec, { ...JSON.parse(JSON.stringify(snap)), tr: null }); } catch (e) {} }
						await this.saveRules([rsStoreKey(pr.origin)]);
					})();
					return snap;
				},
				restore: (guid, rule) => {
					if (!guid || !rule || typeof rule !== 'object' || !rule.f) return false;
					if (this.pageRuleFor(guid)) return false;
					const r = { ...JSON.parse(JSON.stringify(rule)), copies: {} };
					this.pageRules[guid] = r;
					const rec = this.data.getRecord(guid);
					(async () => {
						if (rec && rsIsTrail(r)) { try { await this.reconcilePageSeries(rec, r); } catch (e) {} }
						await this.saveRules([rsStoreKey(guid)]);
					})();
					return true;
				},
				/* Reading (2026-10-11): create OR replace a page's rule in one step, one store write. The
				 * caller hands the whole rule, status wiring included (dp, sp, dv, rv). A forward trail is
				 * refused: replacing one would leave its laid-out copies behind. */
				put: (guid, rule) => {
					if (!guid || !rule || typeof rule !== 'object' || !rule.f || rsIsTrail(rule)) return false;
					const prev = this.pageRuleFor(guid);
					if (prev && rsIsTrail(prev.rule)) return false;
					if (rule.rv && rule.rv === rule.dv) return false; /* would re-advance on every edit */
					this.pageRules[guid] = { ...JSON.parse(JSON.stringify(rule)), copies: {} };
					this.saveRules([rsStoreKey(guid)]);
					return true;
				},
			};
		} catch (e) {}
		/* the move to the rule store reloads us through savePrefs; re-make the
		 * offer it took with it, once the UI is there to show it */
		setTimeout(() => { try { this.reofferPageUndo(); } catch (e) {} }, 600);
		/* Session cache guid → rule (or null): the desktop client's in-memory
		 * state can DROP props.rs_recur right after our own writes to a line
		 * (mobile, which merely syncs, keeps it — his report). The cache
		 * overrides the state scan in refreshRepeatStyle so the glyph survives,
		 * and backs readRule so the picker cannot show "Never" for a line we
		 * KNOW carries a rule — committing from that lie would wipe the rule. */
		this.recurKnown = new Map();
		this.progKnown = new Map();
		this.progOffsets = new Map();
		/* guids that currently show a progress bar; drives the ⋯ chip */
		this.progLit = new Set();
		/* last known bar counts, per client, so the other surfaces can paint
		 * before the source page is loaded — see loadProgCache */
		this.loadProgCache();
		this.loadSubCache();
		/* page checkboxes (his 2026-08-13 feature): per-record overlay boxes.
		 * pcWire: collGuid -> wiring or null (null = resolved, unusable);
		 * pcPend: optimistic overlay on the property (props-loss doctrine). */

		this.pageCheckCfg = {};
		this.pcWire = new Map();
		this.pcPend = new Map();
		this.pcColNames = {};
		this.tbWire = new Map(); /* page-timeblock value maps, per collection+field */
		/* the box is drawn INLINE, as a ::before in the line's own text flow —
		 * his correction after v1: a floating box sat outside the editor. A
		 * pseudo-element scrolls and indents with the line for free, and it can
		 * wear Thymer's own --ed-check-* variables so it is pixel-identical to
		 * a todo's checkbox. Clicks are taken by a window-CAPTURE intercept
		 * over the box's band (the proven inline-link pattern) — capture runs
		 * before the editor's own element handlers, so a swallowed press never
		 * places the caret or follows the reference. */
		this.pcStyle = document.createElement('style');
		document.head.appendChild(this.pcStyle);
		this.pcLit = new Map(); /* domGuid -> {recGuid, checked} */
		this.pcPress = (e) => {
			const hit = this.pcHitTest(e);
			if (!hit) return;
			e.preventDefault(); e.stopPropagation();
			if (e.stopImmediatePropagation) e.stopImmediatePropagation();
			if (e.type === 'pointerdown') this.pcToggle(hit.g, hit.info).catch(() => {});
		};
		window.addEventListener('pointerdown', this.pcPress, true);
		window.addEventListener('pointerup', this.pcPress, true);
		window.addEventListener('click', this.pcPress, true);
		this.pcFillNames(); /* so Settings shows real collection names, not guid tails */
		/* guid → {to, at}: the last advance we performed. Third layer of the
		 * no-double-advance defence (with the recurBusy burst guard and the
		 * status re-check): a replayed done-event whose line already sits on
		 * the date we just moved it to is a replay, not a new tick. */
		this.lastAdvance = new Map();
		/* heading guid → order conf: same transient-props insurance as recurKnown */
		this.orderKnown = new Map();
		/* bin guid → key: the writing client can transiently lose rs_sweep_bin
		 * off a collector it just created — teardown then no longer recognises
		 * it as ours and leaves it behind (his In Progress leftover) */
		this.binKnown = new Map();

		/* Preferences: timeblock slots (per-user hashtags for ⌘1–9) and the
		 * done-sweep switch. Seeded synchronously from the localStorage mirror,
		 * reconciled by rev against config custom.rs_prefs when it loads —
		 * config alone is not enough (web never round-trips custom, and a
		 * config-file deploy wipes it; see THYMER-LESSONS §2). */
		this.tbSlots = TIMEBLOCK_DEFAULT_SLOTS.slice();
		this.prefsRev = 0;
		/* GLOBAL grouping (settings): the statuses every heading without an
		 * explicit rs_order groups automatically. Empty = off (the default) —
		 * the ticked statuses ARE the switch; a separate master toggle read
		 * as "select all" and was dropped (his 0.16.3 report). */
		this.globalBins = [];
		/* global default for the per-heading progress bar (rs_prefs.progress) */
		this.progressGlobal = false;
		/* the same switch for parent TODOS, kept separate (his call): a bar on
		 * every heading and a bar on every sub-checklist are different appetites */
		this.progressTodos = false;
		this.indentGroups = true;
		/* time spent (RsTime): off until he turns it on in Settings */
		this.timeOn = false;
		this.timeStopDone = true;
		this.timeAsk = 4;
		this.timeLog = null;
		this.time = new RsTime(this);
		/* Spirit Animals (RsParty): off until turned on in Settings */
		this.partyMode = 'off';
		this.partyOff = [];
		this.party = new RsParty(this);
		/* WHICH DATE A PAGE MOVES (his 2026-10-10 ask): one property NAME for
		 * every collection, plus exceptions per collection ({guid: {f, l}},
		 * field id and its label) for one that calls its date something else,
		 * like his Calendar's When */
		this.dueName = DUE_DATE_FIELD;
		this.dueByColl = {};
		/* filled from the plugin's own config on load; '' until then */
		this.pluginVersion = '';
		/* PAGE RECURRENCE rules, keyed by record guid — records have no meta-
		 * property API in the sandbox (bundle-verified), so the rules live in
		 * a hidden store of our own (RS_STORE; before its move, in
		 * custom.rs_prefs.pageRules). Writes happen ONLY on rule edits,
		 * never on an advance: the advance derives everything from the
		 * record's live property values. Rule shape = the engine fields plus
		 * dp (date field id), sp (status field id, optional), dv (the value
		 * of sp that means done), rv (reset value; empty = clear), tr, and
		 * copies {ymd: recordGuid} for the forward-trail series. */
		this.pageRules = {};
		/* last-used field choices per collection — DEFAULTS for the pickers,
		 * never a forced wiring (his 1.2.2 verdict) */
		this.pageDefaults = {};
		/* the rule store (see RS_STORE): moved = rs_prefs says so; ready = read */
		this.rulesInStore = false;
		this.rulesReady = false;
		this.rulesPending = new Set();
		this.ruleRecs = new Map();
		this.ruleBlank = [];
		this.applySlots(this.tbSlots);
		/* THE MIRROR IS PER WORKSPACE (his 2026-11-04 loss). localStorage is
		 * per ORIGIN and every workspace on a device shares one, so the old
		 * single key 'rs_prefs' carried one workspace's settings into the
		 * next: a save in Experiments (newer rev) beat his own synced config,
		 * Settings then dropped Experiments' collections as dead, and the
		 * close-time save wrote that copy over his workspace, his Checkboxes
		 * rule for every page with it. Each workspace has its own key now;
		 * the old shared one is a last resort (see loadPrefsFromConfig). */
		this.prefsKey = rsPrefsKey(this.rsWorkspace());
		try {
			const ls = this.prefsKey ? JSON.parse(localStorage.getItem(this.prefsKey) || 'null') : null;
			if (ls && rsPrefsMine(ls, this.rsWorkspace())) this.applyPrefs(ls);
		} catch (e) {}
		/* savePrefs waits for this: nothing is written before the workspace's
		 * own settings are in */
		this.prefsLoad = this.loadPrefsFromConfig();
		this.prefsLoad.then(() => this.timeSync());
		this.party.start();
		this.loadRuleStore();
		this.sweepPending = new Set();
		this.sweepArrival = new Map();
		/* arrival sweeps skipped because the caret sat on the line — re-tried
		 * once the caret has moved on (see drainDeferredArrivals) */
		this.deferredArrivals = new Set();
		/* heading guid → children signature, for the state-driven arrival scan */
		this.sectionSig = new Map();
		/* EACH registration in its own try — one stale event name must not
		 * silently kill the ones after it (types.d.ts is stale in places) */
		try {
			this.recurHandler = this.events.on('lineitem.updated', (ev) => this.onLineUpdated(ev), { collection: '*' });
		} catch (e) {}
		/* ARRIVALS: a line moved or created under an ordered heading (Move To,
		 * Quick Capture, typing) fires no status-change event, so it stranded
		 * below the collectors (his report). These events are the PRECISE
		 * hook when they fire; arrivalScan() on the refresh cycle is the
		 * belt-and-braces that works even if they never do. */
		try {
			this.moveHandler = this.events.on('lineitem.moved', (ev) => {
				if (ev && ev.lineItemGuid) this.scheduleSweep(ev.lineItemGuid, true);
				this.scheduleBinGC();
			}, { collection: '*' });
		} catch (e) {}
		try {
			this.createHandler = this.events.on('lineitem.created', (ev) => {
				if (ev && ev.lineItemGuid) this.scheduleSweep(ev.lineItemGuid, true);
			}, { collection: '*' });
		} catch (e) {}
		try {
			/* DELETING a task fires neither updated nor moved — without this
			 * an emptied collector survived its last child (his report) */
			this.deleteHandler = this.events.on('lineitem.deleted', () => this.scheduleBinGC(), { collection: '*' });
		} catch (e) {}
		try {
			this.recordHandler = this.events.on('record.updated', (ev) => this.onRecordUpdated(ev).catch(() => {}), { collection: '*' });
		} catch (e) {}
		this.pop = null;

		/* EVICT OUR OWN EARLIER SHEET. A hot reload runs onLoad again, and until
		 * 2026-08-15 nothing removed the previous <style> — so old rules stayed
		 * in the document and, being unrelated selectors, sometimes OUTRANKED
		 * the new ones. That is exactly why his panel kept rendering #212126
		 * after the background was changed: a stale `html.is-dark .rs-panel`
		 * (0,2,1) beat the new bare `.rs-panel` (0,1,0), whatever the order.
		 * Every iteration since had been measuring a document with two of us
		 * in it.
		 * The eviction matches on CONTENT, not on a marker attribute: a sheet
		 * left by a build that predates the marker could never carry it, and that
		 * is exactly the copy that has to go. `.rs-p-secbox` is ours alone and is
		 * in every version of this stylesheet up to the 2026-10-06 settings
		 * redesign, `.rs-set-nav` in every one since, while our OTHER sheets
		 * (per-guid rules for glyphs, bars, checkboxes) contain neither. */
		try {
			for (const el of document.querySelectorAll('style')) {
				if (/\.rs-p-secbox\b|\.rs-set-nav\b/.test(el.textContent || '')) el.remove();
			}
		} catch (e) {}
		this.style = document.createElement('style');
		this.style.setAttribute('data-rs-supertask', '1');
		this.style.textContent = CSS + (typeof rsMENU_CSS === 'string' ? rsMENU_CSS : '');
		document.head.appendChild(this.style);
		this.refreshMenuColors();
		/* THEME SWITCHES AT RUNTIME (his 2026-08-10 report: the box went light
		 * but its menus stayed dark). The colours below are computed from the
		 * live background, so they MUST be recomputed whenever the theme
		 * changes — a value sampled once at load is stale the moment he
		 * switches. Thymer fires `themecsschange` on document (bundle-read);
		 * the attribute observer is the belt-and-braces half, since a theme
		 * swap always restamps html[data-theme]. Every popover ALSO refreshes
		 * on open, so even if both signals were missed the surface is right
		 * at the moment it is drawn. */
		/* DEBOUNCED, and never on a bare class change: Thymer toggles classes
		 * on <html> constantly (is-keyboard-editing, is-pointer-selecting,
		 * is-alt-key-down), so watching `class` ran a full workspace rescan on
		 * every keystroke and wedged the plugin — no glyphs, no bars at all.
		 * The theme itself lands on data-theme, which is the only attribute
		 * worth watching. */
		this.themeHandler = () => {
			if (this.themeTimer) clearTimeout(this.themeTimer);
			this.themeTimer = setTimeout(() => { this.themeTimer = null; this.themeApply(); }, 120);
		};
		this.themeApply = () => {
			this.refreshMenuColors();
			/* a theme swap changes font metrics, so every measured position is
			 * stale: the progress bars carry a measured indent (his report: a
			 * decoration on a line jumped once the theme changed). The ⋯ chips
			 * are re-measured by the View Options plugin, which watches the
			 * theme itself. */
			if (!this.dead) { try { this.refreshProgressStyle(); } catch (e) {} }
			/* the page checkbox copies the native check's measured px, so it
			 * is stale for the same reason — and so is the icon-ink shift,
			 * which is measured in the very font the theme just swapped */
			this.pcM = null;
			this.pcGl = null; /* per-state glyph scale, read off the live cascade */
			this.pcInk = null; /* a WeakMap of per-listview measurements */
			this.pcRetry = 0; /* a theme swap earns the deferred pass a fresh budget */
			if (!this.dead) { try { this.refreshPageChecks(); } catch (e) {} }
			this.time.ink = null;
			if (!this.dead) { try { this.time.refresh(); } catch (e) {} }
		};
		try { document.addEventListener('themecsschange', this.themeHandler); } catch (e) {}
		try {
			this.themeObserver = new MutationObserver(this.themeHandler);
			this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
		} catch (e) {}

		this.hotkeyHandler = (e) => {
			/* arrival sweeps use this to tell TYPING from a merely parked
			 * caret — see the arrival guard in sweep() */
			this.lastKeyAt = Date.now();
			const act = this.match(e);
			/* never swallow keys typed into our own box — except the ⌘⇧S toggle,
			 * which closes the box from anywhere, focus included */
			if (this.pop && this.pop.contains(e.target)) {
				if (act && act.kind === 'pick') { e.preventDefault(); e.stopPropagation(); if (this.cancelPicker) this.cancelPicker(); }
				return;
			}
			/* Enter on the page's date row opens the date box, not Thymer's
			 * picker (see dueRowRecord) */
			if (!act && e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !this.pop) {
				const t = this.focusedDueRow();
				if (t) { e.preventDefault(); e.stopPropagation(); this.openPageDate(t); return; }
			}
			if (!act) return;
			e.preventDefault();
			e.stopPropagation();
			this.run(act);
		};
		window.addEventListener('keydown', this.hotkeyHandler, true);
		/* a click or tap on the page's date row: the date box instead of
		 * Thymer's picker. The press is swallowed too, or Thymer opens its
		 * own editor on it before the click arrives. */
		this.dueRowHandler = (e) => {
			if (e.button !== undefined && e.button !== 0) return;
			const row = e.target && e.target.closest ? e.target.closest('.page-props-row, .page-prop-pill') : null;
			const rec = row ? this.dueRowRecord(row) : null;
			if (!rec) return;
			e.preventDefault();
			e.stopPropagation();
			if (e.type === 'click') this.openPageDate({ kind: 'record', guid: rec.guid, domGuid: rec.guid, anchorEl: this.dueRowAnchor(row) });
		};
		for (const ty of ['pointerdown', 'mousedown', 'click']) window.addEventListener(ty, this.dueRowHandler, true);

		this.repStyle = document.createElement('style');
		document.head.appendChild(this.repStyle);
		this.refreshRepeatStyle();

		/* collector-row cosmetics (icon/text alignment), guid-keyed like the
		 * repeat glyph — a stylesheet, never a touched line */
		this.binStyle = document.createElement('style');
		document.head.appendChild(this.binStyle);
		this.refreshBinStyle();

		/* per-heading progress bars, same guid-keyed stylesheet discipline */
		this.progStyle = document.createElement('style');
		document.head.appendChild(this.progStyle);
		/* the sub-task glyph gets its OWN sheet — it changes far less often
		 * than the counts, and it must not fight the bar for pseudo-elements
		 * (see loadSubCache). Created before the first refresh, which fills it. */
		this.subStyle = document.createElement('style');
		document.head.appendChild(this.subStyle);
		this.refreshProgressStyle();

		/* Rows appearing OUTSIDE lineitem.updated — a live search rendering its
		 * virtual rows, a page opening — need a repeat-style rebuild too, or the
		 * glyph never shows there. The observer only ever regenerates our own
		 * stylesheet (the doctrine forbids touching LINES, and refreshRepeatStyle
		 * no-ops when the CSS is unchanged); the filter skips the span-level
		 * mutations typing produces, so nothing runs per keystroke. */
		this.domObserver = new MutationObserver((muts) => {
			for (const m of muts) {
				/* removed rows matter too: folding a section can REMOVE its
				 * rows, and a stale ⋯ chip floated over whatever took the
				 * heading's place (his fold report). .matches works on
				 * detached nodes. */
				for (const list of [m.addedNodes, m.removedNodes]) {
					for (const n of list) {
						if (n.nodeType !== 1) continue;
						if ((n.matches && n.matches('.listitem, .tasks-view-row'))
							|| (n.querySelector && n.querySelector('.listitem, .tasks-view-row'))) {
							this.scheduleRepeatRefresh();
							return;
						}
					}
				}
			}
		});
		this.domObserver.observe(document.body, { childList: true, subtree: true });

		/* THE SHARED VIEW OPTIONS MENU. The ⋯ chip and everything behind it
		 * belong to the View Options plugin; we contribute one provider record
		 * and it does the rendering. Registering REPLACES any record with our
		 * id, which is what keeps a hot reload from duplicating our rows, and
		 * it pokes the renderer so the chip appears at once. With View Options
		 * not installed this is a no-op and no chip ever appears. */
		try { rsVoRegister(this.voProvider()); } catch (e) {}
		/* the deferred-arrival drain used to ride the chip's own pointerup
		 * listener; the chip has no listener of ours any more, so it keeps its
		 * own (caret moves are only observable after a pointer release) */
		this.arrivalScroll = () => {
			if (this.arrivalPending) return;
			this.arrivalPending = true;
			setTimeout(() => {
				this.arrivalPending = false;
				if (this.dead) return;
				this.drainDeferredArrivals();
			}, 120);
		};
		window.addEventListener('pointerup', this.arrivalScroll, true);

		/* once the app settles: upgrade pre-v0.16.0 text collectors to H5
		 * headings, then re-fold every Done group (it always STARTS collapsed;
		 * an unfold mid-session is respected until the next load) */
		setTimeout(() => {
			if (this.dead) return;
			const after = () => {
				if (this.dead) return;
				this.collapseDoneBins();
				this.relabelBins().catch(() => {});
				this.scheduleBinGC(); /* also re-seats collectors on rank changes */
			};
			this.upgradeBins().then(after).catch(after);
		}, 2000);

		this.pcCat = null; /* the catalog gained an `icon` field — never serve a stale shape */
		this.rsReclaimCommands(); /* before registering ours, take back the old set */
		this.cmd = this.rsCmd({
			/* ti-calendar-clock is NOT in Thymer's Tabler subset (0 hits in
			 * appui.css) — it rendered blank; calendar-bolt exists */
			label: 'Supertask: Set a Date',
			icon: 'ti-calendar-bolt',
			onSelected: () => this.openPicker(),
		});
		this.cmd2 = this.rsCmd({
			label: 'Supertask: Shortcuts',
			icon: 'ti-keyboard',
			onSelected: () => this.showShortcuts(),
		});
		this.cmd3 = this.rsCmd({
			label: 'Supertask: Settings',
			icon: 'ti-tags',
			onSelected: () => this.openSettings(),
		});
		this.cmdProg = this.rsCmd({
			label: 'Supertask: Progress Bar',
			icon: 'ti-progress',
			onSelected: () => this.toggleProgress().catch(() => {}),
		});
		this.cmd5 = this.rsCmd({
			label: 'Supertask: Group by Status',
			icon: 'ti-list-search',
			onSelected: () => this.toggleOrder({ m: 'g', k: ORDER_BINS.map((b) => b.key) }).catch(() => {}),
		});
		this.cmd6 = this.rsCmd({
			label: 'Supertask: Order by Status',
			icon: 'ti-list-search',
			onSelected: () => this.toggleOrder({ m: 's', k: [] }).catch(() => {}),
		});
		this.cmd7 = this.rsCmd({
			label: 'Supertask: Group Done Tasks',
			icon: 'ti-check',
			onSelected: () => this.toggleOrder({ m: 'g', k: ['done'] }).catch(() => {}),
		});
		this.cmd8 = this.rsCmd({
			label: 'Supertask: Group by Hashtags',
			icon: 'ti-tag',
			/* preset built at CLICK time so it always reflects the current
			 * ⌘1-9 slots from settings */
			onSelected: () => this.toggleOrder({ m: 'h', k: (this.tbSlots || []).filter(Boolean).map((s) => s.tag).concat(['tasks', 'done']) }).catch(() => {}),
		});
	}

	/* EVERY palette command, tracked so onUnload can take it back. A hot reload
	 * runs onLoad again; nothing was removing the previous registrations, so
	 * each reload added a full duplicate set of Supertask commands to the
	 * palette (his 2026-08-15 report: five copies of everything after a session
	 * of deploys). The handle's `remove()` is undocumented — types.d.ts does not
	 * list it — but it is there at runtime, verified on the live object. */
	rsCmd(opts) {
		const c = this.ui.addCommandPaletteCommand(opts);
		(this.cmds || (this.cmds = [])).push(c);
		try { (window.__rsCmds || (window.__rsCmds = [])).push(c); } catch (e) {}
		return c;
	}

	/* TAKE BACK EVERY COMMAND A PREVIOUS INSTANCE LEFT BEHIND.
	 * Doing this in onUnload was not enough: a hot reload builds a NEW instance
	 * and does not appear to unload the old one, so that path never ran and each
	 * deploy still added a full duplicate set — every Supertask command several
	 * times over, each copy bound to a DEAD instance, so picking one ran old
	 * code. The register therefore lives on `window`, outside any instance,
	 * exactly like the stylesheet eviction: whoever loads next owns the cleanup.
	 * onUnload still clears it as well, for the genuine disable/remove case. */
	rsReclaimCommands() {
		let list = [];
		try { list = window.__rsCmds || []; } catch (e) { return; }
		for (const c of list) { try { if (c && c.remove) c.remove(); } catch (e) {} }
		try { window.__rsCmds = []; } catch (e) {}
	}

	onUnload() {
		this.dead = true; /* pending sweep/unsweep timers check this */
		for (const c of (this.cmds || [])) { try { if (c && c.remove) c.remove(); } catch (e) {} }
		this.cmds = null;
		try { window.__rsCmds = []; } catch (e) {}
		try { if (window.__rsDateBox && window.__rsDateBox.owner === 'supertask') delete window.__rsDateBox; } catch (e) {}
		try { if (window.__rsRecur && window.__rsRecur.owner === 'supertask') delete window.__rsRecur; } catch (e) {}
		try { this.time.stop(); } catch (e) {}
		try { this.party.stop(); } catch (e) {}
		try { if (window.__rsTime && window.__rsTime.owner === 'supertask') delete window.__rsTime; } catch (e) {}
		this.closeSettings();
		this.closePicker();
		try { if (this.recurHandler) this.events.off(this.recurHandler); } catch (e) {}
		try { if (this.moveHandler) this.events.off(this.moveHandler); } catch (e) {}
		try { if (this.createHandler) this.events.off(this.createHandler); } catch (e) {}
		try { if (this.deleteHandler) this.events.off(this.deleteHandler); } catch (e) {}
		try { if (this.recordHandler) this.events.off(this.recordHandler); } catch (e) {}
		try { if (this.themeHandler) document.removeEventListener('themecsschange', this.themeHandler); } catch (e) {}
		this.themeHandler = null;
		this.themeApply = null;
		try { if (this.themeTimer) clearTimeout(this.themeTimer); } catch (e) {}
		this.themeTimer = null;
		try { if (this.themeObserver) this.themeObserver.disconnect(); } catch (e) {}
		this.themeObserver = null;
		try { if (this.domObserver) this.domObserver.disconnect(); } catch (e) {}
		this.domObserver = null;
		this.recurKnown = null;
		this.progKnown = null;
		this.progOffsets = null;
		this.progRemembered = null;
		this.progLit = null;
		this.subKnown = null;
		this.subRemembered = null;
		try { window.removeEventListener('pointerdown', this.pcPress, true); } catch (e) {}
		try { window.removeEventListener('pointerup', this.pcPress, true); } catch (e) {}
		try { window.removeEventListener('click', this.pcPress, true); } catch (e) {}
		try { if (this.pcAgain) clearTimeout(this.pcAgain); } catch (e) {}
		this.pcAgain = null;
		try { if (this.pcStyle) this.pcStyle.remove(); } catch (e) {}
		this.pcStyle = null;
		this.pcLit = null;
		this.pcWire = null;
		this.pcPend = null;
		this.tbWire = null;
		this.pcM = null;
		this.pcInk = null;
		this.progTried = null;
		this.progQueue = null;
		this.lastAdvance = null;
		this.orderKnown = null;
		this.binKnown = null;
		this.voPending = null;
		try { if (this.repStyle) this.repStyle.remove(); } catch (e) {}
		try { if (this.subStyle) this.subStyle.remove(); } catch (e) {}
		this.subStyle = null;
		this.repStyle = null;
		try { if (this.binStyle) this.binStyle.remove(); } catch (e) {}
		this.binStyle = null;
		try { if (this.progStyle) this.progStyle.remove(); } catch (e) {}
		this.progStyle = null;
		if (this.hotkeyHandler) {
			window.removeEventListener('keydown', this.hotkeyHandler, true);
			this.hotkeyHandler = null;
		}
		if (this.dueRowHandler) {
			for (const ty of ['pointerdown', 'mousedown', 'click']) window.removeEventListener(ty, this.dueRowHandler, true);
			this.dueRowHandler = null;
		}
		/* Leave the shared menu: drop our provider by id, so our rows go and
		 * View Options repaints without them. Safe on an instance whose onLoad
		 * never ran — the snippet guards that itself. */
		try { rsVoUnregister(RS_VO_ID); } catch (e) {}
		if (this.arrivalScroll) {
			window.removeEventListener('pointerup', this.arrivalScroll, true);
			this.arrivalScroll = null;
		}
		try { if (this.style) this.style.remove(); } catch (e) {}
		try { if (this.cmd) this.cmd.remove(); } catch (e) {}
		try { if (this.cmd2) this.cmd2.remove(); } catch (e) {}
		try { if (this.cmd3) this.cmd3.remove(); } catch (e) {}
		try { if (this.cmd5) this.cmd5.remove(); } catch (e) {}
		try { if (this.cmd6) this.cmd6.remove(); } catch (e) {}
		try { if (this.cmd7) this.cmd7.remove(); } catch (e) {}
		try { if (this.cmd8) this.cmd8.remove(); } catch (e) {}
		this.style = this.cmd = this.cmd2 = this.cmd3 = this.cmd5 = this.cmd6 = this.cmd7 = this.cmd8 = null;
	}

	// ---- key matching -------------------------------------------------------

	/* Ctrl is required and Meta must be absent, so ⌘-anything keeps its meaning.
	 * Everything matches on e.code: ⌃⇧2 reports e.key "@" on a Swedish layout and
	 * something else again elsewhere, but always e.code "Digit2". */
	match(e) {
		const code = e.code;
		/* one modifier family per JOB, exclusive guards throughout. Mac:
		 * ⌘=hashtags/box, ⌃=status/nudge. PC: Ctrl=hashtags/box, Alt=
		 * status/nudge (Ctrl+± is Electron zoom there, and Win/Meta belongs
		 * to the OS). Digits and S match on e.code so keyboard layout is
		 * irrelevant; the nudges match the CHARACTER (+/=/-/_) because on
		 * Swedish Pro those caps sit elsewhere than on US. Same chord again
		 * clears (hashtags and statuses alike). */
		const tagMod = IS_MAC
			? (e.metaKey && !e.ctrlKey && !e.altKey)
			: (e.ctrlKey && !e.metaKey && !e.altKey);
		const statusMod = IS_MAC
			? (e.ctrlKey && !e.metaKey && !e.altKey)
			: (e.altKey && !e.metaKey && !e.ctrlKey);

		/* ⌘0 CLEARS THE TIMEBLOCK. Claimed here, in capture, so Thymer's own
		 * ⌘0 (which opens the sidebar) never sees it; he has the sidebar on ⌘S
		 * and asked for exactly this trade. */
		if (tagMod && !e.shiftKey && code === 'Digit0') return { kind: 'tbclear' };
		if (tagMod && !e.shiftKey) {
			const tb = (this.timeblocks || TIMEBLOCKS).find((t) => t.code === code);
			if (tb) return { kind: 'timeblock', tb };
		}
		if (tagMod && e.shiftKey && code === 'KeyS') return { kind: 'pick' };

		if (!statusMod) return null;
		if (this.timeOn && !e.shiftKey && code === 'KeyT') return { kind: 'clock' };
		if (!e.shiftKey && /^Digit[0-9]$/.test(code)) {
			const d = +code.slice(5);
			const key = this.statusChords()[(d === 0 ? 10 : d) - 1];
			const b = key && ORDER_BINS.find((x) => x.key === key);
			/* `key` is OUR bin key and rides along because a page has no task
			 * status to set: it has a property whose values are mapped to these
			 * same keys (see setPageStatus). `status` stays the Thymer status a
			 * LINE takes. One chord, two vocabularies. */
			if (b) return { kind: 'status', key: b.key, status: b.key === 'tasks' ? 'none' : b.statuses[0], label: b.label };
		}
		/* '?' is deliberately NOT accepted — on Swedish Pro that is Shift on
		 * the + key, and ⌃⇧? is Thymer's own fold shortcut */
		const k = e.key;
		if (k === '+' || k === '=') return { kind: 'shift', days: 1 };
		if (k === '-' || k === '_') return { kind: 'shift', days: -1 };
		return null;
	}

	async run(act) {
		/* ⌘⇧S toggles: open when closed, cancel (with the caret put back) when open */
		if (act.kind === 'pick') return this.pop ? (this.cancelPicker && this.cancelPicker()) : this.openPicker();
		if (act.kind === 'clock') { if (!this.lastClock || Date.now() - this.lastClock > 300) { this.lastClock = Date.now(); this.time.key(); } return; }
		if (this.busy) return;
		this.busy = true;
		try {
			if (act.kind === 'timeblock') await this.setTimeblock(act.tb);
			else if (act.kind === 'tbclear') await this.clearTimeblock();
			else if (act.kind === 'shift') await this.shift(act.days);
			else if (act.kind === 'status') await this.setStatus(act);
		} catch (e) {
			this.toast('Failed: ' + ((e && e.message) || e));
		} finally {
			this.busy = false;
		}
	}

	/* ⌃digit: set the status of the LINE the caret is on, or of the PAGE the
	 * chord resolves to. Same status again clears it (the timeblock toggle
	 * idiom, flagged as my call); Todo (⌃8) is an explicit clear. On a line the
	 * write fires the normal status event, so recurrence advance and the
	 * ordering sweeps run exactly as if the status was set by hand; on a page
	 * it goes through the collection's status property, see setPageStatus.
	 * Works on virtual live-search rows via editorSelection's remap. */
	async setStatus(act) {
		/* PAGES TAKE THE CHORD TOO (his 2026-08-15 ask: "det borde gå eftersom
		 * hashtags funkar både på todo's och pages"). Resolved through the very
		 * same dateTarget the ⌘digit hashtag chords use — focused collection
		 * row, page row in a live search, lone page reference — so the three
		 * chord families can never disagree about what a keypress acts on. */
		const t = this.dateTarget();
		if (t && t.err) { this.toast(t.err); return; }
		if (t && t.kind === 'record') { await this.setPageStatus(t.guid, act); return; }
		const line = t && t.kind === 'line' ? t.line : this.lineSelection();
		if (line && line.recordGuid) { await this.setPageStatus(line.recordGuid, act); return; }
		if (!line || !line.lineGuid || !line.pageGuid) { this.toast('Put the caret on a task line first.'); return; }
		const pl = await this.pageLines(line.pageGuid);
		const li = pl && pl.byG.get(line.lineGuid);
		if (!li) { this.toast('Could not read that line.'); return; }
		let cur = null;
		try { cur = await li.getTaskStatus(); } catch (e) {}
		const next = (act.status !== 'none' && cur === act.status) ? 'none' : act.status;
		let ok = false;
		try { ok = await li.setTaskStatus(next); } catch (e) {}
		if (!ok) { this.toast('That line does not take a task status.'); return; }
		this.toast(next === 'none' ? 'Status cleared' : act.label);
	}

	/* Follows the switch: on starts the clock's machinery and publishes it for
	 * Timer (window.__rsTime), off takes both away. The log is never touched. */
	timeSync() {
		if (this.dead || !this.time) return;
		if (this.timeOn) {
			this.time.start();
			window.__rsTime = this.time.contract();
			if (!this.timeCmds) this.timeCmds = [
				this.rsCmd({ label: 'Supertask: Start or Pause Clock', icon: 'ti-stopwatch', onSelected: () => this.time.key() }),
				this.rsCmd({ label: 'Supertask: Track as Project', icon: 'ti-stopwatch', onSelected: () => this.time.track() }),
				this.rsCmd({ label: 'Supertask: Time Report', icon: 'ti-stopwatch', onSelected: () => this.time.report() }),
			];
		} else {
			this.time.stop();
			try { if (window.__rsTime && window.__rsTime.owner === 'supertask') delete window.__rsTime; } catch (e) {}
			for (const c of this.timeCmds || []) { try { c.remove(); } catch (e) {} }
			this.timeCmds = null;
		}
	}

	/* a page with the clock on it changed: done by the Checkboxes rule, or by
	 * its repeat's Done When */
	/* A page's tick is a write to its status property that lands on Done. Read from the write itself: a repeating page is back
	 * to its open status a moment later. */
	async partyPage(ev, guid) {
		let done = false;
		const wrote = (id) => Object.prototype.hasOwnProperty.call(ev.properties, id);
		let st = this.pcState(guid);
		/* the first tick in a collection since the start: its status property is still being looked up */
		if (!st) { await tsbSleep(250); st = this.pcState(guid); }
		if (st && st.wire && wrote(st.wire.sp)) done = st.state === 'done';
		const rule = this.pageRules && this.pageRules[guid];
		if (!done && rule && rule.sp && rule.dv && wrote(rule.sp)) { try { done = this.pagePropValues(this.data.getRecord(guid).prop(rule.sp)).indexOf(rule.dv) >= 0; } catch (e) {} }
		if (done) this.party.done('R' + guid);
	}

	async timePageDone(guid) {
		let st = this.pcState(guid);
		if (!st) { await tsbSleep(250); st = this.pcState(guid); }
		const rule = this.pageRules && this.pageRules[guid];
		let done = !!st && (st.state === 'done' || st.state === 'canceled');
		if (!done && rule && rule.sp && rule.dv) { try { done = this.pagePropValues(this.data.getRecord(guid).prop(rule.sp)).indexOf(rule.dv) >= 0; } catch (e) {} }
		if (done) this.time.onDone('R' + guid);
	}

	// ---- preferences: timeblock slots + sweep switch ------------------------

	/* An ordered list of {tag, title}; POSITION = the ⌘digit (max 9). The
	 * TITLE is what the UI shows (rows, toasts, the shortcuts card); the tag
	 * is what lands on the line. Older prefs stored bare strings or
	 * {tag,label} — both migrate on read. */
	/* TEN FIXED SLOTS, HOLES AND ALL. The chord IS the position, so compacting
	 * the list the way this used to would make ⌘0 reachable only by filling the
	 * nine before it (his 2026-08-15 question: "1-4 och sen 0, går det?"). An
	 * empty slot is `null` and keeps its place; every consumer skips nulls. */
	applySlots(slots) {
		if (!Array.isArray(slots)) return;
		const out = new Array(TB_TAG_SLOTS).fill(null);
		const seen = new Set();
		for (let i = 0; i < Math.min(slots.length, TB_TAG_SLOTS); i++) {
			const sIn = slots[i];
			let tag = '';
			let title = '';
			if (typeof sIn === 'string') tag = sIn;
			else if (sIn) { tag = sIn.tag || ''; title = String(sIn.title || sIn.label || '').trim(); }
			tag = String(tag).trim().replace(/\s+/g, '');
			if (!tag) continue;
			if (tag[0] !== '#') tag = '#' + tag;
			if (tag.length < 2 || seen.has(tag)) continue;
			seen.add(tag);
			out[i] = { tag, title };
		}
		this.tbSlots = out;
		/* Digit0 is not a slot any more: it is Clear Timeblock */
		this.timeblocks = out.map((s2, i) => (s2
			? { code: 'Digit' + (i + 1), tag: s2.tag, label: s2.title || s2.tag.slice(1) }
			: null)).filter(Boolean);
		this.timeblockTags = new Set(out.filter(Boolean).map((s2) => s2.tag));
	}

	applyPrefs(p) {
		if (!p) return;
		if (Array.isArray(p.slots)) this.applySlots(p.slots);
		/* older prefs carried a `sweep` field — obsolete since ordering moved
		 * to per-heading rs_order meta; ignored on read */
		if (typeof p.progress === 'boolean') this.progressGlobal = p.progress;
		if (typeof p.progressTodos === 'boolean') this.progressTodos = p.progressTodos;
		if (typeof p.indentGroups === 'boolean') this.indentGroups = p.indentGroups;
		if (typeof p.timeOn === 'boolean') this.timeOn = p.timeOn;
		if (typeof p.timeStopDone === 'boolean') this.timeStopDone = p.timeStopDone;
		if (typeof p.timeAsk === 'number') this.timeAsk = p.timeAsk;
		if (typeof p.timeLog === 'string') this.timeLog = p.timeLog;
		if (RS_PARTY_MODES.some((m) => m[0] === p.partyMode)) this.partyMode = p.partyMode;
		if (Array.isArray(p.partyOff)) this.partyOff = p.partyOff.filter((k) => RS_PARTY.some((x) => x.k === k));
		if (typeof p.dueName === 'string' && p.dueName.trim()) this.dueName = p.dueName.trim();
		if (p.dueByColl && typeof p.dueByColl === 'object') this.dueByColl = p.dueByColl;
		if (p.pageCheckCfg && typeof p.pageCheckCfg === 'object') this.pageCheckCfg = p.pageCheckCfg;
		if (p.pageCheckGlobal && typeof p.pageCheckGlobal === 'object') this.pageCheckGlobal = p.pageCheckGlobal;
		if (Array.isArray(p.statusOrder)) this.statusOrder = rsStatusOrder(p.statusOrder);
		if (typeof p.pageCheckGlobalOn === 'boolean') this.pageCheckGlobalOn = p.pageCheckGlobalOn;
		if (Array.isArray(p.globalBins)) {
			this.globalBins = p.globalBins.filter((k) => ORDER_BINS.some((b) => b.key === k));
		}
		/* once the store has been read, rs_prefs' copy of the rules is Timer's, never ours */
		if (p.rulesInStore === true) this.rulesInStore = true;
		if (!this.rulesReady && p.pageRules && typeof p.pageRules === 'object') this.pageRules = p.pageRules;
		if (!this.rulesReady && p.pageDefaults && typeof p.pageDefaults === 'object') this.pageDefaults = p.pageDefaults;
		/* THE RETIRED "ON ALL PAGES" SWITCH (2026-08-15). His verdict was "den
		 * gör ju inget" — it did, but invisibly: it put a checkbox on every
		 * collection whose repeat wiring happened to be known, and nothing on
		 * screen ever said which ones those were. Deleting it outright would
		 * have silently taken the box off those pages, so it is ADOPTED
		 * instead: each wired-but-unconfigured collection becomes a real row
		 * in Settings, visible and editable. In memory only — the next save
		 * writes the rows out and the flag is gone for good. Runs after
		 * pageDefaults is read, and after pageCheckCfg, so an explicit
		 * configuration always wins. */
		if (p.pageChecks === true) {
			const cfg = this.pcCfg();
			for (const g of Object.keys(this.pageDefaults || {})) {
				const d = this.pageDefaults[g];
				if (cfg[g] || !d || !d.sp || !d.dv) continue;
				cfg[g] = {
					sp: d.sp,
					on: [String(d.dv)],
					off: d.rv && d.rv !== d.dv ? [String(d.rv)] : [],
				};
			}
		}
		/* legacy master switch (v0.16.2/0.16.3): off meant off regardless of
		 * the stored choices; on with no stored choices meant Done only */
		if (p.doneGlobal === false) this.globalBins = [];
		else if (p.doneGlobal === true && !Array.isArray(p.globalBins)) this.globalBins = ['done'];
		this.prefsRev = Math.max(this.prefsRev || 0, p.rev || 0);
	}

	async loadPrefsFromConfig() {
		try {
			const all = await this.data.getAllGlobalPlugins();
			const me = (all || []).find((g) => g && g.getGuid && g.getGuid() === this.getGuid());
			this.selfPluginApi = me || null;
			const conf = me && me.getConfiguration && me.getConfiguration();
			/* the deployed version, straight from the config Thymer is running —
			 * the settings heading shows it, and reading it here means there is
			 * no second copy of the number in the code to drift from plugin.json */
			if (conf && typeof conf.version === 'string') this.pluginVersion = conf.version;
			const p = conf && conf.custom && conf.custom.rs_prefs;
			/* `>=`, not `>`. The localStorage mirror is applied first and sets
			 * prefsRev, so a STRICT compare made the synced config lose every
			 * tie — and a tie is the normal case, since savePrefs stamps both
			 * copies with the same rev. That matters whenever a NEW pref is
			 * added: a mirror written by an older build simply lacks the key,
			 * applyPrefs leaves the field at its constructor default (false),
			 * and the config copy that does carry it is then discarded. The
			 * switch reads as on in Settings on one device and does nothing on
			 * another. Config is the synced, most complete copy: let it win
			 * ties. (A LOWER rev still loses, so localStorage still rescues a
			 * clobbered config.) */
			if (p && (p.rev || 0) >= (this.prefsRev || 0)) this.applyPrefs(p);
			/* The old shared mirror, only when this workspace has nothing of its
			 * own (no mirror of its own, no readable config: the web client,
			 * where custom never reads back) and it is not stamped with another
			 * workspace. Before 2026-11-04 it was the first thing read. */
			else if (!p && !this.prefsRev) {
				const old = JSON.parse(localStorage.getItem('rs_prefs') || 'null');
				if (old && rsPrefsMine(old, this.rsWorkspace())) this.applyPrefs(old);
			}
		} catch (e) {}
	}

	rsWorkspace() {
		try { const w = this.getWorkspaceGuid(); if (w) return w; } catch (e) {}
		try { return (window.g_universe && window.g_universe.workspaceGuid) || null; } catch (e) { return null; }
	}

	/* localStorage first (survives config clobbers and the web read gap), then
	 * write-through to config for other devices. NOTE: saveConfiguration
	 * reloads the plugin, so this is always the LAST thing an interaction does. */
	async savePrefs() {
		try { await this.prefsLoad; } catch (e) {}
		const p = { ws: this.rsWorkspace(), rev: Date.now(), slots: this.tbSlots, globalBins: (this.globalBins || []).slice(), progress: !!this.progressGlobal, progressTodos: !!this.progressTodos, indentGroups: this.indentGroups !== false, timeOn: !!this.timeOn, timeStopDone: this.timeStopDone !== false, timeAsk: this.timeAsk, timeLog: this.timeLog || null, partyMode: this.partyMode, partyOff: this.partyOff.slice(), dueName: this.dueName || DUE_DATE_FIELD, dueByColl: this.dueByColl || {}, statusOrder: this.statusOrder || rsStatusOrder(STATUS_SHORTCUTS), pageCheckGlobalOn: !!this.pageCheckGlobalOn, pageCheckGlobal: this.pageCheckGlobal || null, pageCheckCfg: this.pageCheckCfg || {}, pageRules: this.pageRules || {}, pageDefaults: this.pageDefaults || {}, rulesInStore: !!this.rulesInStore };
		this.prefsRev = p.rev;
		try { if (this.prefsKey) localStorage.setItem(this.prefsKey, JSON.stringify(p)); } catch (e) {}
		try {
			if (!this.selfPluginApi) await this.loadPrefsFromConfig();
			const me = this.selfPluginApi;
			if (me) {
				const conf = me.getConfiguration();
				conf.custom = conf.custom || {};
				conf.custom.rs_prefs = p;
				await me.saveConfiguration(conf);
			}
		} catch (e) {}
	}

	/* ── THE RULE STORE (see RS_STORE) ───────────────────────────────────
	 * Before the move a device reads the rules from rs_prefs exactly as it
	 * always did, and the first rule saved from the date box makes the move:
	 * every rule and the defaults into the store, 'meta' last, then ONE
	 * savePrefs that sets rulesInStore (the last reload a rule costs). After
	 * it, rs_prefs.pageRules is only a copy for Timer, which still reads it
	 * there; savePrefs keeps it current whenever settings save anyway. A
	 * device that knows the move happened waits for the store: until it has
	 * been read, nothing is written to it and what waited is kept in
	 * rulesPending (golden rule 9: not found yet is not empty). */
	ruleStoreColl(create) {
		if (this.ruleColl && !create) return Promise.resolve(this.ruleColl);
		/* a write asking while a read is looking waits for that read, then makes it */
		if (this.ruleCollBusy) return create && !this.ruleCollBusyCreate ? this.ruleCollBusy.then((c) => c || this.ruleStoreColl(true)) : this.ruleCollBusy;
		this.ruleCollBusyCreate = !!create;
		this.ruleCollBusy = tsbStoreCollection(this.data, RS_STORE, !!create).then((c) => {
			this.ruleCollBusy = null;
			if (c) { this.ruleColl = c; try { this.ruleStoreGuid = c.getGuid(); } catch (e) {} }
			return c || null;
		}).catch(() => { this.ruleCollBusy = null; return null; });
		return this.ruleCollBusy;
	}

	/* the store's text field, unpacked; '' for a blank page */
	ruleStoreText(rec) {
		try { const p = rec.prop(RS_STORE.field); return tsbUnpack((p && p.text && p.text()) || '') || ''; } catch (e) { return ''; }
	}

	/* Looks for the store at load and keeps looking while this device knows
	 * the rules are there (a client lists its collections over its first
	 * seconds); before the move a few looks are enough. A read never creates. */
	async loadRuleStore() {
		for (let i = 0; !this.dead && !this.rulesReady; i++) {
			const c = await this.ruleStoreColl(false);
			if (c) { try { tsbHideDataPages(this); } catch (e) {} await this.readRuleStore(c); return; }
			if (!this.rulesInStore && i >= 4) return;
			await tsbSleep(i < 10 ? 2000 : 30000);
		}
	}

	/* Reads every store page. True when the move is complete ('meta' there):
	 * the rules and defaults are taken from the store, and anything changed
	 * here while it was unread is kept and written. False leaves the rules
	 * alone (the store is empty, or a move was cut short). */
	async readRuleStore(c) {
		let recs = [];
		try { recs = (await Promise.resolve(c.getAllRecords())) || []; } catch (e) { return false; }
		const rules = {}, map = new Map(), blank = [];
		let defaults = null, meta = false;
		for (const r of recs) {
			let key = '';
			try { key = tsbKeyOf(r.getName() || ''); } catch (e) {}
			const raw = this.ruleStoreText(r);
			if (!key) continue;
			if (key === RS_STORE_META) { meta = true; map.set(key, r.guid); continue; }
			if (!raw) { blank.push(r.guid); continue; }
			if (map.has(key)) continue; /* two devices made the same page: the first one counts */
			let v = null;
			try { v = JSON.parse(raw); } catch (e) {}
			if (!v || typeof v !== 'object') continue;
			map.set(key, r.guid);
			if (key === RS_STORE_DEFAULTS) defaults = v;
			else if (key.startsWith('rule:')) rules[key.slice(5)] = v;
		}
		this.ruleRecs = map;
		this.ruleBlank = blank;
		if (!meta) return false;
		for (const k of this.rulesPending) {
			if (k === RS_STORE_DEFAULTS) continue;
			const g = k.slice(5);
			if (this.pageRules && this.pageRules[g]) rules[g] = this.pageRules[g]; else delete rules[g];
		}
		this.pageRules = rules;
		if (!this.rulesPending.has(RS_STORE_DEFAULTS)) this.pageDefaults = defaults || {};
		this.rulesInStore = true;
		this.rulesReady = true;
		this.rulesChanged();
		if (this.rulesPending.size) this.flushRules();
		return true;
	}

	/* Every place that changes a rule ends here with the keys it touched
	 * (rsStoreKey(guid), RS_STORE_DEFAULTS). fromUser: only the date box may
	 * make the move; a background change before it saves prefs as before. */
	saveRules(keys, fromUser) {
		for (const k of keys) if (k) this.rulesPending.add(k);
		this.rulesChanged();
		return this.flushRules(fromUser);
	}

	async flushRules(fromUser) {
		if (!this.rulesReady) {
			if (this.rulesInStore) return; /* readRuleStore writes what waited */
			if (fromUser) return this.migrateRules();
			this.rulesPending.clear();
			return this.savePrefs(); /* LAST: it reloads the plugin */
		}
		if (this.rulesFlushing) { this.rulesFlushAgain = true; return this.rulesFlushing; }
		this.rulesFlushing = (async () => {
			do {
				this.rulesFlushAgain = false;
				const keys = Array.from(this.rulesPending);
				this.rulesPending.clear();
				for (const k of keys) {
					const v = k === RS_STORE_DEFAULTS ? this.pageDefaults : (this.pageRules || {})[k.slice(5)];
					const raw = v && (k !== RS_STORE_DEFAULTS || Object.keys(v).length) ? JSON.stringify(v) : '';
					try { await this.writeRulePage(k, raw); } catch (e) { this.rulesPending.add(k); }
				}
			} while (this.rulesFlushAgain);
		})().finally(() => { this.rulesFlushing = null; });
		return this.rulesFlushing;
	}

	/* One store page written. A rule that is gone blanks its page, and the
	 * next new rule takes a blank page over (renamed) before a page is made:
	 * nothing is ever trashed, and the store does not grow with every
	 * backwards-trail tick. Pages are looked up by guid at the moment of
	 * writing, never held (a held record reads back what it was written with). */
	async writeRulePage(key, raw) {
		const had = this.ruleRecs.get(key);
		let rec = had ? this.data.getRecord(had) : null;
		if (!rec && !raw) return;
		if (!rec) {
			while (!rec && this.ruleBlank.length) rec = this.data.getRecord(this.ruleBlank.shift());
			if (rec) {
				rec.prop('Title').set([tsbPack(key)]);
			} else {
				const c = await this.ruleStoreColl(false);
				let g = null;
				try { g = c && c.createRecord(tsbPack(key)); } catch (e) {}
				/* a new record is not writable the same tick */
				for (let i = 0; i < 20 && g && !rec; i++) {
					rec = this.data.getRecord(g);
					if (!rec) await tsbSleep(120);
				}
				if (!rec) throw new Error('store page not made');
				if (rec.getName() !== tsbPack(key)) rec.prop('Title').set([tsbPack(key)]);
			}
			this.ruleRecs.set(key, rec.guid);
		}
		rec.prop(RS_STORE.field).set(raw ? tsbPack(raw) : '');
		if (!raw) { this.ruleRecs.delete(key); this.ruleBlank.push(rec.guid); }
	}

	/* THE MOVE, made by the first rule saved in the date box. The store is
	 * found or made (a user's action, golden rule 11). A store another device
	 * already filled wins: its rules are read and only this commit's change
	 * goes on top. Otherwise every rule and the defaults are written, 'meta'
	 * last, so a move cut short is simply made again. */
	migrateRules() {
		if (this.rulesMigrating) return this.rulesMigrating;
		this.rulesMigrating = (async () => {
			const c = await this.ruleStoreColl(true);
			if (!c) { this.rulesPending.clear(); return this.savePrefs(); }
			if (!(await this.readRuleStore(c))) {
				for (const g of Object.keys(this.pageRules || {})) this.rulesPending.add(rsStoreKey(g));
				this.rulesPending.add(RS_STORE_DEFAULTS);
				this.rulesReady = true;
				await this.flushRules();
				if (this.rulesPending.size) { this.rulesReady = false; return; } /* a page failed: no meta, made again next time */
				await this.writeRulePage(RS_STORE_META, JSON.stringify({ v: 1, at: Date.now() }));
				this.rulesInStore = true;
			} else if (this.rulesFlushing) await this.rulesFlushing;
			await this.savePrefs(); /* LAST: rulesInStore out to every device, the last reload */
		})().finally(() => { this.rulesMigrating = null; });
		return this.rulesMigrating;
	}

	/* A store page changed. Our own writes are local and already in memory;
	 * another device's change is read into it. True when the event was ours. */
	onRuleStoreEvent(ev) {
		if (!this.rulesReady || !this.ruleStoreGuid || !ev || !ev.recordGuid) return false;
		let rec = null, pg = null;
		try { rec = this.data.getRecord(ev.recordGuid); pg = rec && rec._getRow ? (rec._getRow() || {}).pguid : null; } catch (e) {}
		if (!pg || pg !== this.ruleStoreGuid) return false;
		if (ev.source && ev.source.isLocal) return true;
		let key = '';
		try { key = tsbKeyOf(rec.getName() || ''); } catch (e) {}
		/* a page taken over for another rule: forget what it held before */
		for (const [k, g] of this.ruleRecs) if (g === rec.guid && k !== key) this.ruleRecs.delete(k);
		const raw = this.ruleStoreText(rec);
		let v = null;
		try { v = raw ? JSON.parse(raw) : null; } catch (e) { return true; }
		if (v) { this.ruleRecs.set(key, rec.guid); this.ruleBlank = this.ruleBlank.filter((g) => g !== rec.guid); }
		else { this.ruleRecs.delete(key); if (this.ruleBlank.indexOf(rec.guid) < 0) this.ruleBlank.push(rec.guid); }
		if (key === RS_STORE_DEFAULTS) this.pageDefaults = v || {};
		else if (key.startsWith('rule:')) { if (v) this.pageRules[key.slice(5)] = v; else delete this.pageRules[key.slice(5)]; }
		this.rulesChanged();
		return true;
	}

	/* what a reload used to do for a rule change: the line and checkbox
	 * glyphs are redrawn, and other plugins hear it (__rsRecur.rules()) */
	rulesChanged() {
		try { this.scheduleRepeatRefresh(); } catch (e) {}
		try { window.dispatchEvent(new CustomEvent('rs-rules-changed')); } catch (e) {}
	}

	/* Every hashtag currently loaded in the workspace, for the tag picker. */
	knownHashtags() {
		/* THE WORKSPACE'S OWN TAG INDEX first: the list Thymer's # menu and the
		 * sidebar draw from. itemsByGuid only holds the lines loaded so far, so
		 * scanning it found 1 tag of his 101 (2026-10-06). Not plugin API: the
		 * app root reached through g_focusedComponent, names stored without
		 * the #. The scan below stays as the fallback. */
		try {
			const root = window.g_focusedComponent && window.g_focusedComponent.root;
			const ws = window.g_universe && window.g_universe.workspaceGuid;
			const tags = root && ws && typeof root.getTagsInWorkspace === 'function' ? root.getTagsInWorkspace(ws) : null;
			if (Array.isArray(tags) && tags.length) {
				return tags.filter((x) => typeof x === 'string' && x).map((x) => '#' + x)
					.sort((x, y) => x.localeCompare(y));
			}
		} catch (e) {}
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const out = new Set();
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted) continue;
			const ts = st.text_segments || [];
			for (let i = 0; i + 1 < ts.length; i += 2) {
				if (String(ts[i]) === 'hashtag' && typeof ts[i + 1] === 'string' && ts[i + 1].length > 1) out.add(ts[i + 1]);
			}
		}
		return Array.from(out).sort();
	}

	/* The settings modal: plain DOM on the box's tokens, no native selects, no
	 * panel (edits things already on screen — Parham's rule). Two sections:
	 * timeblock rows (position = ⌘digit, search-picker over the workspace's
	 * REAL hashtags, + Add, ✕ remove) and the sweep (enable switch + status
	 * GROUPS: each group = one collector heading + the statuses it gathers,
	 * so Done+Canceled or Important+In Progress can share a roof). The modal
	 * edits a DRAFT; nothing applies until Save. */
	openSettings() {
		this.closeSettings();
		const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
		const draft = { slots: this.tbSlots.slice() };
		const back = document.createElement('div');
		back.className = 'rs-back';
		const panel = document.createElement('div');
		panel.className = 'rs-settings';
		panel.setAttribute('role', 'dialog');
		panel.setAttribute('aria-label', 'Supertask settings');
		back.appendChild(panel);
		document.body.appendChild(back);
		this.settingsEls = [back];

		/* Dumb Folders' interaction model: rows are DISPLAY by default (the tag
		 * as the row's name), the pencil flips one row into edit mode, the
		 * trash removes, "+ New" in the section header adds a row in edit
		 * mode. Changes apply LIVE; the config write happens ON CLOSE, because
		 * saveConfiguration reloads the plugin and must be the last act. */
		let editIdx = -1;
		let dirty = false;

		const commitEdit = () => {
			const inp = panel.querySelector('.rs-tb-tag');
			if (!inp) { editIdx = -1; return; }
			const i = +inp.getAttribute('data-i');
			const tag = inp.value.trim();
			const titleInp = panel.querySelector('.rs-tb-title');
			const title = titleInp ? titleInp.value.trim() : '';
			draft.slots[i] = tag ? { tag, title } : null; /* a hole, never a shift */
			dirty = true;
			editIdx = -1;
			this.applySlots(draft.slots);
			draft.slots = this.tbSlots.slice(); /* read back sanitized */
		};

		/* THE 2026-10-06 REDESIGN (his OK on the Design canvas
		 * https://claude.ai/artifact/KuoE6Bfrcgb7fQcrFcWwi3): the shell Google
		 * Calendar's settings use, so the plugins read as one family. A rail of
		 * four sections replaces the four foldable frames; the section lives on
		 * the plugin so reopening lands where he left. */
		let resetScroll = false;
		const ico = (n) => '<span class="ti ' + n + '"></span>';
		const kbd = (s) => '<span class="rs-set-kbd">' + s + '</span>';
		const sw = (cls, on, label) => '<label class="rs-set-switch"><input type="checkbox" class="' + cls + '"'
			+ (on ? ' checked' : '') + ' aria-label="' + esc(label) + '"><span></span></label>';
		const swRow = (cls, on, title, sub) => '<div class="rs-set-row"><div class="rs-set-row-text">'
			+ '<div class="rs-set-row-title">' + title + '</div>'
			+ (sub ? '<div class="rs-set-row-sub">' + sub + '</div>' : '') + '</div>' + sw(cls, on, title) + '</div>';
		const cap = (label, count, cls) => '<div class="rs-set-cap">' + label
			+ (count !== undefined ? '<span class="' + (cls || '') + '">' + count + '</span>' : '') + '</div>';
		const pane = (title, lead, inner) => '<div class="rs-set-pane"><div><h2>' + title + '</h2>'
			+ '<p class="rs-set-lead">' + lead + '</p></div>' + inner + '</div>';
		/* a titled part inside a pane: Pages holds two (his 2026-10-10 call) */
		const part = (title, lead, inner) => '<div class="rs-set-part"><div><h3>' + title + '</h3>'
			+ '<p class="rs-set-lead">' + lead + '</p></div>' + inner + '</div>';
		const note = (html, cls) => '<p class="rs-set-note' + (cls ? ' ' + cls : '') + '">' + html + '</p>';
		const ib = (cls, icon, label, extra) => '<button type="button" class="rs-set-ib ' + cls + ' ti ' + icon + '"'
			+ ' aria-label="' + esc(label) + '"' + (extra || '') + '></button>';
		/* The reorder pair. The chord is the ROW's position, so moving a row is
		 * how a user decides which status or hashtag each chord sets — the ends
		 * simply have no arrow rather than a dead one. */
		const arrows = (cls, i, n) =>
			ib(cls + (i === 0 ? ' is-hidden' : ''), 'ti-arrow-up', 'Move up', ' data-i="' + i + '" data-d="-1"')
			+ ib(cls + (i >= n - 1 ? ' is-hidden' : ''), 'ti-arrow-down', 'Move down', ' data-i="' + i + '" data-d="1"');
		const groupCount = () => {
			const n = this.statusChords().filter((k) => k && (this.globalBins || []).indexOf(k) >= 0).length;
			return n + (n === 1 ? ' status grouped' : ' statuses grouped');
		};

		/* ---- Page Checkboxes -------------------------------------------------
		 * The global rule (a property NAME matched in every collection) or one
		 * card per collection. Edits land in this.pageCheckCfg LIVE, the same
		 * contract the hashtag slots have; only the config write waits for
		 * close. Only ONE collection card is open at a time (this.pcOpenRow). */
		const valIcon = (vc, fid, v) => {
			const hit = ((this.pcVals && this.pcVals.get(vc + '|' + fid)) || []).find((x) => x.id === v);
			return (hit && hit.icon) || 'ti-point';
		};
		/* HIS MOCKUP'S SHAPE (2026-08-15), kept: one row per MAPPING, a status
		 * picker on the left and that status's values as chips. Done and Not
		 * Done are STATIC (his call): every configuration needs both, so they
		 * are a muted label and always the first two rows. */
		const statusRows = (g, c, fld, valueColl) => {
			const vc = valueColl || g; /* where the value NAMES live */
			const map = this.pcMap(c);
			const rows = PC_STATES.filter((st) => (map[st.key] || []).length);
			/* the row being built: it has no values yet, so the filter above
			 * cannot see it, and it must survive its own status pick */
			const nr = this.pcNewRow && this.pcNewRow.col === g ? this.pcNewRow : null;
			const pendSt = nr && nr.key ? PC_STATE(nr.key) : null;
			const known = (this.pcVals && this.pcVals.get(vc + '|' + fld.id)) || [];
			const inMap = new Set([].concat(...PC_STATES.map((st) => map[st.key] || [])).map(String));
			const unmapped = known.filter((v) => !inMap.has(String(v.id)));
			const row = (st, fixed, isNew) =>
				'<div class="rs-set-maprow rs-pcstat">'
				+ (fixed
					? '<span class="rs-set-stat is-fixed">' + ico(st.icon) + '<span>' + st.label + '</span></span>'
					: '<button type="button" class="rs-set-stat rs-pc-spick" data-col="' + esc(g) + '" data-k="' + (st ? st.key : '') + '">'
						+ ico(st ? st.icon : 'ti-plus') + '<span>' + (st ? st.label : 'Choose a Status') + '</span>'
						+ '<span class="rs-set-chev ti ti-chevron-down"></span></button>')
				+ '<span class="rs-set-vals rs-pcd-chips">'
				+ (st ? (map[st.key] || []).map((v) =>
					'<span class="rs-set-chip">' + ico(valIcon(vc, fld.id, v)) + '<span>' + esc(this.pcLabelFor(vc, fld.id, v)) + '</span>'
					+ '<button type="button" class="rs-set-chip-x rs-pc-vx ti ti-x" aria-label="Remove" data-col="' + esc(g)
					+ '" data-w="' + st.key + '" data-v="' + esc(v) + '"></button></span>').join('') : '')
				/* THE + ONLY WHILE THERE IS SOMETHING TO ADD (his 2026-08-15
				 * screen recording). Values are exclusive across statuses, so
				 * every row offers the same remainder; `unmapped` is the list the
				 * warning below is built from, so the two can never disagree.
				 * `!known.length` keeps it while the value list is still loading. */
				+ (st && (!known.length || unmapped.length)
					? '<button type="button" class="rs-set-chip is-add rs-pc-vadd ti ti-plus" aria-label="Add Value" data-col="' + esc(g) + '" data-w="' + st.key + '"></button>'
					: '')
				/* the row "+ Add Status" just made can be taken back (his
				 * 2026-10-06 report: a stray click left one he could not remove) */
				+ (isNew ? '<button type="button" class="rs-set-ib is-danger rs-pc-newx ti ti-x" aria-label="Remove This Row"></button>' : '')
				+ '</span></div>';
			return '<div class="rs-set-thead rs-set-maprow"><span>Draws As</span><span>' + esc(fld.label) + ' Values</span></div>'
				+ [PC_STATE('done'), PC_STATE('tasks')].map((st) => row(st, true)).join('')
				+ rows.filter((st) => st.key !== 'done' && st.key !== 'tasks'
					&& (!pendSt || st.key !== pendSt.key)).map((st) => row(st, false)).join('')
				+ (nr ? row(pendSt, false, true) : '')
				+ '<div class="rs-set-addrow"><button type="button" class="rs-set-link rs-pc-newstat" data-col="' + esc(g) + '">'
				+ ico('ti-plus') + 'Add Status</button></div>'
				+ (unmapped.length
					? '<div class="rs-set-addrow">' + note('No checkbox on: ' + unmapped.map((v) => esc(v.label)).join(', ') + '.', 'is-warn') + '</div>'
					: '');
		};
		const propRow = (cls, label, title, sub, extra) => '<div class="rs-set-row has-pick"><div class="rs-set-row-text">'
			+ '<div class="rs-set-row-title">' + title + '</div>'
			+ (sub ? '<div class="rs-set-row-sub">' + sub + '</div>' : '') + '</div>'
			+ '<button type="button" class="rs-set-pick ' + cls + '"' + (extra || '') + '>' + ico('ti-tag')
			+ '<span class="rs-set-pick-label' + (label ? '' : ' is-empty') + '">' + esc(label || 'Choose a Property') + '</span>'
			+ '<span class="rs-set-chev ti ti-chevron-down"></span></button></div>';
		const statusesFoot = note('Done and Not Done are always there. A value no status lists, or a page with the property empty, gets no checkbox.');
		/* The global rule's values: it has no collection of its own, so the
		 * menu is drawn from the FIRST collection that carries a property of
		 * that name. */
		const globalCtx = (gl) => {
			const want = String(gl.name || '').trim().toLowerCase();
			for (const info of (this.pcCat || [])) {
				const f = info.fields.find((x) => String(x.label || '').trim().toLowerCase() === want);
				if (f) return { g: info.guid, fld: f };
			}
			return null;
		};
		const pagesPane = () => {
			if (!this.pcCat) return part('Checkboxes', 'Reading collections.', '');
			const gl = this.pageCheckGlobal || null;
			const on = !!this.pageCheckGlobalOn;
			let below = '';
			if (on) {
				const ctx = gl && gl.name ? globalCtx(gl) : null;
				if (ctx) {
					this.pcGCol = ctx.g; this.pcGFld = ctx.fld; /* handlers need them for '*' */
					/* FETCH ONCE, NOT EVERY RENDER: a cached promise resolves on
					 * the next microtask, so render, fetch, repaint, render spun
					 * the main thread and froze the app (his 2026-08-15 report). */
					const vkey = ctx.g + '|' + ctx.fld.id;
					if (!this.pcVals || !this.pcVals.has(vkey)) {
						this.pcFieldValues(ctx.g, ctx.fld).then(() => this.pcRepaint && this.pcRepaint());
					}
				}
				below = '<div class="rs-set-group">' + cap('Statuses')
					+ (!gl || !gl.name
						? '<div class="rs-set-box">' + note('Pick the property that drives the checkbox.', 'is-pad') + '</div>'
						: !ctx
							? '<div class="rs-set-box">' + note('No collection has a property with that name.', 'is-pad') + '</div>'
							: '<div class="rs-set-box rs-set-table">' + statusRows('*', gl, ctx.fld, ctx.g) + '</div>' + statusesFoot)
					+ '</div>';
			} else {
				/* NO EARLY RETURN ON AN EMPTY LIST (his 2026-09-20 report): the
				 * global rule is not a collection, so it renders whether or not
				 * any collection is configured. */
				const cfg = this.pcCfg();
				/* only collections in this workspace's catalog (see the catalog
				 * callback in openSettings) */
				const guids = Object.keys(cfg).filter((g) => (this.pcCat || []).some((c) => c.guid === g));
				const add = '<button type="button" class="rs-set-btn rs-set-soft rs-pc-add">' + ico('ti-plus') + 'Add Collection</button>';
				below = '<div class="rs-set-group">' + cap('Collections')
					+ (!guids.length
						? '<div class="rs-set-empty"><div>No collections yet.</div>' + add + '</div>'
						: guids.map((g) => {
							const c = cfg[g];
							const info = (this.pcCat || []).find((x) => x.guid === g);
							const name = (info && info.name) || ('Collection ' + g.slice(-6));
							const fld = ((info && info.fields) || []).find((f) => f.id === c.sp) || null;
							const open = this.pcOpenRow === g;
							return '<div class="rs-set-box rs-set-coll' + (open ? ' is-open' : '') + '">'
								+ '<div class="rs-set-coll-head rs-pcrow-head" data-col="' + esc(g) + '">'
								+ '<span class="rs-set-chev ti ' + (open ? 'ti-chevron-down' : 'ti-chevron-right') + '"></span>'
								+ ico((info && info.icon) || 'ti-folder')
								+ '<span class="rs-set-coll-name">' + esc(name) + '</span>'
								+ '<span class="rs-set-acts">' + ib('is-danger rs-pc-del', 'ti-trash', 'Remove ' + name, ' data-col="' + esc(g) + '"') + '</span>'
								+ '</div>'
								+ (open
									? propRow('rs-pc-prop', fld ? fld.label : '', 'Property', 'The one that drives the checkbox.', ' data-col="' + esc(g) + '"')
										+ (fld
											? '<div class="rs-set-table">' + statusRows(g, c, fld) + '</div>'
											: '')
									: '')
								+ '</div>';
						}).join('') + '<div>' + add + '</div>')
					+ note(guids.length ? 'Each collection gets its own property and statuses.' : 'Each collection gets its own property and statuses, laid out like the rule for every page.')
					+ '</div>';
			}
			return part('Checkboxes', 'A checkbox on page rows: lone references, live search results and transclusions. Ticking it writes the page’s status property.',
				'<div class="rs-set-box">'
				+ swRow('rs-pcg-on', on, 'On Every Page', 'One rule for every collection with a property of the same name. Off, you set it up per collection.')
				+ (on ? propRow('rs-pc-gprop', gl && gl.name, 'Property', 'Matched by name in every collection.') : '')
				+ '</div>' + below);
		};

		const statusPane = () => {
			const ord = this.statusChords();
			const rows = Array.from({ length: TB_SLOTS }, (_, i) => ord[i] || null).map((key, i) => {
				const b = key && ORDER_BINS.find((x) => x.key === key);
				/* An empty slot stays visible because it owns its chord — a
				 * status is moved into it with the arrows. "Unused" just states
				 * what is true of the key. */
				const on = !!b && (this.globalBins || []).indexOf(b.key) >= 0;
				return '<div class="rs-set-trow rs-set-st' + (b ? '' : ' is-unused') + '">' + kbd(KEY_STATUS(i + 1))
					+ '<span class="rs-set-name">' + ico(b ? b.icon : 'rs-set-blank') + '<span>' + (b ? b.label : 'Unused') + '</span></span>'
					+ '<span class="rs-set-mid">' + (b ? '<input type="checkbox" class="rs-set-check rs-gb" data-k="' + b.key + '"'
						+ (on ? ' checked' : '') + ' aria-label="Group ' + esc(b.label) + '">' : '') + '</span>'
					+ '<span class="rs-set-acts">' + arrows('rs-so', i, TB_SLOTS) + '</span></div>';
			}).join('');
			return pane('Tasks',
				KEY_STATUS(1) + ' to ' + KEY_STATUS(10) + ' set a line’s status anywhere, and the same chord again clears it. A ticked status gets its own group under every heading.',
				'<div class="rs-set-group">' + cap('Groups') + '<div class="rs-set-box">'
				/* Thymer draws a heading's children flush since 2026-10-02; this
				 * gives grouped tasks the indent back, per user (his call) */
				+ swRow('rs-gi', this.indentGroups !== false, 'Indent Grouped Tasks', 'Thymer draws a heading’s lines flush. On, tasks in a group sit one step in from its heading.')
				+ '</div></div>'
				+ '<div class="rs-set-group">' + cap('Shortcuts', groupCount(), 'rs-set-gcount')
				+ '<div class="rs-set-box rs-set-table">'
				+ '<div class="rs-set-thead rs-set-st"><span>Key</span><span>Status</span><span class="rs-set-mid">Grouped</span><span></span></div>'
				+ rows + '</div>'
				/* the Done sentence only while Done is grouped (his 2026-10-06 call:
				 * it read as a rule for everyone); the change handler toggles it */
				+ note('The arrows move a status to another key. A section’s ⋯ menu always overrides grouping.'
					+ '<span class="rs-set-donenote"' + ((this.globalBins || []).indexOf('done') >= 0 ? '' : ' hidden') + '> The Done group starts folded.</span>')
				+ '</div>');
		};

		const timeblocksPane = () => {
			const slots = Array.from({ length: TB_TAG_SLOTS }, (_, i) => draft.slots[i]);
			const used = slots.filter(Boolean).length;
			const rows = slots.map((slot, i) => {
				const so = typeof slot === 'string' ? { tag: slot, title: '' } : (slot || { tag: '', title: '' });
				if (i === editIdx) {
					return '<div class="rs-set-trow rs-set-tb is-editing">' + kbd(KEY_TAG(i + 1))
						+ '<input class="rs-set-input rs-tb-title" spellcheck="false" placeholder="Name" aria-label="Name" value="' + esc(so.title) + '">'
						+ '<input class="rs-set-input rs-tb-tag" data-i="' + i + '" spellcheck="false" placeholder="#hashtag" aria-label="Hashtag" value="' + esc(so.tag) + '">'
						+ '<span class="rs-set-acts"><button type="button" class="rs-set-btn rs-set-primary rs-tb-ok">Done</button></span></div>';
				}
				if (!slot) {
					/* an empty slot still owns its chord — it is the row you click
					 * to claim that key, which is what lets him use 1-4 and then 0
					 * without filling the six between */
					return '<div class="rs-set-trow rs-set-tb">' + kbd(KEY_TAG(i + 1))
						+ '<button type="button" class="rs-set-claim rs-tb-claim" data-i="' + i + '">' + ico('ti-plus') + 'Add a Hashtag</button></div>';
				}
				return '<div class="rs-set-trow rs-set-tb">' + kbd(KEY_TAG(i + 1))
					+ '<span class="rs-set-name"><span>' + esc(so.title || so.tag) + '</span></span>'
					+ '<span class="rs-set-tag">' + esc(so.tag) + '</span>'
					+ '<span class="rs-set-acts">' + arrows('rs-ho', i, TB_TAG_SLOTS)
					+ ib('rs-tb-edit', 'ti-pencil', 'Edit', ' data-i="' + i + '"')
					+ ib('is-danger rs-tb-x', 'ti-trash', 'Remove', ' data-i="' + i + '"') + '</span></div>';
			}).join('');
			return pane('Timeblocks',
				KEY_TAG(1) + ' to ' + KEY_TAG(9) + ' tag the current line with a hashtag, and ' + KEY_TAG(10) + ' clears it. Use whatever your day sorts by: timeblocks, priorities, contexts.',
				'<div class="rs-set-group">' + cap('Hashtags', used + ' of ' + TB_TAG_SLOTS + ' keys used')
				+ '<div class="rs-set-box rs-set-table">'
				+ '<div class="rs-set-thead rs-set-tb"><span>Key</span><span>Name</span><span>Hashtag</span><span></span></div>'
				+ rows
				/* the fixed last row: not a slot, so no arrows, no edit, no trash */
				+ '<div class="rs-set-trow rs-set-tb is-fixed">' + kbd(KEY_TAG(10))
				+ '<span class="rs-set-name">' + ico('ti-eraser') + '<span>Clear Timeblock</span></span></div>'
				+ '</div>'
				+ note('The arrows move a hashtag to another key. An empty key stays free, so you can use ' + KEY_TAG(1) + ' to ' + KEY_TAG(4) + ' and leave the rest.')
				+ '</div>');
		};

		/* DATES (his 2026-10-10 ask): which property a PAGE's date lives in.
		 * One name for every collection, and exceptions per collection. */
		const datesPane = () => {
			const lead = 'The date box (' + KEY_BOX + ') and ' + KEY_NUDGE + ' move a page’s date in one date property. A line carries its own date, so this only matters for pages.';
			if (!this.dueCat) return part('Date', lead, note('Reading collections.'));
			const name = this.dueName || DUE_DATE_FIELD;
			const own = this.dueByColl || {};
			const guids = Object.keys(own).filter((g) => this.dueCat.some((c) => c.guid === g));
			const add = '<button type="button" class="rs-set-btn rs-set-soft rs-due-add">' + ico('ti-plus') + 'Add Collection</button>';
			const rows = guids.map((g) => {
				const c = this.dueCat.find((x) => x.guid === g);
				const f = c.fields.find((x) => x.id === own[g].f);
				return '<div class="rs-set-row"><div class="rs-set-row-text"><div class="rs-set-row-title rs-due-coll">'
					+ ico(c.icon || 'ti-folder') + '<span>' + esc(c.name) + '</span></div></div>'
					+ '<button type="button" class="rs-set-pick rs-due-field" data-col="' + esc(g) + '">' + ico((f && f.icon) || 'ti-calendar')
					+ '<span class="rs-set-pick-label' + (f ? '' : ' is-empty') + '">' + esc(f ? f.label : 'Choose a Property') + '</span>'
					+ '<span class="rs-set-chev ti ti-chevron-down"></span></button>'
					+ ib('is-danger rs-due-del', 'ti-trash', 'Remove ' + c.name, ' data-col="' + esc(g) + '"') + '</div>';
			}).join('');
			return part('Date', lead,
				'<div class="rs-set-group">' + cap('Every Collection') + '<div class="rs-set-box">'
				+ '<div class="rs-set-row has-pick"><div class="rs-set-row-text"><div class="rs-set-row-title">Date Property</div>'
				+ '<div class="rs-set-row-sub">Used in every collection with a date property of this name.</div></div>'
				+ '<button type="button" class="rs-set-pick rs-due-name">' + ico('ti-calendar')
				+ '<span class="rs-set-pick-label">' + esc(name) + '</span><span class="rs-set-chev ti ti-chevron-down"></span></button></div>'
				+ '</div></div>'
				+ '<div class="rs-set-group">' + cap('Exceptions', guids.length ? guids.length + (guids.length === 1 ? ' collection' : ' collections') : undefined)
				+ (guids.length
					? '<div class="rs-set-box">' + rows + '</div><div>' + add + '</div>'
					: '<div class="rs-set-empty"><div>No exceptions. Every collection uses ' + esc(name) + '.</div>' + add + '</div>')
				+ note('A collection that calls its date something else gets its own property here. A page with neither has no date for the box to move.')
				+ '</div>');
		};

		const progressPane = () => pane('Progress Bar', 'A bar counting the tasks below a line.',
			/* two switches, one for headings and one for parent todos, because
			 * those are different appetites: a bar on every heading is calm, a
			 * bar on every sub-checklist is not */
			'<div class="rs-set-group">' + cap('Show a Bar') + '<div class="rs-set-box">'
			+ swRow('rs-pg', !!this.progressGlobal, 'On Every Heading', 'One bar per section, counting every task inside it.')
			+ swRow('rs-pgt', !!this.progressTodos, 'On Every Todo With Sub-Tasks', 'A bar on each parent todo, counting its own sub-tasks.')
			+ '</div>'
			+ note('A section’s ⋯ menu, or Supertask: Progress Bar on the caret’s line, always overrides these.')
			+ '</div>');

		const timePane = () => {
			const row = (title, sub, right) => '<div class="rs-set-row"><div class="rs-set-row-text"><div class="rs-set-row-title">' + title + '</div><div class="rs-set-row-sub">' + sub + '</div></div>' + right + '</div>';
			const ask = RS_ASK_HOURS.find((x) => x[0] === this.timeAsk) || RS_ASK_HOURS[3];
			return pane('Time', 'See how long tasks and projects take. Sub-tasks add up to their parent.',
				'<div class="rs-set-group"><div class="rs-set-box">'
				+ swRow('rs-tm-on', !!this.timeOn, 'Track Time', 'A clock for any task or page, and a chip that shows the total.') + '</div>'
				+ (this.timeOn ? '' : note(this.timeMaking ? 'Adding the Time Log collection.' : 'Turning this on adds a collection named Time Log, where every session is saved. Turning it off later hides the chips and keeps the log.')) + '</div>'
				+ (!this.timeOn ? '' : '<div class="rs-set-group">' + cap('The Clock') + '<div class="rs-set-box">'
					+ row('Start and Pause', 'On the line, page or Timer row you are on.', kbd(KEY_CLOCK))
					+ swRow('rs-tm-done', this.timeStopDone !== false, 'Stop When Done', 'Marking a task done stops its clock.')
					+ row('Ask If It Is Still Running', 'For the day you forget to stop it.', '<button type="button" class="rs-set-pick rs-tm-ask"><span class="rs-set-pick-label">' + ask[1] + '</span><span class="ti ti-chevron-down"></span></button>')
					+ '</div></div><div class="rs-set-group">' + cap('Projects') + '<div class="rs-set-box">'
					+ row('Track as Project', 'Open a page or a collection and run Supertask: Track as Project from the command palette. Run it again to stop.', '')
					+ row('Time Report', 'Click a project\'s chip, or run Supertask: Time Report for all projects.', '')
					+ '</div></div><div class="rs-set-group">' + cap('Where It Is Saved') + '<div class="rs-set-box">'
					+ row('Time Log', 'One row per session: task, project, start, end and note.', '<button type="button" class="rs-set-btn rs-tm-log">Open' + ico('ti-arrow-up-right') + '</button>')
					+ '</div></div>'));
		};

		const partyPane = () => {
			const on = this.partyMode !== 'off';
			return pane('Spirit Animals', 'One of them crosses the screen when you finish a task or a page.',
				'<div class="rs-set-group"><div class="rs-set-box"><div class="rs-set-row has-pick"><div class="rs-set-row-text"><div class="rs-set-row-title">When a Task Is Done</div>'
				+ '<div class="rs-set-row-sub">' + (this.partyMode === 'all' ? 'One comes every time.' : on ? 'One comes about every third task. Sub-tasks bring one when the last of them is done.' : 'They stay away.') + '</div></div>'
				+ '<button type="button" class="rs-set-pick rs-cel-mode"><span class="rs-set-pick-label">' + RS_PARTY_MODES.find((m) => m[0] === this.partyMode)[1] + '</span><span class="ti ti-chevron-down"></span></button></div></div></div>'
				+ '<div class="rs-set-group">' + cap('The Animals') + '<div class="rs-set-box">'
				+ RS_PARTY.map((c) => '<div class="rs-set-row' + (on && this.partyOff.indexOf(c.k) < 0 ? '' : ' rs-cel-dim') + '"><span class="rs-cel-pic" aria-hidden="true">'
					+ c.fig.svg('rsc-' + c.k).replace('viewBox="-190 -150 380 300" width="380" height="300"', 'viewBox="' + c.box + '" preserveAspectRatio="xMidYMax meet" width="64" height="48"') + '</span>'
					+ '<div class="rs-set-row-text"><div class="rs-set-row-title">' + c.name + '</div><div class="rs-set-row-sub">' + c.sub + '</div></div>'
					+ '<button type="button" class="rs-set-btn rs-cel-play" data-k="' + c.k + '" aria-label="Play ' + c.name + '">' + ico('ti-player-play') + 'Play</button>'
					+ (on ? sw('rs-cel-on" data-k="' + c.k, this.partyOff.indexOf(c.k) < 0, c.name) : '') + '</div>').join('')
				+ '</div>' + note('They never block a click or a key, and make no sound.') + '</div>');
		};

		const NAV = [
			['status', 'ti-checkbox', 'Tasks', 'Tasks'],
			['pages', 'ti-file-text', 'Pages', 'Pages'],
			['timeblocks', 'ti-hash', 'Timeblocks', 'Timeblocks'],
			['progress', 'ti-percentage', 'Progress Bar', 'Progress'],
			['time', 'ti-stopwatch', 'Time', 'Time'],
			['party', 'ti-paw', 'Spirit Animals', 'Animals'],
		];
		const render = () => {
			const section = this.settingsSection || 'status';
			const old = panel.querySelector('.rs-set-content');
			const top = old && !resetScroll ? old.scrollTop : 0;
			resetScroll = false;
			const body = section === 'timeblocks' ? timeblocksPane()
				: section === 'progress' ? progressPane()
				: section === 'time' ? timePane()
				: section === 'party' ? partyPane()
				: section === 'pages' ? pane('Pages', 'What Supertask does with pages, as opposed to lines: the date it moves, and a checkbox on page rows.', datesPane() + pagesPane())
				: statusPane();
			const live = dirty || this.pcChanged;
			panel.innerHTML = '<div class="rs-set-head"><div class="rs-set-head-icon">' + ico('ti-square-check') + '</div>'
				+ '<div class="rs-set-head-text"><h1>Supertask'
				+ (this.pluginVersion ? '<span class="rs-set-ver">v' + esc(this.pluginVersion) + '</span>' : '') + '</h1>'
				+ '<p>Status and timeblock shortcuts, groups under headings, progress bars, checkboxes on page rows and time spent.</p></div>'
				+ '<button type="button" class="rs-set-ib rs-set-close rs-p-close ti ti-x" aria-label="Close"></button></div>'
				+ '<div class="rs-set-body"><nav class="rs-set-nav" aria-label="Settings sections">'
				+ NAV.map(([id, icon, label, short]) => '<button type="button" data-nav="' + id + '"'
					+ (id === section ? ' class="is-on" aria-current="true"' : '') + '>' + ico(icon)
					+ '<span class="rs-set-nav-long">' + label + '</span><span class="rs-set-nav-short">' + short + '</span></button>').join('')
				+ '</nav><div class="rs-set-content">' + body + '</div></div>'
				/* One button, and its LABEL is the honest state: Save while there
				 * is something to write, Done when there is not. */
				+ '<div class="rs-set-foot">'
				+ '<button type="button" class="rs-set-btn rs-p-done' + (live ? ' rs-set-primary' : ' rs-set-soft') + '">'
				+ (live ? 'Save' : 'Done') + '</button></div>';
			const sc = panel.querySelector('.rs-set-content');
			if (sc) sc.scrollTop = top;
			/* on a phone the sections are one scrolling row: keep the open one in view */
			const tab = panel.querySelector('.rs-set-nav .is-on');
			if (tab) tab.parentElement.scrollLeft = tab.offsetLeft - 16;
			const inp = panel.querySelector('.rs-tb-tag');
			if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
			else if (this.repMenu) { this.repMenu.remove(); this.repMenu = null; }
		};

		const suggest = (inp, all) => {
			/* on focus the field already holds its own tag, so the list opens
			 * WHOLE (his ask: see every tag); typing then narrows it */
			const q = all ? '' : inp.value.replace(/^#/, '').toLowerCase();
			/* EVERY tag in the workspace, filtered by what is typed (his ask:
			 * search for the right one), not the first ten; the menu scrolls */
			const items = this.knownHashtags()
				.filter((t) => !q || t.toLowerCase().indexOf(q) >= 0)
				.map((t) => [esc(t), esc(t)]);
			if (!items.length) { document.querySelectorAll('.rs-repmenu').forEach((m) => m.remove()); this.repMenu = null; return; }
			this.openSelMenu(inp, items, inp.value, (v) => { inp.value = v; commitEdit(); render(); });
			/* openSelMenu places a menu by its full height and width, which for
			 * 101 tags put it above the dialog and across the screen: cap it to
			 * the field's width and 260px, then place it under the field (above
			 * only when there is no room below) */
			const m = this.repMenu;
			if (m) {
				const br = inp.getBoundingClientRect();
				Object.assign(m.style, { maxHeight: '260px', overflowY: 'auto', overflowX: 'hidden',
					width: Math.max(220, br.width) + 'px', boxSizing: 'border-box' });
				for (const row of m.children) { row.style.overflow = 'hidden'; row.style.textOverflow = 'clip'; }
				const mh = m.offsetHeight;
				const below = br.bottom + 4 + mh <= window.innerHeight - 8;
				m.style.top = Math.max(8, below ? br.bottom + 4 : br.top - mh - 4) + 'px';
				m.style.left = Math.max(8, Math.min(br.left, window.innerWidth - m.offsetWidth - 8)) + 'px';
				const cur = m.querySelector('.rs-on');
				if (cur) m.scrollTop = Math.max(0, cur.offsetTop - 4);
			}
		};
		/* the list opens as soon as the field has focus, before a key is typed */
		panel.addEventListener('focusin', (e) => {
			if (e.target.classList && e.target.classList.contains('rs-tb-tag')) suggest(e.target, true);
		});

		panel.addEventListener('input', (e) => {
			if (e.target.classList && e.target.classList.contains('rs-tb-tag')) suggest(e.target);
			if (e.target.classList && e.target.classList.contains('rs-pc-gname')) {
				const gl = this.pcCfgFor('*');
				gl.name = e.target.value;
				this.pcTouch();
				/* no render() here: it would tear the field out from under the
				 * caret on every keystroke. The rows below it refresh when the
				 * field loses focus or the row is reopened. */
			}
		});
		panel.addEventListener('change', (e) => {
			if (e.target.classList && e.target.classList.contains('rs-pc-gname')) render();
		});
		panel.addEventListener('change', (e) => {
			const cl = e.target.classList;
			if (cl && cl.contains('rs-pg')) {
				this.progressGlobal = !!e.target.checked;
				this.progRecheck();
				this.refreshProgressStyle();
				dirty = true;
			}
			if (cl && cl.contains('rs-gi')) {
				this.indentGroups = !!e.target.checked;
				try { this.roofIndentPass(); } catch (e2) {}
				dirty = true;
			}
			if (cl && cl.contains('rs-pgt')) {
				this.progressTodos = !!e.target.checked;
				this.progRecheck();
				this.refreshProgressStyle();
				dirty = true;
			}
			if (cl && cl.contains('rs-cel-on')) {
				const k = e.target.getAttribute('data-k');
				this.partyOff = this.partyOff.filter((x) => x !== k).concat(e.target.checked ? [] : [k]);
				dirty = true; render();
				return;
			}
			if (cl && cl.contains('rs-tm-done')) { this.timeStopDone = !!e.target.checked; dirty = true; }
			if (cl && cl.contains('rs-tm-on')) {
				if (!e.target.checked) { this.timeOn = false; this.timeSync(); dirty = true; render(); return; }
				if (this.timeMaking) return;
				this.timeMaking = true;
				render();
				this.time.makeLog().catch(() => null).then((c) => {
					this.timeMaking = false;
					if (c) { this.timeOn = true; this.timeLog = this.time.logGuid; this.timeSync(); }
					else this.toast('Could not add the Time Log collection. Try again.');
					/* Settings may have been closed while it was made */
					if (this.settingsEls) { if (c) dirty = true; render(); } else if (c) this.savePrefs();
				});
				return;
			}
			if (cl && cl.contains('rs-pcg-on')) {
				this.pageCheckGlobalOn = !!e.target.checked;
				if (this.pageCheckGlobalOn && !this.pageCheckGlobal) this.pcCfgFor('*');
				this.pcOpenRow = this.pageCheckGlobalOn ? '*' : null;
				this.pcTouch(); dirty = true; render();
				return;
			}
			if (cl && cl.contains('rs-gb')) {
				const key = e.target.getAttribute('data-k');
				const cur = (this.globalBins || []).slice();
				this.globalBins = e.target.checked
					? (cur.indexOf(key) >= 0 ? cur : cur.concat([key]))
					: cur.filter((x) => x !== key);
				dirty = true;
				const gc = panel.querySelector('.rs-set-gcount');
				if (gc) gc.textContent = groupCount();
				const dn = panel.querySelector('.rs-set-donenote');
				if (dn) dn.hidden = (this.globalBins || []).indexOf('done') < 0;
			}
			syncFoot();
		});
		panel.addEventListener('click', (e) => {
			const t = e.target.closest ? e.target.closest('button') : null;
			if (t && t.classList.contains('rs-p-done')) { this.closeSettings(); return; }
			if (t && t.hasAttribute('data-nav')) {
				if (editIdx >= 0) commitEdit();
				this.settingsSection = t.getAttribute('data-nav');
				resetScroll = true;
				render(); return;
			}
			/* the page-checkbox rows, before the generic button handling below:
			 * each one carries the collection guid on the button itself, and the
			 * pickers anchor on the very button that was clicked */
			if (t && t.classList.contains('rs-tm-ask')) {
				this.pcMenu(t, RS_ASK_HOURS.map(([v, l]) => ({ v: String(v), label: l, icon: 'ti-clock' })), String(this.timeAsk), (v) => { this.timeAsk = +v; dirty = true; render(); }, { search: false, alignTo: t, width: 220 });
				return;
			}
			if (t && t.classList.contains('rs-cel-play')) { this.party.show(t.getAttribute('data-k')); return; }
			if (t && t.classList.contains('rs-cel-mode')) {
				this.pcMenu(t, RS_PARTY_MODES.map(([v, l]) => ({ v, label: l, icon: 'ti-paw' })), this.partyMode, (v) => { this.partyMode = v; dirty = true; render(); }, { search: false, alignTo: t, width: 220 });
				return;
			}
			if (t && t.classList.contains('rs-tm-log')) { this.time.openLog(); this.closeSettings(); return; }
			if (t && t.classList.contains('rs-pc-add')) { this.pcOpenCollPicker(t); return; }
			/* Dates: the global name, then the per-collection exceptions */
			if (t && t.classList.contains('rs-due-name')) {
				const byName = new Map();
				for (const c of (this.dueCat || [])) for (const f of c.fields) byName.set(f.label, (byName.get(f.label) || 0) + 1);
				const items = [...byName.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
					.map(([n, k]) => ({ v: n, label: n, icon: 'ti-calendar', hint: k + (k === 1 ? ' collection' : ' collections') }));
				this.pcMenu(t, items, this.dueName || DUE_DATE_FIELD, (n) => { this.dueName = n; dirty = true; render(); },
					{ search: items.length > 8, searchPlaceholder: 'Search properties ...' });
				return;
			}
			if (t && t.classList.contains('rs-due-add')) {
				const own = this.dueByColl || (this.dueByColl = {});
				const items = (this.dueCat || []).filter((c) => !own[c.guid])
					.map((c) => ({ v: c.guid, label: c.name, icon: c.icon || 'ti-folder' }));
				this.pcMenu(t, items, null, (g) => {
					const c = this.dueCat.find((x) => x.guid === g);
					if (!c || !c.fields.length) return;
					own[g] = { f: c.fields[0].id, l: c.fields[0].label };
					dirty = true; render();
					/* straight on to the property, the one choice left to make */
					const b = panel.querySelector('.rs-due-field[data-col="' + g + '"]');
					if (b) b.click();
				}, { search: items.length > 8, searchPlaceholder: 'Search collections ...' });
				return;
			}
			if (t && t.classList.contains('rs-due-field')) {
				const g = t.getAttribute('data-col');
				const c = (this.dueCat || []).find((x) => x.guid === g);
				if (!c) return;
				const items = c.fields.map((f) => ({ v: f.id, label: f.label, icon: f.icon || 'ti-calendar' }));
				this.pcMenu(t, items, (this.dueByColl[g] || {}).f || null, (id) => {
					const f = c.fields.find((x) => x.id === id);
					if (f) { this.dueByColl[g] = { f: f.id, l: f.label }; dirty = true; render(); }
				});
				return;
			}
			if (t && t.classList.contains('rs-due-del')) {
				delete this.dueByColl[t.getAttribute('data-col')];
				dirty = true; render(); return;
			}
			if (t && t.classList.contains('rs-pc-del')) {
				const g = t.getAttribute('data-col');
				if (g === '*') this.pageCheckGlobal = null; else delete this.pcCfg()[g];
				if (this.pcOpenRow === g) this.pcOpenRow = null;
				this.pcTouch(); render(); return;
			}
			if (t && t.classList.contains('rs-pc-gprop')) {
				this.pcOpenGlobalPropPicker(t, () => render());
				return;
			}
			if (t && t.classList.contains('rs-pc-prop')) {
				const g = t.getAttribute('data-col');
				const info = (this.pcCat || []).find((x) => x.guid === g);
				this.pcOpenFieldPicker(t, g, (info && info.fields) || []);
				return;
			}
			if (t && t.classList.contains('rs-pc-newx')) { this.pcNewRow = null; render(); return; }
			if (t && t.classList.contains('rs-pc-newstat')) {
				this.pcNewRow = { col: t.getAttribute('data-col'), key: null };
				render(); return;
			}
			if (t && t.classList.contains('rs-pc-spick')) {
				this.pcOpenStatusPicker(t, t.getAttribute('data-col'), t.getAttribute('data-k') || null, () => render());
				return;
			}
			if (t && t.classList.contains('rs-pc-vadd')) {
				const g = t.getAttribute('data-col');
				const ctx = this.pcValueCtx(g);
				if (ctx && ctx.fld) this.pcOpenValuePicker(t, g, ctx.fld, t.getAttribute('data-w'), ctx.coll);
				return;
			}
			if (t && t.classList.contains('rs-pc-vx')) {
				const g = t.getAttribute('data-col'); const w = t.getAttribute('data-w'); const v = t.getAttribute('data-v');
				const c = this.pcCfgFor(g);
				if (c) {
					const m = this.pcMap(c);
					m[w] = (m[w] || []).filter((y) => y !== v);
				}
				this.pcTouch(); render(); return;
			}
			if (!t) {
				/* a collection row folds open; only one at a time */
				const pr = e.target.closest ? e.target.closest('.rs-pcrow-head') : null;
				if (pr) {
					if (pr.closest('.rs-pcrow.is-locked')) return; /* frozen by the global rule */
					const g = pr.getAttribute('data-col');
					this.pcOpenRow = this.pcOpenRow === g ? null : g;
					if (g !== '*') this.pcPreloadValues(g).then(() => { if (this.settingsEls) render(); });
					render();
				}
				return;
			}
			if (t.classList.contains('rs-so') || t.classList.contains('rs-ho')) {
				/* move one row between chords; the chord IS the position */
				const i = +t.getAttribute('data-i');
				const j = i + (+t.getAttribute('data-d'));
				const list = t.classList.contains('rs-so')
					? (this.statusOrder = this.statusChords().slice())
					: draft.slots;
				/* the bound is the SLOT COUNT, not the filled length: swapping with
				 * an empty neighbour is exactly how a status reaches ⌃0 */
				const bound = t.classList.contains('rs-so') ? TB_SLOTS : TB_TAG_SLOTS;
				if (j < 0 || j >= bound) return;
				while (list.length < bound) list.push(null);
				const tmp = list[i]; list[i] = list[j]; list[j] = tmp;
				if (t.classList.contains('rs-ho')) { this.applySlots(draft.slots); draft.slots = this.tbSlots.slice(); }
				dirty = true;
				render();
				return;
			}
			if (t.classList.contains('rs-so-reset')) {
				this.statusOrder = rsStatusOrder(STATUS_SHORTCUTS);
				dirty = true; render(); return;
			}

			if (t.classList.contains('rs-tb-claim')) {
				if (editIdx >= 0) commitEdit();
				const k = +t.getAttribute('data-i');
				draft.slots[k] = { tag: '', title: '' };
				editIdx = k;
				render();
				return;
			}
			if (t.classList.contains('rs-tb-add')) {
				if (editIdx >= 0) commitEdit();
				const free = Array.from({ length: TB_TAG_SLOTS }, (_, k) => k).find((k) => !draft.slots[k]);
				if (free !== undefined) { draft.slots[free] = { tag: '', title: '' }; editIdx = free; }
				render();
			} else if (t.classList.contains('rs-tb-edit')) {
				if (editIdx >= 0) commitEdit();
				editIdx = +t.getAttribute('data-i');
				render();
			} else if (t.classList.contains('rs-tb-ok')) {
				commitEdit();
				render();
			} else if (t.classList.contains('rs-tb-x')) {
				if (editIdx >= 0) commitEdit();
				draft.slots[+t.getAttribute('data-i')] = null;
				dirty = true;
				this.applySlots(draft.slots);
				draft.slots = this.tbSlots.slice();
				render();
			} else if (t.classList.contains('rs-p-close')) {
				this.closeSettings();
			}
		});

		/* the pickers live outside this closure (they are anchored popovers
		 * shared with nothing else now), so they reach back in through these */
		this.pcRepaint = () => { if (this.settingsEls) render(); };
		/* the footer label is the only thing a plain toggle changes, so update it
		 * in place rather than rebuilding the panel under the pointer */
		const syncFoot = () => {
			const b = panel.querySelector('.rs-p-done');
			if (!b) return;
			const live = dirty || this.pcChanged;
			b.textContent = live ? 'Save' : 'Done';
			b.classList.toggle('rs-set-primary', live);
			b.classList.toggle('rs-set-soft', !live);
		};
		this.pcSyncFoot = syncFoot;
		this.pcTouch = () => {
			this.pcChanged = true; this.pcWire = new Map(); this.scheduleRepeatRefresh();
			if (this.pcSyncFoot) this.pcSyncFoot();
		};

		/* the close-time persist: slots are already live via applySlots */
		this.settingsSave = () => {
			if (editIdx >= 0) commitEdit();
			if (this.pcChanged) {
				/* drop half-finished rows: a box with no property to read, or no
				 * value that means checked, would render a checkbox that lies */
				const clean = {};
				for (const g of Object.keys(this.pcCfg())) {
					const c = this.pageCheckCfg[g];
					if (!c || !c.sp) continue;
					const map = this.pcMap(c);
					const m = {};
					for (const st of PC_STATES) if ((map[st.key] || []).length) m[st.key] = map[st.key].slice();
					/* a collection with no value mapped to anything draws no box
					 * anywhere, so it is not a configuration — drop it */
					if (!Object.keys(m).length) continue;
					clean[g] = { sp: c.sp, map: m };
				}
				this.pageCheckCfg = clean;
				const gl = this.pageCheckGlobal;
				if (gl) {
					const gm = this.pcMap(gl);
					const m2 = {};
					for (const st of PC_STATES) if ((gm[st.key] || []).length) m2[st.key] = gm[st.key].slice();
					this.pageCheckGlobal = (String(gl.name || '').trim() && Object.keys(m2).length)
						? { name: String(gl.name).trim(), map: m2 }
						: null;
				}
				this.pcWire = new Map();
				this.pcChanged = false;
				this.scheduleRepeatRefresh();
				dirty = true;
			}
			if (!dirty) return;
			this.toast('Settings saved');
			this.savePrefs(); /* last — saveConfiguration reloads the plugin */
		};

		back.addEventListener('pointerdown', (e) => { if (e.target === back) this.closeSettings(); });
		this.settingsKeys = (e) => {
			if (!this.settingsEls) return;
			/* THE MENU OWNS THE KEYBOARD WHILE IT IS OPEN. This handler is on the
			 * window in CAPTURE phase and used to stopPropagation() Enter, which
			 * starved the menu's own handler — arrows moved the highlight but
			 * Enter never picked it, so a value could only be chosen with the
			 * mouse (his report). Same trap as the popover Enter in v1.4.1. */
			if (rsM.el && e.key !== 'Escape') return;
			if (e.key === 'Escape') {
				e.preventDefault(); e.stopPropagation();
				if (rsM.el) { rsCloseMenu(); return; } /* a picker closes before the panel does */
				if (editIdx >= 0) { commitEdit(); render(); return; } /* first Esc just leaves edit mode */
				this.closeSettings();
			} else if (e.key === 'Enter') {
				e.preventDefault(); e.stopPropagation();
				if (editIdx >= 0) { commitEdit(); render(); }
			}
		};
		window.addEventListener('keydown', this.settingsKeys, true);
		this.pcHost = back;
		this.pcOpenRow = null;
		this.pcChanged = false;
		render();
		/* the catalog is async and the section renders "Reading collections…"
		 * until it lands; the value names behind the configured chips are a
		 * second round, so each resolves and repaints on its own */
		this.dueCatalog().then(() => { if (this.settingsEls) render(); });
		this.pcCatalog().then(() => {
			if (!this.settingsEls) return;
			/* A row whose collection is not in the catalog is HIDDEN (pagesPane),
			 * never deleted here. This used to delete it and mark Settings
			 * changed, so merely opening and closing Settings saved: on
			 * 2026-11-03 that wrote another workspace's settings over his (see
			 * onLoad). A row for a missing collection draws no checkbox
			 * anywhere, so keeping it costs nothing; Settings saves only what
			 * he changed. */
			render();
			for (const g of Object.keys(this.pcCfg())) this.pcPreloadValues(g).then(() => this.pcRepaint());
		});
	}

	closeSettings() {
		const pendingSave = this.settingsEls ? this.settingsSave : null;
		rsCloseMenu();
		this.pcHost = null; this.pcRepaint = null; this.pcTouch = null;
		if (this.settingsKeys) { window.removeEventListener('keydown', this.settingsKeys, true); this.settingsKeys = null; }
		if (this.settingsEls) { for (const el of this.settingsEls) { try { el.remove(); } catch (e) {} } this.settingsEls = null; }
		this.refreshMenuColors();
		document.querySelectorAll('.rs-repmenu').forEach((m) => m.remove());
		this.repMenu = null;
		this.settingsSave = null;
		if (pendingSave) { try { pendingSave(); } catch (e) {} }
	}

	// ---- reading what the caret is on ---------------------------------------

	activePanelEl() {
		try {
			const p = this.ui.getActivePanel();
			const el = p && p.getElement && p.getElement();
			if (el) return el.closest('.panel') || el;
		} catch (e) {}
		return null;
	}

	focusedViewRecord(panel) {
		if (!panel) return null;
		const cell = panel.querySelector('.table-view-cell.is-focused');
		if (cell) {
			if (cell.classList.contains('is-editing')) return { err: 'editing' };
			const row = cell.closest('.table-view-row[data-guid]');
			if (row) return { guid: row.getAttribute('data-guid') };
		}
		for (const sel of CARD_SELECTORS) {
			const el = panel.querySelector(sel);
			if (!el) continue;
			if (el.classList.contains('is-title-editing')) return { err: 'editing' };
			return { guid: el.getAttribute('data-guid') };
		}
		return null;
	}

	/* The live editor selection, read from the global listview registry — there
	 * is no SDK selection API. state.text_segments is pair-encoded:
	 * [type, data, type, data, …]. */
	editorSelection() {
		const lv = this.activeListview();
		const sel = lv && lv.selection;
		const caret = sel && sel._caret && sel._caret.pos;
		if (!caret || !caret.list_item || !caret.list_item.state) return null;
		let st = caret.list_item.state;

		/* A row inside a LIVE SEARCH is not the line it appears to be. Query
		 * results render as VIRTUAL rows: an ephemeral V-guid that is absent from
		 * itemsByGuid, `rguid` null, EMPTY text_segments, and `props.itemref`
		 * holding the guid of the REAL line. Read the virtual row directly and
		 * every command sees a blank line on no page and quietly does nothing —
		 * which is exactly how this behaved in Parham's GTD views. Remap first,
		 * then all the rest of the plugin works there unchanged. */
		/* The guid of the row as RENDERED. In a live search that is the virtual
		 * row's V-guid, not the real line's, and it is the only one that exists
		 * in the DOM where the user is looking — caret placement has to use it. */
		const domGuid = st.guid;

		/* The SAME remap covers EMBEDS: a transclusion / block-ref line is a
		 * REAL line (not virtual) with empty segments and props.itemref
		 * pointing at the target. Without it, commands acted on the
		 * transclusion line itself — the picker opened but its write landed in
		 * a line that renders no text (his report), and ⌃+/− built a date
		 * there too. The empty-segments check keeps ordinary lines (which
		 * never carry itemref) out of the remap even if that ever changes. */
		if (st.props && st.props.itemref && (st.is_virtual || !(st.text_segments || []).length)) {
			const target = st.props.itemref;
			/* A live search returns PAGES as well as lines, and a page row's
			 * itemref is a RECORD guid. Ask the data layer which it is. An earlier
			 * version tested "is it absent from itemsByGuid?" and that is WRONG —
			 * record guids ARE in that map (verified live), so page results were
			 * silently treated as lines and every command did nothing. */
			if (this.data.getRecord(target)) {
				return { segments: [], lineGuid: null, pageGuid: null, recordGuid: target, domGuid };
			}
			const real = ((window.g_universe && window.g_universe.itemsByGuid) || {})[target];
			if (!real) return null;
			st = real;
		}

		const ts = st.text_segments || [];
		const segments = [];
		for (let i = 0; i + 1 < ts.length; i += 2) segments.push({ type: String(ts[i]), text: ts[i + 1] });
		/* props carries our own rs_recur meta, so the picker can show the repeat
		 * rule that is already on the line instead of always saying Never */
		return { segments, lineGuid: st.guid, pageGuid: rsRguid(st), domGuid, props: st.props || null };
	}

	/* The focused (or selected) row in Thymer's TASKS VIEW — a first-class
	 * surface for every command since v1.3.0 (his ask: some users live
	 * there). Rows carry the LINE guid directly; there is no editor caret,
	 * so noCaret tells every write path to skip caret work. */
	tasksViewSelection() {
		let el = document.activeElement instanceof HTMLElement
			? document.activeElement.closest('.tasks-view-row[data-guid]') : null;
		if (!el) el = document.querySelector('.tasks-view-row.is-selected[data-guid]');
		if (!el) return null;
		const guid = el.getAttribute('data-guid');
		const st = ((window.g_universe && window.g_universe.itemsByGuid) || {})[guid];
		if (!st || !rsRguid(st)) return null;
		const ts = st.text_segments || [];
		const segments = [];
		for (let i = 0; i + 1 < ts.length; i += 2) segments.push({ type: String(ts[i]), text: ts[i + 1] });
		return { segments, lineGuid: st.guid, pageGuid: rsRguid(st), domGuid: st.guid, props: st.props || null, noCaret: true };
	}

	/* the surface HOLDING THE FOCUS wins: in a split view a caret parked in
	 * the other panel must not shadow the tasks row the user is standing on
	 * (his screenshot: the box opened against the wrong panel entirely) */
	lineSelection() {
		const el = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		if (el && el.closest('.tasks-view-row, .tasks-view-list')) {
			return this.tasksViewSelection() || this.editorSelection();
		}
		return this.editorSelection() || this.tasksViewSelection();
	}

	/* A SELECTION PUBLISHED BY ANOTHER PLUGIN wins, because it is the thing the
	 * user can SEE is selected. Thymer only ever focuses its own rows, so a row
	 * selected in a plugin-drawn surface (Timeline's calendar list) is
	 * invisible to everything here, and the date box acted on the caret's line
	 * somewhere else instead — or on nothing (his 2026-08-25 report).
	 *
	 * The contract is a plain DATA record on one global, `window.__thymerSel`:
	 * `{contract: 1, providers: [{owner, read()}]}`, where `read()` is the
	 * contributor's OWN callback and must answer null unless its surface is
	 * genuinely on screen with a live selection — that, not a timestamp, is
	 * what stops a stale selection from stealing a keystroke. We never reach
	 * into another plugin's implementation, every call is contained, and an
	 * unrecognised contract makes this copy stand down rather than guess. */
	externalTarget() {
		try {
			const g = window.__thymerSel;
			if (!g || g.contract !== 1 || !Array.isArray(g.providers)) return null;
			for (const p of g.providers) {
				let sel = null;
				try { sel = p && typeof p.read === 'function' ? p.read() : null; } catch (e) { continue; }
				if (!sel) continue;
				const anchorEl = sel.anchorEl && sel.anchorEl.nodeType === 1 ? sel.anchorEl : null;
				const anchorX = typeof sel.anchorX === 'number' && isFinite(sel.anchorX) ? sel.anchorX : null;
				const anchorR = typeof sel.anchorR === 'number' && isFinite(sel.anchorR) ? sel.anchorR : null;
				if (sel.kind === 'record' && sel.guid) {
					return this.data.getRecord(sel.guid)
						? { kind: 'record', guid: sel.guid, domGuid: sel.domGuid || sel.guid, anchorEl, anchorX, anchorR, owner: p.owner || null }
						: null;
				}
				if (sel.kind === 'line' && sel.lineGuid && sel.pageGuid) {
					return { kind: 'line', owner: p.owner || null, line: {
						lineGuid: sel.lineGuid,
						pageGuid: sel.pageGuid,
						domGuid: sel.domGuid || sel.lineGuid,
						segments: Array.isArray(sel.segments) ? sel.segments : [],
						/* the provider's props ride along — readRule reads
						 * rs_recur off them, so the box opened from a calendar
						 * row shows the line's real repeat instead of "Never"
						 * (and a commit no longer wipes it — his catch
						 * 2026-08-29) */
						props: sel.props && typeof sel.props === 'object' ? sel.props : undefined,
						anchorEl,
						anchorX,
						anchorR,
					} };
				}
			}
		} catch (e) {}
		return null;
	}

	/* THE PAGE'S OWN DATE ROW (his ask 2026-11-22: replace Thymer's picker
	 * there). A page's properties draw as a table (.page-props-row) or as pills
	 * (.page-prop-pill), both carrying data-field-id; the one that is the
	 * page's date (dueFieldFor: Due Date, or a collection's own, like
	 * Calendar's When) opens the date box on a click, a tap, Enter, or ⌘⇧S
	 * while Thymer marks the table row is-focused. Other date fields keep
	 * Thymer's picker. The page is the record of the panel holding the row. */
	dueRowRecord(row) {
		if (!row || !row.classList) return null;
		const pill = row.classList.contains('page-prop-pill');
		if (!pill && !row.classList.contains('page-props-row')) return null;
		const fid = row.getAttribute('data-field-id')
			|| ((row.querySelector('[data-field-id]') || { getAttribute: () => null }).getAttribute('data-field-id'));
		const lab = pill ? row.getAttribute('data-tooltip') : (row.querySelector('.prop-label-text') || {}).textContent;
		const name = String(lab || '').trim().toLowerCase();
		if (!fid && !name) return null;
		let rec = null;
		try {
			for (const p of this.ui.getPanels() || []) {
				const el = p && p.getElement && p.getElement();
				if (el && el.contains(row)) { rec = p.getActiveRecord ? p.getActiveRecord() : null; break; }
			}
		} catch (e) {}
		if (!rec || !rec.guid) return null;
		const due = this.dueFieldFor(rec);
		return (fid && due.key === fid) || (name && String(due.label).trim().toLowerCase() === name) ? rec : null;
	}

	/* the value cell, so the box opens under the date and not the label */
	dueRowAnchor(row) {
		if (row.classList.contains('page-prop-pill')) return row;
		const cells = row.querySelectorAll('.page-props-cell');
		return cells.length ? cells[cells.length - 1] : row;
	}

	focusedDueRow() {
		/* the table is drawn twice, once hidden: only a row on screen counts.
		 * Thymer focuses one property row at a time, so the whole window is
		 * searched, the active panel first. */
		const panel = this.activePanelEl();
		const vis = (root) => root && [...root.querySelectorAll('.page-props-row.is-focused')].find((r) => r.offsetParent);
		const row = vis(panel) || vis(document);
		const rec = row ? this.dueRowRecord(row) : null;
		return rec ? { kind: 'record', guid: rec.guid, domGuid: rec.guid, anchorEl: this.dueRowAnchor(row) } : null;
	}

	openPageDate(t) {
		this.fieldTarget = t;
		try { this.openPicker(); } finally { this.fieldTarget = null; }
	}

	/* Which date a command should act on. See the header for the order. */
	dateTarget() {
		if (this.fieldTarget) return this.fieldTarget;   /* pickField: another plugin's date field */
		const ext = this.externalTarget();
		if (ext) return ext;
		const row = this.focusedDueRow();
		if (row) return row;
		const view = this.focusedViewRecord(this.activePanelEl());
		if (view) {
			if (view.err === 'editing') return { err: 'Finish editing that cell first.' };
			return { kind: 'record', guid: view.guid };
		}
		const line = this.lineSelection();
		if (!line) return null;
		/* a page returned by a live search: its Due Date is the only date there is */
		if (line.recordGuid) {
			return this.data.getRecord(line.recordGuid) ? { kind: 'record', guid: line.recordGuid, domGuid: line.domGuid } : null;
		}
		if (!line.lineGuid || !line.pageGuid) return null;

		const segs = line.segments || [];
		if (segs.some((s) => s.type === 'datetime')) {
			line.caret = this.captureCaret(line.domGuid || line.lineGuid);
			return { kind: 'line', line };
		}

		/* A lone page reference is the GTD result row: act on the PAGE's Due
		 * Date. Anything else on the line and it is a todo in its own right.
		 * domGuid rides along so the picker can anchor to the rendered row. */
		const refs = segs.filter((s) => s.type === 'ref');
		const other = segs.filter((s) => s.type !== 'ref'
			&& !(typeof s.text === 'string' && s.text.trim() === ''));
		if (refs.length === 1 && !other.length) {
			const guid = refs[0].text && refs[0].text.guid;
			if (guid && this.data.getRecord(guid)) return { kind: 'record', guid, domGuid: line.domGuid || line.lineGuid };
		}
		line.caret = this.captureCaret(line.domGuid || line.lineGuid);
		return { kind: 'line', line };
	}

	/* The date property a PAGE's date lives in: its collection's exception
	 * when it has one (and that field still exists), else the global name.
	 * Returns what rec.prop() takes (a field id or a name) plus a label. */
	dueFieldFor(rec) {
		const name = this.dueName || DUE_DATE_FIELD;
		try {
			const coll = rec && rec._getRow ? (rec._getRow() || {}).pguid : null;
			const own = coll && this.dueByColl && this.dueByColl[coll];
			if (own && own.f && rec.prop(own.f)) return { key: own.f, label: own.l || name };
		} catch (e) {}
		return { key: name, label: name };
	}

	targetLabel(t) {
		if (!t || t.err) return '';
		if (t.kind === 'field') return t.field.label;
		if (t.kind === 'record') {
			const rec = this.data.getRecord(t.guid);
			return (rec ? this.dueFieldFor(rec).label : (this.dueName || DUE_DATE_FIELD)) + ' · ' + ((rec && rec.getName()) || 'page');
		}
		return 'Date on this line';
	}

	/* Which listview the caret is in. hasFocus() is the honest answer but it goes
	 * false whenever the window itself is not focused, and with a split view
	 * open, falling straight through to listviews[0] silently edits the OTHER
	 * panel's line. So containment in the active panel is the second test, and a
	 * listview with no caret position at all is never chosen over one that has
	 * one. */
	activeListview() {
		const lvs = (window.g_universe && window.g_universe.listviews) || [];
		if (!lvs.length) return null;
		const hasCaret = (v) => {
			try { return !!(v.selection && v.selection._caret && v.selection._caret.pos && v.selection._caret.pos.list_item); } catch (e) { return false; }
		};
		for (const v of lvs) {
			try { if (v.hasFocus && v.hasFocus() && hasCaret(v)) return v; } catch (e) {}
		}
		const panel = this.activePanelEl();
		if (panel) {
			for (const v of lvs) {
				try { if (v.$container && panel.contains(v.$container) && hasCaret(v)) return v; } catch (e) {}
			}
		}
		return lvs.find(hasCaret) || null;
	}

	/* The page's record (with the future-journal fallback) plus its line items
	 * and a guid lookup — shared by lineItem() and the done sweep. */
	async pageLines(pageGuid) {
		let rec = this.data.getRecord(pageGuid);
		if (!rec) rec = await this.journalRecord(pageGuid);
		if (!rec) return null;
		try {
			const all = await rec.getLineItems(false);
			return { rec, all, byG: new Map(all.map((x) => [x.guid, x])) };
		} catch (e) { return null; }
	}

	async lineItem(line) {
		const pl = await this.pageLines(line.pageGuid);
		return (pl && pl.byG.get(line.lineGuid)) || null;
	}

	/* A journal day that has not MATERIALIZED yet (tomorrow and later) has a
	 * SYNTHETIC page guid — S-<collectionGuid>-P…-YYYYMMDD — that
	 * data.getRecord() cannot resolve, so every command on such a page died
	 * with "Could not read that line" (his report, on tomorrow's journal).
	 * getJournalRecord() is the way in. Ported from Move To, including its
	 * hard-won detail: the user ref MUST carry the USER guid — passing the
	 * collection guid silently creates a parallel duplicate journal page. */
	async journalRecord(pageGuid) {
		const m = /^S-([A-Z0-9]+)-.+-(\d{8})$/.exec(pageGuid || '');
		if (!m) return null;
		try {
			const cols = await this.data.getAllCollections();
			const journals = (cols || []).filter((c) => { try { return c.isJournalPlugin && c.isJournalPlugin(); } catch (e) { return false; } });
			const col = journals.find((c) => c.guid === m[1]) || journals[0];
			if (!col) return null;
			let userGuid = null;
			try { userGuid = (window.g_universe && window.g_universe.userId) || null; } catch (e) {}
			if (!userGuid) {
				try {
					const us = await this.data.getActiveUsers();
					const self = (us || []).find((u) => u && (u.is_self || (u._getRow && u._getRow().is_self))) || (us || [])[0];
					userGuid = self && (self.guid || (self._getRow && self._getRow().guid));
				} catch (e) {}
			}
			// ref.guid is interpolated into the record id, so a non-string mints a page
			// called S-<coll>-[object Object]-0-<date> that breaks Markdown Mirror sync
			if (typeof userGuid !== 'string' || !userGuid) return null;
			const wsGuid = (window.g_universe && window.g_universe.workspaceGuid) || null;
			const y = +m[2].slice(0, 4);
			const mo = +m[2].slice(4, 6) - 1;
			const d = +m[2].slice(6, 8);
			return await col.getJournalRecord({ workspaceGuid: wsGuid, guid: userGuid }, DateTime.dateOnly(y, mo, d));
		} catch (e) { return null; }
	}

	// ---- date maths ---------------------------------------------------------

	/* Shift a DateTimeValue by N days, keeping everything else: a date-only tag
	 * stays date-only, a timed one keeps its time, a range keeps its length.
	 * Rebuilding from getParts() rather than from toDate() is what preserves the
	 * date-only/date+time distinction (verified: date-only round-trips to
	 * {d:"YYYYMMDD"}, timed to {d,t:{t,tz}}). */
	shiftValue(value, days) {
		const dt = new DateTime(value);
		const out = this.shiftParts(dt, days);
		if (!out) return null;
		const end = dt.getRangeEnd();
		if (end) {
			const shiftedEnd = this.shiftParts(end, days);
			if (shiftedEnd) out.setRangeEnd(shiftedEnd);
		}
		return out;
	}

	shiftParts(dt, days) {
		const p = dt.getParts();
		if (p.year === undefined) return null; // time-only tag: nothing to move
		const d = new Date(p.year, p.month, p.day);
		d.setDate(d.getDate() + days);
		if (p.hours === undefined) return DateTime.dateOnly(d.getFullYear(), d.getMonth(), d.getDate());
		return DateTime.dateAndTime(d.getFullYear(), d.getMonth(), d.getDate(), p.hours, p.minutes || 0, p.seconds || 0);
	}

	fromToday(days) {
		const d = new Date();
		d.setDate(d.getDate() + days);
		return DateTime.dateOnly(d.getFullYear(), d.getMonth(), d.getDate());
	}

	/* Show the year whenever it is not the current one. Thymer's parser rolls a
	 * bare "Aug 5" forward to NEXT year once that day has passed, so without this
	 * the preview reads "Thu 5 Aug" for a date twelve months out. */
	label(dt) {
		const d = dt.toDate();
		const parts = dt.getParts();
		const opts = { weekday: 'short', month: 'short', day: 'numeric' };
		if (parts.year !== undefined && parts.year !== new Date().getFullYear()) opts.year = 'numeric';
		const day = d.toLocaleDateString(undefined, opts);
		if (parts.hours === undefined) return day;
		return day + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
	}

	// ---- reading and writing a target ---------------------------------------

	/* a DateTime as pickField's {ymd, time} */
	fieldValue(dt) {
		const p = dt.getParts();
		return { ymd: p.year * 10000 + (p.month + 1) * 100 + p.day,
			time: p.hours !== undefined ? String(p.hours).padStart(2, '0') + ':' + String(p.minutes || 0).padStart(2, '0') : null };
	}

	currentDate(t) {
		if (t.kind === 'field') return t.field.value;
		if (t.kind === 'record') {
			const rec = this.data.getRecord(t.guid);
			const prop = rec && rec.prop(this.dueFieldFor(rec).key);
			return prop ? prop.datetime() : null;
		}
		const seg = (t.line.segments || []).find((s) => s.type === 'datetime');
		return seg ? new DateTime(seg.text) : null;
	}

	async writeDate(t, dt) {
		if (t.kind === 'field') { t.field.onPick(dt ? this.fieldValue(dt) : null); return true; }   /* pickField: hand it back */
		if (t.kind === 'record') {
			const rec = this.data.getRecord(t.guid);
			if (!rec) { this.toast('Could not read that page.'); return false; }
			/* a series COPY edits the ORIGINAL's rule (his report: the series
			 * must be cancelable/changeable from ANY copy, like lines) — the
			 * date write below still lands on the copy itself */
			const pr = this.pageRuleFor(t.guid);
			const prev = (pr && pr.rule) || null;
			const originGuid = (pr && pr.origin) || t.guid;
			const originRec = originGuid === t.guid ? rec : (this.data.getRecord(originGuid) || rec);
			/* wirePageRows fills t.pageCtx ASYNC (it awaits getAllCollections) —
			 * a fast Enter can beat it, and committing with an empty ctx used to
			 * rewrite an existing rule with its field wiring stripped (dp fell
			 * back to the NAME, sp/dv/rv went null, the repeat died silently).
			 * The stored rule's own wiring is the fallback. */
			const ctx = t.pageCtx || (prev
				? { dp: prev.dp, sp: prev.sp, dv: prev.dv, dvl: prev.dvl, rv: prev.rv, rvl: prev.rvl }
				: {});
			const dpId = ctx.dp || this.dueFieldFor(rec).key;
			const prop = rec.prop(dpId);
			if (!prop) { this.toast('“' + (rec.getName() || 'That page') + '” has no ' + (ctx.dpl || dpId) + ' field.'); return false; }
			/* UNDO covers the DATE write alone (his ask 2026-08-28). A commit
			 * that also touched the repeat RULE stays un-undoable for now:
			 * rules fan out into series copies and reconciliation, and a
			 * half-restored series is worse than none. */
			const prevDT = (() => { try { const d = prop.datetime(); return d ? d.value() : null; } catch (e) { return null; } })();
			/* Same boundary as the line branch: only a forward trail duplicates
			 * or trashes real pages. A plain repeat writes the date and one
			 * entry in pageRules, and both are snapshotted here. */
			const fanOut = rsIsTrail(t.pendingRule) || rsIsTrail(prev);
			const clone = (o) => (o ? JSON.parse(JSON.stringify(o)) : null);
			const prevRuleSnap = clone(prev);
			const prevDefaults = t.collGuid ? clone((this.pageDefaults || {})[t.collGuid]) : null;
			const undoState = {
				guid: t.guid, dpId, prevDT, originGuid,
                                collGuid: t.collGuid || null, prevRule: prevRuleSnap, prevDefaults,
			};
			/* the move itself, for rsMoveRule: the day it was on and the day it goes to */
			const ymdOf = (x) => { const q = x && x.getParts(); return q && q.year !== undefined ? q.year * 10000 + (q.month + 1) * 100 + q.day : 0; };
			const wasYmd = (() => { try { return ymdOf(prop.datetime()); } catch (e) { return 0; } })();
			const moved = originGuid === t.guid && !t.ruleChanged ? rsMoveRule(prev, wasYmd, ymdOf(dt)) : null;
			prop.set(dt.value());
			/* read NOW: the flag is cleared below, before the toast can be clicked */
			const undoRule = !!t.ruleTouched;
			const undoRec = fanOut ? null : () => { this.applyPageUndo(undoState, undoRule); };
			/* When a rule is touched before the move to the store, the toast
			 * below dies with the plugin (the move's savePrefs() reloads it), so
			 * the offer is parked and re-made on the next load instead. */
			if (!fanOut && t.ruleTouched && !this.rulesInStore) {
				try {
					localStorage.setItem(RS_UNDO_KEY, JSON.stringify({
						ts: Date.now(), msg: (rec.getName() || 'Page') + ' → ' + this.label(dt), state: undoState,
					}));
				} catch (e) {}
			}
			this.toast((rec.getName() || 'Page') + ' → ' + this.label(dt), undoRec);
			/* the RULE rides in pageRules, written to the rule store (RS_STORE);
			 * only the move into it saves prefs, LAST, since that reloads. */
			if (t.ruleTouched) {
				t.ruleTouched = false;
				const rp = dt.getParts();
				let ymd = rp.year * 10000 + (rp.month + 1) * 100 + rp.day;
				/* editing from a COPY: the rule stays anchored on the ORIGINAL's
				 * own date (the lines' oymd lesson) — the copy's date is just
				 * this occurrence, not the series' phase */
				if (originGuid !== t.guid) {
					try {
						const op = originRec.prop(prev && prev.dp ? prev.dp : dpId);
						const od = op && op.datetime();
						const opp = od && od.getParts();
						if (opp && opp.year !== undefined) ymd = opp.year * 10000 + (opp.month + 1) * 100 + opp.day;
					} catch (e) {}
				}
				if (t.pendingRule) {
					/* reset value == done value would re-trigger the advance on
					 * every later record edit (the status never leaves the done
					 * state) — refuse the combination, fall back to clearing */
					const rvSafe = ctx.rv && ctx.rv !== (ctx.dv || null) ? ctx.rv : null;
					/* only the wiring changed: the series keeps its anchor and end */
					const ruleChanged = t.ruleChanged !== false || !prev;
					const rule = {
						...(ruleChanged ? this.finalizeRule(t.pendingRule, ymd) : (moved || { ...prev })), dp: dpId,
						sp: ctx.sp || null, dv: ctx.dv || null, dvl: ctx.dvl || null,
						rv: rvSafe, rvl: rvSafe ? ctx.rvl || null : null,
						copies: (prev && prev.copies) || {},
					};
					/* {title} resolves against a SNAPSHOT of the name taken when
					 * the rule is committed (his ask: renaming the original later
					 * must not ripple into the series) */
					if (rule.nt) rule.nb = (prev && prev.nb) || originRec.getName() || '';
					this.pageRules[originGuid] = rule;
					/* an EMPTY wiring is never remembered: it became the next rule's
					 * start for the whole collection (Important Days, 2026-10-23) */
					const keys = [rsStoreKey(originGuid)];
					if (t.collGuid && rule.sp && rule.dv) {
						const def = { dp: dpId, sp: rule.sp, dv: rule.dv, dvl: rule.dvl, rv: rule.rv, rvl: rule.rvl };
						if (JSON.stringify(def) !== JSON.stringify(this.pageDefaults[t.collGuid] || null)) keys.push(RS_STORE_DEFAULTS);
						this.pageDefaults[t.collGuid] = def;
					}
					if (!rule.sp && !this.pcGlobal()) this.toast('No “Done when” field picked — nothing can advance this repeat; it only lays out copies.');
					if (ruleChanged) { try { await this.reconcilePageSeries(originRec, rule); } catch (e) {} }
					this.toast(recurLabel(rule) + ' on ' + (originRec.getName() || 'page'));
					await this.saveRules(keys, true);
				} else if (prev) {
					try { await this.reconcilePageSeries(originRec, { ...prev, tr: null }); } catch (e) {}
					delete this.pageRules[originGuid];
					this.toast('Repeat removed');
					await this.saveRules([rsStoreKey(originGuid)], true);
				}
			} else if (moved) {
				this.pageRules[originGuid] = moved;
				await this.saveRules([rsStoreKey(originGuid)], true);
			}
			return true;
		}

		const li = await this.lineItem(t.line);
		if (!li) { this.toast('Could not read that line.'); return false; }
		const segs = li.segments.map((s) => ({ type: s.type, text: s.text }));
		/* the undo snapshot — segs itself is about to be mutated. Undo is
		 * offered only when NO rule is involved (commit flags ruleTouched on
		 * every write, so the flag itself cannot gate): nothing pending in
		 * the box and no rs_recur already on the line. */
		const prevSegs = li.segments.map((s) => ({ type: s.type, text: s.text }));
		/* Only a forward trail lays out or deletes real lines. Everything else
		 * comes back from these two facts. */
		let fanOut = rsIsTrail(t.pendingRule) || rsIsTrail(rsParseRule(t.line && t.line.props && t.line.props.rs_recur));
		let ruleUndo = null;   /* {lineGuid, prevRule} — set when a rule is written */
		const i = segs.findIndex((s) => s.type === 'datetime');

		/* Moving the caret is only ever right when we CREATE the date. If the line
		 * already had one, the caret is wherever Parham deliberately put it — very
		 * often at the end of the line, past the hashtags — and yanking it back to
		 * the date defeats the point of a keyboard shortcut. Only reposition on a
		 * fresh insert, and then only if the date ends up last; when a hashtag
		 * follows, go to the end of the line so typing carries on naturally. */
		let move = null;
		/* the day the line was on, for rsMoveRule */
		let wasYmd = 0;
		if (i >= 0) { try { const q = new DateTime(segs[i].text).getParts(); if (q.year !== undefined) wasYmd = q.year * 10000 + (q.month + 1) * 100 + q.day; } catch (e) {} }
		if (i >= 0) {
			/* CHANGING a date must not grow a blank either — this is the
			 * "byter datum" half of his report. The caret is restored to where
			 * he stood on this path, so nothing needs a span to aim at. */
			segs[i] = { type: 'datetime', text: dt.value() };
		} else {
			const at = this.insertDate(segs, dt);
			const trailing = segs.slice(at + 1).some((sg) => sg.type !== 'text' || (sg.text || '').trim());
			move = trailing ? 'eol' : 'datetime';
		}

		/* Write the RULE FIRST, then the segments. Both land on the same line, and
		 * doing it the other way round meant two renders back to back: the second
		 * one arrived after the caret had been placed, so it wiped the placement
		 * and could leave the date chip drawn without its styling. The segments
		 * must be the LAST write, so the render that settles is the one the caret
		 * work then runs against. The rule is anchored on the date being
		 * committed, which is what gives "every 2 weeks" a stable phase. */
		let seriesRule; /* reconciled AFTER the segment write settles */
		let seriesOrigin = null; /* rule edits made FROM a copy apply to the series */
		if (t.ruleTouched) {
			const rp = dt.getParts();
			const sid = t.line.props && t.line.props.rs_series;
			if (sid) {
				const plS = await this.pageLines(t.line.pageGuid);
				const origLi = plS && plS.byG.get(sid);
				if (origLi) {
					const prevOrig = rsRawRule(origLi);
					if (rsIsTrail(rsParseRule(prevOrig))) fanOut = true;
					ruleUndo = { lineGuid: origLi.guid, prevRule: rsParseRule(prevOrig) };
					const oseg = (origLi.segments || []).find((s) => s.type === 'datetime');
					const op = oseg ? new DateTime(oseg.text).getParts() : null;
					const oymd = op && op.year !== undefined
						? op.year * 10000 + (op.month + 1) * 100 + op.day
						: rp.year * 10000 + (rp.month + 1) * 100 + rp.day;
					const rule = this.finalizeRule(t.pendingRule, oymd);
					await this.writeRule(origLi, rule);
					seriesOrigin = { pl: plS, li: origLi, rule, ymd: oymd };
				}
			} else {
				ruleUndo = { lineGuid: li.guid, prevRule: rsParseRule(rsRawRule(li)) };
				const rule = this.finalizeRule(t.pendingRule, rp.year * 10000 + (rp.month + 1) * 100 + rp.day);
				await this.writeRule(li, rule);
				seriesRule = rule; /* null included — that reconciles the series away */
			}
			t.ruleTouched = false;
		} else if (!(t.line.props && t.line.props.rs_series)) {
			const q = dt.getParts();
			const moved = rsMoveRule(rsParseRule(rsRawRule(li)), wasYmd, q.year * 10000 + (q.month + 1) * 100 + q.day);
			if (moved) await this.writeRule(li, moved);
		}
		await li.setSegments(segs);
		if (seriesOrigin) {
			this.reconcileLineSeries(seriesOrigin.pl.rec, seriesOrigin.li, seriesOrigin.rule, seriesOrigin.ymd).catch(() => {});
		} else if (seriesRule !== undefined) {
			const rp2 = dt.getParts();
			const pl2 = await this.pageLines(t.line.pageGuid);
			if (pl2) {
				this.reconcileLineSeries(pl2.rec, li, seriesRule, rp2.year * 10000 + (rp2.month + 1) * 100 + rp2.day)
					.catch(() => {});
			}
		}
		this.refreshRepeatStyle();
		const dom = t.line.domGuid || t.line.lineGuid;
		if (!t.line.noCaret) {
			if (move) await this.placeCaret(dom, move);
			else await this.restoreCaret(dom, t.line.caret);
		}
		/* Rule first, segments LAST — the same order the commit itself obeys,
		 * for the same reason (two writes to one line render twice, and the
		 * second render is the one that settles). */
		const undoLine = fanOut ? null : async () => {
			try {
				if (ruleUndo) {
					const rec2 = this.data.getRecord(t.line.pageGuid);
					const rf = rec2 ? await this.freshLine(rec2, ruleUndo.lineGuid) : null;
					if (rf) await this.writeRule(rf, ruleUndo.prevRule);
				}
				const lf = await this.lineItem(t.line);
				if (!lf) return;
				await lf.setSegments(prevSegs);
				this.refreshRepeatStyle();
				this.toast('Undone.');
			} catch (e) {}
		};
		this.toast(this.label(dt), undoLine);
		return true;
	}

	/* New dates go in front of the trailing hashtags, which is where they sit on
	 * every existing line: "text <date> #timeblock".
	 *
	 * The separator AFTER the date is only written when something follows it,
	 * where it is real formatting that keeps the chip off the next segment. It
	 * used to be written unconditionally, as a caret crutch: the date chip is
	 * inert to synthetic caret placement, so the span after it was the only
	 * thing we could aim at. That left a trailing blank on every line whose
	 * date landed last — provable in his data, and his report 2026-08-13.
	 * `caretToLineEnd` removes the need for the crutch.
	 *
	 * Returns the index of the date segment. */
	insertDate(segs, dt) {
		const at = segs.findIndex((s) => s.type === 'hashtag');
		const where = at < 0 ? segs.length : at;
		/* only add a leading separator when there is not already one, or a line
		 * ending in a space picks up a second one every time a date is set */
		const lead = this.needsGap(segs, where);
		const parts = [];
		if (lead) parts.push({ type: 'text', text: ' ' });
		parts.push({ type: 'datetime', text: dt.value() });
		if (where < segs.length) parts.push({ type: 'text', text: ' ' });
		segs.splice(where, 0, ...parts);
		return where + (lead ? 1 : 0);
	}

	/* True when segs[i-1] does not already end in whitespace. */
	needsGap(segs, i) {
		const prev = segs[i - 1];
		if (!prev) return false;
		return !(prev.type === 'text' && /\s$/.test(prev.text || ''));
	}

	/* ---- caret ----------------------------------------------------------
	 * setSegments does NOT move the caret: it stays at whatever offset it held,
	 * which is why setting a timeblock used to leave it stranded inside the tag.
	 * The only thing that moves it is a synthetic PointerEvent dispatched ON a
	 * segment's OWN span — dispatching at the .listitem (what elementFromPoint
	 * returns) does nothing — with clientX choosing the offset SPAN-RELATIVE, so
	 * a span's right edge lands the caret at its end. All verified live in
	 * 1.0.18. The datetime chip ignores this entirely, hence the guaranteed
	 * separator after every inserted date. */
	segmentSpans(lineGuid) {
		const li = document.querySelector('.listitem[data-guid="' + lineGuid + '"]');
		if (!li) return [];
		const all = Array.from(li.querySelectorAll('span[class*="lineitem-"]'));
		/* refs render a nested title span; keep only the outermost per segment */
		return all.filter((s) => !all.some((o) => o !== s && o.contains(s)));
	}

	/* Put the caret directly after the thing we just wrote.
	 *
	 * Do NOT address the target by segment index: Thymer MERGES adjacent text
	 * segments when the line is saved, so a 4-segment write can render as 3
	 * spans and the index silently points one segment too far — that is why the
	 * caret kept landing after the separator instead of against the date. Find
	 * the span by identity instead.
	 *
	 * `kind` is 'datetime' or 'hashtag'; `tag` is the hashtag text when it is
	 * one. A datetime chip refuses the caret, so for dates we aim at the LEFT
	 * edge of the span that follows it, which is the same visual position. */
	async placeCaret(lineGuid, kind, tag) {
		/* NOTE: this guid is the RENDERED row's, which inside a live search is the
		 * virtual V-guid and NOT the guid we wrote to. Passing the real line guid
		 * here finds nothing in the DOM, so the caret is never placed and focus is
		 * never restored — the row then looks focused and silently eats every
		 * keystroke until you click it. */
		let el = null;
		let atEnd = true;
		for (let i = 0; i < 24; i++) {
			const spans = this.segmentSpans(lineGuid);
			if (spans.length) {
				if (kind === 'eol') {
					/* Only ever used right after inserting a date, so wait for the
					 * chip to appear: measuring before the re-render gives the
					 * PREVIOUS layout, and the pointer then lands at the old x —
					 * which put the caret in front of the trailing hashtag rather
					 * than after it. */
					if (spans.some((sp) => /lineitem-datetime/.test(sp.className || ''))) {
						el = spans[spans.length - 1];
					}
				} else if (kind === 'hashtag') {
					el = spans.find((sp) => /lineitem-hashtag/.test(sp.className || '') && sp.textContent === tag) || null;
				} else {
					const at = spans.findIndex((sp) => /lineitem-datetime/.test(sp.className || ''));
					if (at >= 0 && spans[at + 1]) { el = spans[at + 1]; atEnd = false; }
					/* the date is LAST — there is no following span any more,
					 * because we stopped writing a blank one. Take the chip
					 * itself; the chip-is-last branch below routes it to
					 * caretToLineEnd, which is the same visual position and
					 * does not need the chip to accept a pointer. Without this
					 * the caret was never placed and focus never restored, and
					 * the row silently ate every keystroke. */
					else if (at >= 0) { el = spans[at]; atEnd = true; }
				}
			}
			if (el) break;
			await new Promise((r) => setTimeout(r, 25));
		}
		if (!el) return;
		/* one more frame so the rect we are about to measure is the settled one */
		await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 16)));

		/* THE CHIP IS LAST — there is no span after it to aim at, because we no
		 * longer write a blank one just to have a target. Use Thymer's own
		 * position factory instead: it lands the caret at the end of the line,
		 * which IS "just after the chip" in this case, and it does not care
		 * whether the last thing rendered accepts a pointer. */
		const spansNow = this.segmentSpans(lineGuid);
		if (el === spansNow[spansNow.length - 1]
			&& /lineitem-(datetime|hashtag)/.test(el.className || '')) {
			if (await this.caretToLineEnd(lineGuid)) return;
		}

		const r = el.getBoundingClientRect();
		if (!r.width && !r.height) return;
		this.pointAt(el, atEnd ? r.right - 1 : r.left + 1, r.top + r.height / 2);
	}

	/* Caret to the end of a line without synthesising a pointer, ported from
	 * Reshape's placeCaretAtLineEnd (mined from the bundle). Build the position
	 * with Thymer's own factory off the live caret's class and collapse the
	 * selection onto it: that moves the caret, clears the block range and
	 * repaints, and unlike a synthetic press it works against a chip.
	 * `lineGuid` is the RENDERED row's guid, so inside a live search this is the
	 * V-guid — which is exactly how the container map is keyed. */
	async caretToLineEnd(lineGuid) {
		try {
			let lv = null;
			let itemView = null;
			for (let i = 0; i < 20 && !itemView; i++) {
				for (const v of (window.g_universe && window.g_universe.listviews) || []) {
					for (const c of (v && v.containers) || []) {
						const iv = c && c.items_by_guid && c.items_by_guid[lineGuid];
						if (iv) { lv = v; itemView = iv; break; }
					}
					if (itemView) break;
				}
				if (!itemView) await new Promise((res) => setTimeout(res, 25));
			}
			if (!lv || !itemView) return false;
			const sel = lv.selection;
			const pos = sel && sel._caret && sel._caret.pos;
			const PosClass = pos && pos.constructor;
			if (!sel || typeof sel.collapse !== 'function'
				|| !PosClass || typeof PosClass.T !== 'function') return false;
			sel.collapse(PosClass.T(itemView, 'E'), true);
			/* keyboard focus back WITHOUT moving the caret — focus() on the
			 * wrapper is ignored, but the textarea takes it */
			try { window.g_virtual_input.$textarea.focus(); } catch (e) {}
			return true;
		} catch (e) { return false; }
	}

	/* Calling focus() on #virtualinput-wrapper does NOT work on its own: verified
	 * live, the call is ignored and activeElement stays on <body>. The only thing
	 * that re-arms the editor after a write is a pointer landing on a line. So
	 * "leave the caret alone" is not an option — every write must end in a
	 * placement, and the way to honour where the user was standing is to put the
	 * caret BACK there rather than not to move it. */
	pointAt(el, x, y) {
		const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y,
			button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: window };
		try {
			el.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
			el.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
		} catch (e) {}
		try {
			const vi = document.getElementById('virtualinput-wrapper');
			if (vi) vi.focus({ preventScroll: true });
		} catch (e) {}
	}

	/* Where the caret sits, expressed against the RENDERED spans so it can be put
	 * back after setSegments rebuilds the row. Must be taken while the caret is
	 * still live — before the date box takes focus, not after. */
	captureCaret(domGuid) {
		const spans = this.segmentSpans(domGuid);
		if (!spans.length) return null;
		let cr = null;
		try {
			const lv = this.activeListview();
			const c = lv && lv.$carets && lv.$carets.querySelector('.listview-caret');
			cr = c && c.getBoundingClientRect();
		} catch (e) {}
		if (!cr) return null;
		for (let i = 0; i < spans.length; i++) {
			const r = spans[i].getBoundingClientRect();
			if (cr.left >= r.left - 2 && cr.left <= r.right + 2 && cr.top >= r.top - 4 && cr.top <= r.bottom + 4) {
				return { index: i, dx: cr.left - r.left };
			}
		}
		return { index: spans.length - 1, dx: null }; // past the last span = end of line
	}

	async restoreCaret(domGuid, snap) {
		await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
		const spans = this.segmentSpans(domGuid);
		if (!spans.length) return;
		if (!snap) {
			const l = spans[spans.length - 1];
			const b = l.getBoundingClientRect();
			this.pointAt(l, b.right - 1, b.top + b.height / 2);
			return;
		}
		let el = spans[Math.min(snap.index, spans.length - 1)];
		let dx = snap.dx;
		const at = spans.indexOf(el);
		/* the chip cannot hold the caret; fall to the start of whatever follows */
		if (/lineitem-datetime/.test(el.className || '') && spans[at + 1]) { el = spans[at + 1]; dx = 0; }
		const r = el.getBoundingClientRect();
		const x = dx === null ? r.right - 1 : Math.max(r.left + 1, Math.min(r.left + dx, r.right - 1));
		this.pointAt(el, x, r.top + r.height / 2);
	}

	/* The rule rides along on the line as an invisible meta property, so it
	 * survives edits, syncs with the line, and leaves the visible text alone —
	 * Parham's 51 existing #recurring lines can be given a rule without being
	 * retyped. */
	readRule(line) {
		try {
			const raw = (line && line.props && line.props.rs_recur) || null;
			if (raw) return JSON.parse(raw);
		} catch (e) {}
		/* props can transiently lose rs_recur after our own writes (see
		 * recurKnown in onLoad); fall back to what this session knows */
		const g = line && (line.lineGuid || line.guid);
		if (g && this.recurKnown && this.recurKnown.has(g)) return this.recurKnown.get(g);
		/* a forward-series COPY shows (and edits) the ORIGINAL's rule — his
		 * ask: standing on a future occurrence, the setting is right there */
		const sid = line && line.props && line.props.rs_series;
		if (sid) {
			const st = ((window.g_universe && window.g_universe.itemsByGuid) || {})[sid];
			try { if (st && st.props && st.props.rs_recur) return JSON.parse(st.props.rs_recur); } catch (e) {}
			if (this.recurKnown && this.recurKnown.has(sid)) return this.recurKnown.get(sid);
		}
		return null;
	}

	/* The record-mode rows of the Custom panel: which DATE field the rule
	 * drives, which STATUS field + value means done (optional — without it
	 * the rule only powers the forward trail), and what to reset the status
	 * to (default: clear). Field lists come from the collection's own config;
	 * value lists for record-type fields from the linked collections'
	 * records, loaded when the menu opens. Everything lands in t.pageCtx,
	 * which writeDate persists into the rule. */
	async wirePageRows(pop, t) {
		const rec = this.data.getRecord(t.guid);
		if (!rec) return;
		const { fields, collGuid } = await this.pageFields(rec);
		if (!fields.length) { this.toast('Could not read this collection’s fields.'); return; }
		/* last-used choices per collection are remembered as DEFAULTS only */
		const remembered = (this.pageDefaults && collGuid && this.pageDefaults[collGuid]) || null;
		t.collGuid = collGuid;
		const dateFields = fields.filter((f) => (f.type === 'datetime' || f.type === 'date') && f.active !== false && f.id !== 'created_at' && f.id !== 'updated_at');
		const statusFields = fields.filter((f) => (f.type === 'record' || f.type === 'choice') && f.active !== false && f.id !== 'parent_page');
		const prevPr = this.pageRuleFor(t.guid);
		const prev = (prevPr && prevPr.rule) || null; /* a series copy seeds from the ORIGINAL's rule */
		/* an existing rule keeps its field; otherwise the Dates setting (the
		 * collection's exception, else the global name) comes before the
		 * last-used choice */
		const own = (this.dueByColl || {})[collGuid];
		const want = String(this.dueName || DUE_DATE_FIELD).trim().toLowerCase();
		const defDate = (prev && dateFields.find((f) => f.id === prev.dp))
			|| (own && dateFields.find((f) => f.id === own.f))
			|| dateFields.find((f) => String(f.label || '').trim().toLowerCase() === want)
			|| (remembered && dateFields.find((f) => f.id === remembered.dp))
			|| dateFields[0] || null;
		const seed = prev || remembered || {};
		t.pageCtx = {
			dp: defDate && defDate.id, dpl: defDate && defDate.label,
			sp: seed.sp, spl: null, dv: seed.dv, dvl: seed.dvl,
			rv: seed.rv, rvl: seed.rvl,
		};
		/* NO "DONE WHEN" OF ITS OWN: start from the Checkboxes rule for every
		 * page (his call 2026-10-23, "Done when borde starta med det förvalda
		 * värdet ifyllt"), the same wiring the advance falls back to. */
		if (!t.pageCtx.sp || !t.pageCtx.dv) {
			const gw = await this.pcGlobalRepeatWire(rec);
			const gf = gw && statusFields.find((f) => f.id === gw.sp);
			if (gf) {
				const nameOf = (v) => {
					if (!v) return null;
					if (gf.type === 'choice') { const c = (gf.choices || []).find((x) => String(x.id) === String(v)); return c ? c.label : null; }
					try { const r2 = this.data.getRecord(v); return r2 ? r2.getName() : null; } catch (e) { return null; }
				};
				t.pageCtx.sp = gw.sp;
				t.pageCtx.dv = gw.dv; t.pageCtx.dvl = nameOf(gw.dv);
				t.pageCtx.rv = gw.rv; t.pageCtx.rvl = nameOf(gw.rv);
			}
		}
		const prevSf = t.pageCtx.sp && statusFields.find((f) => f.id === t.pageCtx.sp);
		if (prevSf) t.pageCtx.spl = prevSf.label;

		const custom = pop.querySelector('.rs-custom');
		const holder = document.createElement('div');
		holder.className = 'rs-pagerows';
		holder.innerHTML = ''
			+ '<label><span>Date Field</span><span class="rs-sel rs-pf-date"><span class="rs-sel-lbl"></span><span class="ti ti-chevron-down"></span></span></label>'
			+ '<label><span>Done When</span><span class="rs-sel rs-pf-status"><span class="rs-sel-lbl"></span><span class="ti ti-chevron-down"></span></span></label>'
			+ '<label class="rs-pf-vrow" style="display:none"><span>Is Set To</span><span class="rs-sel rs-pf-dval"><span class="rs-sel-lbl"></span><span class="ti ti-chevron-down"></span></span></label>'
			+ '<label class="rs-pf-rrow" style="display:none"><span>Then Reset To</span><span class="rs-sel rs-pf-rval"><span class="rs-sel-lbl"></span><span class="ti ti-chevron-down"></span></span></label>';
		custom.insertBefore(holder, custom.firstChild);
		const dSel = holder.querySelector('.rs-pf-date');
		const sSel = holder.querySelector('.rs-pf-status');
		const vSel = holder.querySelector('.rs-pf-dval');
		const vRow = holder.querySelector('.rs-pf-vrow');
		const rSel = holder.querySelector('.rs-pf-rval');
		const rRow = holder.querySelector('.rs-pf-rrow');
		const lbl = (el, s2) => { el.querySelector('.rs-sel-lbl').textContent = s2 || '—'; };
		const paint = () => {
			lbl(dSel, t.pageCtx.dpl || t.pageCtx.dp);
			lbl(sSel, t.pageCtx.spl || (t.pageCtx.sp ? t.pageCtx.sp : 'pick a field'));
			vRow.style.display = t.pageCtx.sp ? '' : 'none';
			rRow.style.display = t.pageCtx.sp ? '' : 'none';
			lbl(vSel, t.pageCtx.dvl || (t.pageCtx.dv ? t.pageCtx.dv : 'pick a value'));
			lbl(rSel, t.pageCtx.rvl || (t.pageCtx.rv ? t.pageCtx.rv : 'cleared'));
			this.fit(pop);
		};
		/* value options for the chosen status field: choice options from the
		 * schema, or the linked collections' records */
		const valueItems = async (fdef) => {
			if (!fdef) return [];
			if (fdef.type === 'choice') {
				return ((fdef.choices || []).map((c) => [String(c.id), c.label || String(c.id)]));
			}
			/* record fields: the schema's filter_colguid names the linked
			 * collection; its records are the value space (wrappers carry a
			 * public .guid — bundle-verified) */
			const target = fdef.filter_colguid;
			if (!target) return [];
			const items = [];
			try {
				const all = await this.data.getAllCollections();
				const c = (all || []).find((x) => { try { return x.getGuid() === target; } catch (e) { return false; } });
				if (c) {
					const recs = await c.getAllRecords();
					for (const r2 of (recs || []).slice(0, 100)) {
						if (r2 && r2.guid) items.push([String(r2.guid), r2.getName() || String(r2.guid)]);
					}
				}
			} catch (e) {}
			return items;
		};
		dSel.addEventListener('click', () => {
			this.openSelMenu(dSel, dateFields.map((f) => [f.id, f.label || f.id]), t.pageCtx.dp, (v) => {
				const f = dateFields.find((x) => x.id === v);
				t.pageCtx.dp = v; t.pageCtx.dpl = f && f.label;
				t.wireTouched = true;
				paint();
			});
		});
		sSel.addEventListener('click', () => {
			const items = statusFields.map((f) => [f.id, f.label || f.id]);
			this.openSelMenu(sSel, items, t.pageCtx.sp || '', (v) => {
				const f = statusFields.find((x) => x.id === v);
				t.pageCtx.sp = v || null; t.pageCtx.spl = f && f.label;
				t.wireTouched = true;
				paint();
			});
		});
		vSel.addEventListener('click', async () => {
			const fdef = statusFields.find((x) => x.id === t.pageCtx.sp);
			const items = await valueItems(fdef);
			if (!items.length) { this.toast('No values found for that field.'); return; }
			this.openSelMenu(vSel, items, t.pageCtx.dv || '', (v) => {
				const it = items.find((x) => x[0] === v);
				t.pageCtx.dv = v; t.pageCtx.dvl = it && it[1];
				t.wireTouched = true;
				/* reset-to must never equal done-when (self-retrigger) */
				if (t.pageCtx.rv === v) { t.pageCtx.rv = null; t.pageCtx.rvl = null; }
				paint();
			});
		});
		rSel.addEventListener('click', async () => {
			const fdef = statusFields.find((x) => x.id === t.pageCtx.sp);
			/* the done-when value is excluded: resetting INTO the done state
			 * would re-trigger the advance on every later record edit */
			const items = [['', 'cleared']].concat((await valueItems(fdef)).filter((x) => x[0] !== t.pageCtx.dv));
			this.openSelMenu(rSel, items, t.pageCtx.rv || '', (v) => {
				const it = items.find((x) => x[0] === v);
				t.pageCtx.rv = v || null; t.pageCtx.rvl = v ? (it && it[1]) : null;
				t.wireTouched = true;
				paint();
			});
		});
		paint();
	}

	// ---- page recurrence ------------------------------------------------------
	/* Repeats on PAGES (his spec 2026-08-09): the rule binds to a CHOSEN date
	 * field (every collection names its dates differently) and, optionally, a
	 * CHOSEN status field + value that means done — when that value lands on
	 * the record, the date field advances and the status resets (to rv, or
	 * clears). Without a status field the rule still powers the forward
	 * trail, which is the Expenses case: lay every future occurrence out as
	 * real records for budgeting. Double-advance is contained by reading the
	 * record's LIVE values at processing time plus the in-memory lastAdvance
	 * map — a cross-device echo inside that window is the accepted trade. */
	pagePropValues(prop) {
		const out = [];
		try { for (const t of prop.texts() || []) out.push(String(t)); } catch (e) {}
		try { for (const c of prop.selectedChoices() || []) out.push(String(c)); } catch (e) {}
		return out;
	}

	async setPagePropValue(prop, type, value) {
		try {
			if (type === 'choice') { prop.setChoice(value ? [value] : []); return; }
			prop.set(value ? [value] : []);
		} catch (e) {}
	}

	/* PluginRecord has NO getCollection() (types.d.ts lists it on events only
	 * — the 1.2.2 pickers died on exactly that). Sanctioned route instead:
	 * a record row's pguid IS its collection root guid (bundle-verified), and
	 * PluginCollectionAPI.getGuid() returns the same, so getAllCollections()
	 * finds the right wrapper. */
	async pageFields(rec) {
		try {
			const collGuid = rec._getRow ? (rec._getRow() || {}).pguid : null;
			const all = await this.data.getAllCollections();
			const coll = (all || []).find((c) => { try { return c.getGuid() === collGuid; } catch (e) { return false; } }) || null;
			const cfg = coll && coll.getConfiguration ? coll.getConfiguration() : null;
			return { coll, collGuid, fields: (cfg && cfg.fields) || [] };
		} catch (e) { return { coll: null, collGuid: null, fields: [] }; }
	}

	/* The rule GOVERNING a record: its own, or — when the record is a
	 * forward-series COPY — the ORIGINAL's, found through rule.copies. The
	 * line series has exactly this via rs_series (his 1.2.1 ask: standing on
	 * a future occurrence, the setting is right there); pages lacked it, so
	 * a copy's date box showed Never and the series could only be changed
	 * from the original (his 2026-08-10 report). */
	pageRuleFor(guid) {
		if (!guid || !this.pageRules) return null;
		if (this.pageRules[guid]) return { origin: guid, rule: this.pageRules[guid] };
		for (const og in this.pageRules) {
			const copies = this.pageRules[og] && this.pageRules[og].copies;
			if (!copies) continue;
			for (const y in copies) {
				if (copies[y] === guid) return { origin: og, rule: this.pageRules[og] };
			}
		}
		return null;
	}

	async onRecordUpdated(ev) {
		/* any record change can flip a checkbox somewhere on screen — the
		 * cycle is debounced, so this is cheap */
		this.scheduleRepeatRefresh();
		if (this.time.onRecord(ev)) return;
		if (this.onRuleStoreEvent(ev)) return;
		const guid = ev && ev.recordGuid;
		if (guid && this.time.running('R' + guid) && ev.source && ev.source.isLocal) this.timePageDone(guid);
		if (guid && this.partyMode !== 'off' && ev.properties && ev.source && ev.source.isLocal) this.partyPage(ev, guid);
		const rule = guid && this.pageRules && this.pageRules[guid];
		if (!rule) return;
		/* TRASHING a page retires its rule (his 2026-08-10 ask: the plugin
		 * should clean up after itself). This is the only PROVABLE deletion
		 * signal available — there is no record.deleted event, and "getRecord
		 * returned null" is NOT proof: an unloaded page reads exactly the
		 * same, so sweeping on that would delete live rules for pages he
		 * simply had not opened. Series copies are retired with the origin. */
		if (ev.trashed === true) {
			const copies = rule.copies || {};
			const keys = [rsStoreKey(guid)];
			for (const y in copies) { if (copies[y]) { delete this.pageRules[copies[y]]; keys.push(rsStoreKey(copies[y])); } }
			delete this.pageRules[guid];
			await this.saveRules(keys);
			return;
		}
		if (this.recurBusy.has(guid)) return;
		/* ONLY THE CLIENT THAT MADE THE TICK ADVANCES IT. A device waking up gets
		 * the synced Done while its own copy of the rules can still be old: his
		 * phone, 2026-12-05 21:44, still held Stoner's rule after Reading had
		 * finished the book and cleared it, advanced the finished book to the next
		 * day and reset it to In Progress (and Reading there put the day off). */
		if (ev.source && ev.source.isLocal === false) return;
		const rec = this.data.getRecord(guid);
		if (!rec) return;
		/* A PAGE WHOSE DATE IS EMPTIED HAS NO REPEAT either (his ruling
		 * 2026-11-03, the line rule above). Decided from the write itself in
		 * ev.properties, on the client that made it, never from a read: a date
		 * written a breath ago can read back empty. */
		if (ev.properties && ev.source && ev.source.isLocal) {
			const { fields } = await this.pageFields(rec);
			const df = (fields || []).find((x) => x && (x.id === rule.dp || x.label === rule.dp));
			const k = df ? df.id : rule.dp;
			if (Object.prototype.hasOwnProperty.call(ev.properties, k) && rsEmptyValue(ev.properties[k])) {
				delete this.pageRules[guid];
				this.toast('Repeat removed with the date');
				await this.saveRules([rsStoreKey(guid)]);
				return;
			}
		}
		let spId = rule.sp;
		let dvVal = rule.dv;
		const dpId = rule.dp;
		/* legacy rules could store reset == done-when; honouring that would
		 * re-advance on EVERY later record edit (the status never leaves the
		 * done state) — treat it as clear */
		let rvVal = rule.rv && rule.rv !== dvVal ? rule.rv : null;
		/* A RULE WITHOUT "DONE WHEN" FOLLOWS THE CHECKBOX RULE FOR EVERY PAGE
		 * (his call 2026-10-23: "Det borde ha varit så från dag ett"). His
		 * "Marc Roque fyller år" was saved without the field and never moved
		 * while Settings said every page goes by Action Status. */
		if (!spId || !dvVal) {
			const gw = await this.pcGlobalRepeatWire(rec);
			if (!gw) return; /* advancing is ALWAYS status-driven */
			spId = gw.sp; dvVal = gw.dv; rvVal = gw.rv;
		}
		/* THE RULE MAY HAVE GONE DURING THE AWAITS ABOVE. `rule` was taken when
		 * the event arrived; a plugin that ends the repeat (__rsRecur.clear) and
		 * then writes Done must not see that Done read here as a tick (his report
		 * 2026-12-05: Reading finished Stoner, this handler, holding the rule from
		 * the Pages Read write, advanced it to the next day and reset it to In
		 * Progress). Habits clears the same way. */
		if (!this.pageRules || !this.pageRules[guid]) return;
		/* LIVE read, never the event payload: a replayed event against an
		 * already-reset record bails right here */
		const sprop = rec.prop(spId);
		if (!sprop || this.pagePropValues(sprop).indexOf(dvVal) < 0) return;
		const dprop = rec.prop(dpId);
		const cur = dprop && dprop.datetime();
		const p = cur && cur.getParts();
		if (!p || p.year === undefined) return;
		const due = p.year * 10000 + (p.month + 1) * 100 + p.day;
		const now = new Date();
		const today = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
		const la = this.lastAdvance && this.lastAdvance.get(guid);
		if (la && la.to === due && Date.now() - la.at < 8000) return; /* our own echo */
		const next = rule.tr === 'f' ? 0 : recurAdvance(rule, due, today);
		this.recurBusy.add(guid);
		try {
			const { fields } = await this.pageFields(rec);
			const sdef = fields.find((f) => f.id === spId) || {};
			if (!next) {
				/* forward-trail rules never advance (the series is laid out);
				 * an exhausted until ends the rule entirely */
				if (rule.tr !== 'f' && rule.u) {
					delete this.pageRules[guid];
					this.toast('Repeat finished for ' + (rec.getName() || 'page'));
					await this.saveRules([rsStoreKey(guid)]);
				}
				return;
			}
			const nd = recurYmdToDate(next);
			const dt = p.hours === undefined
				? DateTime.dateOnly(nd.getFullYear(), nd.getMonth(), nd.getDate())
				: DateTime.dateAndTime(nd.getFullYear(), nd.getMonth(), nd.getDate(), p.hours, p.minutes || 0, 0);
			/* BACKWARDS TRAIL, same model as lines (his call 2026-08-10): the
			 * ticked ORIGINAL stays done on its old date — it IS the history,
			 * with its backlinks — and a fresh DUPLICATE carries the rule
			 * forward on the next date. The rule is keyed by record guid, so it
			 * is RE-KEYED to the duplicate, which costs one savePrefs (config
			 * write + plugin reload) per tick on this trail type. Echo safety:
			 * the original's pageRules entry is gone, so replays bail at the
			 * top; the duplicate is reset to rvVal (never the done value), so
			 * events from our own writes bail on the status check. */
			if (rule.tr === 'b') {
				const dst = await this.duplicateRecordShallow(rec);
				if (!dst) { this.toast('Could not create the next copy — repeat unchanged.'); return; }
				const dp2 = dst.prop(dpId);
				if (dp2) { try { dp2.set(dt.value()); } catch (e2) {} }
				const sp2 = dst.prop(spId);
				if (sp2) { try { await this.setPagePropValue(sp2, sdef.type, rvVal); } catch (e2) {} }
				delete this.pageRules[guid];
				if (dst.guid) { const { mv, ...carry } = rule; this.pageRules[dst.guid] = carry; }
				this.toast('Done stays · next: ' + this.label(dt) + '  ·  ' + recurLabel(rule));
				await this.saveRules([rsStoreKey(guid), rsStoreKey(dst.guid)]);
				return;
			}
			if (this.timeStopDone !== false) this.time.onDone('R' + guid);
			this.time.onNext('R' + guid);
			dprop.set(dt.value());
			await this.setPagePropValue(sprop, sdef.type, rvVal);
			if (this.lastAdvance) this.lastAdvance.set(guid, { to: next, at: Date.now() });
			this.toast((rec.getName() || 'Page') + ' → ' + this.label(dt) + '  ·  ' + recurLabel(rule));
		} finally {
			setTimeout(() => this.recurBusy.delete(guid), 1500);
		}
	}

	/* The Checkboxes rule for every page, read as a repeat's wiring: its
	 * property, its first Done value, and the reset. The reset is the rule's
	 * first In Progress value (every one of his 71 working page repeats
	 * resets to In Progress), else Not Done; Not Done alone is In Backlog
	 * for him, which would hide the next occurrence. Null when the switch is
	 * off or the page's collection has no property of that name. */
	async pcGlobalRepeatWire(rec) {
		if (!this.pcGlobal()) return null;
		try { await this.pcCatalog(); } catch (e) {}
		let collGuid = null;
		try { collGuid = rec._getRow ? (rec._getRow() || {}).pguid : null; } catch (e) {}
		const cfg = collGuid ? this.pcGlobalFor(collGuid) : null;
		if (!cfg || !cfg.sp) return null;
		const map = this.pcMap(cfg);
		const dv = (map.done || [])[0];
		if (dv == null) return null;
		const rv = (map.started || [])[0] != null ? map.started[0] : (map.tasks || [])[0];
		return { sp: cfg.sp, dv: String(dv), rv: rv != null && String(rv) !== String(dv) ? String(rv) : null };
	}

	/* Duplicate a record with its property values — Reshape's proven recipe
	 * (createRecord, poll until readable, per-type value copy). nameOverride
	 * carries a rendered copy-name template; omitted = the original's name. */
	async duplicateRecordShallow(rec, nameOverride) {
		const { coll, fields } = await this.pageFields(rec);
		if (!coll) return null;
		let guid = null;
		try { guid = await coll.createRecord(nameOverride != null ? nameOverride : (rec.getName() || '')); } catch (e) {}
		if (!guid) return null;
		let dst = this.data.getRecord(guid);
		for (let i = 0; !dst && i < 16; i++) { await new Promise((r) => setTimeout(r, 120)); dst = this.data.getRecord(guid); }
		if (!dst) return null;
		for (const f of fields) {
			if (!f.active || f.read_only || f.type === 'dynamic') continue;
			if (f.id === 'title' || f.id === 'created_at' || f.id === 'updated_at' || f.id === 'collection' || f.id === 'parent_page' || f.id === 'banner') continue;
			const from = rec.prop(f.id);
			const to = dst.prop(f.id);
			if (!from || !to) continue;
			try {
				if (f.type === 'choice') { const c = from.selectedChoices(); if (c && c.length) to.setChoice(c); }
				else if (f.type === 'datetime' || f.type === 'date') { const d = from.datetime(); if (d) to.set(d.value()); }
				else if (f.type === 'number') { const n = f.many ? from.numbers() : from.number(); if (n !== null && n !== undefined && (!Array.isArray(n) || n.length)) to.set(n); }
				else if (f.type === 'text' || f.type === 'url') { const t2 = f.many ? from.texts() : from.text(); if (t2 && (!Array.isArray(t2) || t2.length)) to.set(t2); }
				else if (f.type === 'record' || f.type === 'user') { const g = from.texts(); if (g && g.length) to.set(f.many ? g : g[0]); }
			} catch (e) {}
		}
		return dst;
	}

	/* Forward-trail reconcile for a PAGE rule: rule.copies remembers every
	 * copy by occurrence day (his follow-up spec) — shorten the until and the
	 * superfluous NOT-completed copies are trashed, extend it and the missing
	 * days are laid out. Caller saves prefs afterwards. */
	/* Restores what a non-fan-out page commit wrote: the date, and when a rule
	 * was touched, the pageRules entry and the collection default that rode
	 * with it. savePrefs LAST, exactly as the commit does — and it reloads the
	 * plugin again, which is why the stash is consumed before any of this runs
	 * rather than after. */
	async applyPageUndo(st, ruleTouched) {
		try {
			const r2 = this.data.getRecord(st.guid);
			const p2 = r2 && r2.prop(st.dpId);
			if (p2) { if (st.prevDT == null) p2.set([]); else p2.set(st.prevDT); }
			if (ruleTouched) {
				this.pageRules = this.pageRules || {};
				if (st.prevRule) this.pageRules[st.originGuid] = st.prevRule;
				else delete this.pageRules[st.originGuid];
				if (st.collGuid) {
					this.pageDefaults = this.pageDefaults || {};
					if (st.prevDefaults) this.pageDefaults[st.collGuid] = st.prevDefaults;
					else delete this.pageDefaults[st.collGuid];
				}
				await this.saveRules([rsStoreKey(st.originGuid), st.collGuid ? RS_STORE_DEFAULTS : null], true);
			}
			this.toast('Undone.');
		} catch (e) {}
	}
	/* The offer the reload ate. Consumed FIRST so a failed undo cannot be
	 * offered twice, and dropped silently once it is stale. */
	reofferPageUndo() {
		let parked = null;
		try {
			const raw = localStorage.getItem(RS_UNDO_KEY);
			if (raw) parked = JSON.parse(raw);
			localStorage.removeItem(RS_UNDO_KEY);
		} catch (e) { return; }
		if (!parked || !parked.state) return;
		if (Date.now() - (parked.ts || 0) > RS_UNDO_TTL) return;
		this.toast(parked.msg || 'Repeat set', () => this.applyPageUndo(parked.state, true));
	}

	async reconcilePageSeries(rec, rule) {
		if (!rule) return;
		rule.copies = rule.copies || {};
		const dprop = rec.prop(rule.dp);
		const cur = dprop && dprop.datetime();
		const p = cur && cur.getParts();
		let due = p && p.year !== undefined ? p.year * 10000 + (p.month + 1) * 100 + p.day : 0;
		/* the dp value was written a breath ago and can read back EMPTY
		 * (live-caught 2026-08-10: first commit laid out zero copies) — the
		 * rule was just anchored on the committed date, so the anchor is the
		 * authoritative fallback */
		if (!due) due = rule.a || 0;
		const wanted = rule.tr === 'f' && due ? recurOccurrences({ ...rule, a: due }, due, 100) : [];
		if (rule.tr === 'f' && wanted.length === 100) this.toast('Forward trail capped at 100 copies');
		const wantedSet = new Set(wanted);
		for (const ymd of Object.keys(rule.copies)) {
			const occ = +ymd;
			if (wantedSet.has(occ)) { wantedSet.delete(occ); continue; }
			const copy = this.data.getRecord(rule.copies[ymd]);
			if (copy) {
				/* completed copies are history — never trashed */
				let doneNow = false;
				if (rule.sp && rule.dv) {
					const sp2 = copy.prop(rule.sp);
					doneNow = !!sp2 && this.pagePropValues(sp2).indexOf(rule.dv) >= 0;
				}
				if (!doneNow) { try { copy.trash(); } catch (e) {} }
			}
			delete rule.copies[ymd];
		}
		for (const occ of [...wantedSet].sort((a, b) => a - b)) {
			/* the copy's name from the template: {title} = the snapshot taken
			 * at rule commit (renaming the original never ripples), {n} = the
			 * occurrence's ordinal with the original as #1 */
			const name = rule.nt
				? recurCopyName(rule.nt, rule.nb || rec.getName() || '', occ, wanted.indexOf(occ) + 2)
				: null;
			const dst = await this.duplicateRecordShallow(rec, name);
			if (!dst) continue;
			const d = recurYmdToDate(occ);
			const dt = p && p.hours !== undefined
				? DateTime.dateAndTime(d.getFullYear(), d.getMonth(), d.getDate(), p.hours, p.minutes || 0, 0)
				: DateTime.dateOnly(d.getFullYear(), d.getMonth(), d.getDate());
			const dp2 = dst.prop(rule.dp);
			if (dp2) { try { dp2.set(dt.value()); } catch (e) {} }
			rule.copies[String(occ)] = dst.guid || null;
		}
	}

	/* FORWARD-TRAIL SERIES for a line (his spec 2026-08-09, incl. the
	 * follow-up): every copy carries rs_series = the original's guid and
	 * rs_occ = its occurrence day, so the series can be RECONCILED whenever
	 * the rule is edited — shorten the until and the now-superfluous copies
	 * are deleted (completed ones stay, they are history), extend it and the
	 * missing occurrences are laid out from the right day. Runs on every rule
	 * commit and on Clear; a rule without trail 'f' (or without an until, or
	 * counted from completion — recurOccurrences returns [] for both) simply
	 * reconciles to an empty set. Cap 100 copies, toasted when hit. */
	async reconcileLineSeries(rec, li, rule, dueYmd) {
		if (!rec || !li) return;
		const wanted = rule && rule.tr === 'f' ? recurOccurrences({ ...rule, a: dueYmd }, dueYmd, 100) : [];
		if (rule && rule.tr === 'f' && wanted.length === 100) this.toast('Forward trail capped at 100 copies');
		const all = await rec.getLineItems(false).catch(() => null);
		if (!all) return;
		const mine = [];
		let template = null;
		for (const x of all) {
			let raw = null;
			try { raw = x._getItem ? x._getItem() : null; } catch (e) {}
			if (!raw || rsGone(raw)) continue;
			if (x.guid === li.guid) template = { li: x, raw };
			if (raw.mp && raw.mp.rs_series === li.guid) mine.push({ li: x, occ: +raw.mp.rs_occ || 0 });
		}
		if (!template) return;
		const wantedSet = new Set(wanted);
		/* deletions first (fresh handles per delete — the stale-handle law) */
		for (const m of mine) {
			if (wantedSet.has(m.occ)) { wantedSet.delete(m.occ); continue; }
			let s = null;
			try { s = await m.li.getTaskStatus(); } catch (e) {}
			if (s === 'done' || s === 'canceled') continue; /* completed copies are history */
			const fresh = await this.freshLine(rec, m.li.guid);
			if (fresh) { try { await fresh.delete(); } catch (e) {} }
		}
		if (!wantedSet.size) return;
		/* creations: chronological, chained after the original (or after the
		 * last existing series copy). Deletes above invalidated handles, so
		 * take ONE fresh snapshot; creations do not invalidate. */
		const a2 = await rec.getLineItems(false).catch(() => null);
		if (!a2) return;
		const orig = a2.find((x) => x.guid === li.guid);
		if (!orig) return;
		const origRaw = orig._getItem ? orig._getItem() : null;
		const parentLi = origRaw && origRaw.pguid ? (a2.find((x) => x.guid === origRaw.pguid) || null) : null;
		const segsBase = orig.segments.map((s) => ({ type: s.type, text: s.text }));
		const di = segsBase.findIndex((s) => s.type === 'datetime');
		if (di < 0) return;
		const baseParts = new DateTime(segsBase[di].text).getParts();
		let anchorLi = orig;
		const kept = [];
		for (const x of a2) {
			let raw = null;
			try { raw = x._getItem ? x._getItem() : null; } catch (e) {}
			if (raw && !rsGone(raw) && raw.mp && raw.mp.rs_series === li.guid) kept.push({ li: x, occ: +raw.mp.rs_occ || 0 });
		}
		if (kept.length) anchorLi = kept[kept.length - 1].li; /* chain after the last existing copy */
		/* Name Copies on a LINE: the copy already IS the title (a clone), so
		 * the template is applied as an affix pair around {title} — the part
		 * before it lands at the line start, the part after it lands on the
		 * last text segment BEFORE the date chip (where a human would write
		 * it). A template without {title} is treated as a suffix. The
		 * sentinel split survives recurCopyName's whitespace collapse. */
		const affixOf = rule && rule.nt ? (occ2, n2) => {
			const parts = recurCopyName(rule.nt, '\u0000', occ2, n2).split('\u0000');
			return parts.length > 1
				? { pre: parts[0].trim(), suf: parts.slice(1).join(' ').trim() }
				: { pre: '', suf: parts[0].trim() };
		} : null;
		for (const occ of [...wantedSet].sort((a, b) => a - b)) {
			const d = recurYmdToDate(occ);
			const dt = baseParts.hours === undefined
				? DateTime.dateOnly(d.getFullYear(), d.getMonth(), d.getDate())
				: DateTime.dateAndTime(d.getFullYear(), d.getMonth(), d.getDate(), baseParts.hours, baseParts.minutes || 0, 0);
			const segs = segsBase.map((s) => ({ ...s }));
			segs[di] = { type: 'datetime', text: dt.value() };
			if (affixOf) {
				const { pre, suf } = affixOf(occ, wanted.indexOf(occ) + 2);
				if (suf) {
					let j = di - 1;
					while (j >= 0 && !(segs[j].type === 'text' && typeof segs[j].text === 'string')) j--;
					if (j >= 0) segs[j] = { ...segs[j], text: segs[j].text.replace(/\s*$/, '') + ' ' + suf + ' ' };
					else segs.splice(di, 0, { type: 'text', text: suf + ' ' });
				}
				if (pre) {
					if (segs[0] && segs[0].type === 'text' && typeof segs[0].text === 'string') {
						segs[0] = { ...segs[0], text: pre + ' ' + segs[0].text.replace(/^\s*/, '') };
					} else {
						segs.unshift({ type: 'text', text: pre + ' ' });
					}
				}
			}
			try {
				const copy = await rec.createLineItem(parentLi, anchorLi, 'task');
				if (!copy) continue;
				await copy.setMetaProperty('rs_series', li.guid);
				await copy.setMetaProperty('rs_occ', occ);
				await copy.setSegments(segs);
				anchorLi = copy;
			} catch (e) {}
		}
	}

	/* the rule of a line that has just lost its date (see onLineUpdated). The
	 * line is read again: only a line that still has no date and still carries
	 * a rule loses it. Copies a forward trail laid out are left alone; they are
	 * dated lines of their own. */
	async dropDatelessLineRule(ev) {
		const guid = ev.lineItemGuid;
		if (!guid || this.recurBusy.has(guid)) return;
		const li = await ev.getLineItem();
		if (!li || !rsRawRule(li)) return;
		if ((li.segments || []).some((x) => x.type === 'datetime')) return;
		await this.writeRule(li, null);
		this.refreshRepeatStyle();
		this.scheduleSweep(guid);
		this.toast('Repeat removed with the date');
	}

	async writeRule(li, rule) {
		try {
			await li.setMetaProperty('rs_recur', rule ? JSON.stringify(rule) : null);
			if (this.recurKnown && li && li.guid) this.recurKnown.set(li.guid, rule || null);
		} catch (e) {}
	}

	/* Ticking a recurring task un-ticks it and moves it to the next occurrence.
	 * Our own write fires more lineitem.updated events, hence the guard — without
	 * it the handler re-enters itself and walks the date forward forever. */
	async onLineUpdated(ev) {
		/* String literals, not the documented status constants: types.d.ts lists
		 * them but they are NOT defined in the plugin sandbox, so referencing one
		 * throws and the handler dies silently. Verified live. */
		if (ev && ev.eventName === 'lineitem.updated') this.scheduleRepeatRefresh();
		if (!ev) return;
		/* order-by-status hooks: any status change is a candidate (sweep()
		 * checks the section's rs_order itself), and every event nudges the
		 * collector GC so hand-dragged-out tasks leave no empty collectors */
		if (typeof ev.status === 'string') this.scheduleSweep(ev.lineItemGuid);
		/* segment edits can change the line's SLOT TAG (⌘1-9, or typing one)
		 * — an arrival-class sweep reroutes it in hashtag sections; the
		 * typing guard keeps a line being written untouched */
		else if (typeof ev.hasSegments === 'function' ? ev.hasSegments() : ev.segments) this.scheduleSweep(ev.lineItemGuid, true); /* `ev.segments` never arrives at runtime (types.d.ts is stale); hasSegments() does. Without it a task typed into a grouped section was never filed (his report 2026-11-03) */
		this.scheduleBinGC();
		/* A LINE WHOSE DATE IS GONE HAS NO REPEAT (his ruling 2026-11-03: "om man
		 * tar bort datumet på en rad så är det inte meningen att den ska ha kvar
		 * varken datum eller upprepning"). Clear in the box always did this; a
		 * date deleted in the text, or by another plugin, left the rule behind,
		 * invisible, and a repeating task is never filed, so a cancelled one
		 * stayed out of Done. Read from the event's own segments (the write
		 * itself), on the client that made it. */
		try {
			const evSegs = typeof ev.getSegments === 'function' ? ev.getSegments() : null;
			if (evSegs && ev.source && ev.source.isLocal && !evSegs.some((x) => x && x.type === 'datetime')) {
				this.dropDatelessLineRule(ev).catch(() => {});
			}
		} catch (e) {}
		if ((ev.status === 'done' || ev.status === 'canceled') && ev.source && ev.source.isLocal) this.time.onDone('L' + ev.lineItemGuid);
		if (ev.status !== 'done') return;
		if (ev.source && ev.source.isLocal) this.party.done('L' + ev.lineItemGuid, ev);
		const guid = ev.lineItemGuid;
		if (!guid || this.recurBusy.has(guid)) return;
		let li = null;
		try { li = await ev.getLineItem(); } catch (e) {}
		if (!li) return;
		/* The EVENT said done; make sure the LINE still is. A 'done' event can
		 * arrive again well after the fact (sync echo of the original tick,
		 * observed ~1s later — past the recurBusy window), and advancing on the
		 * echo walked the date one extra day. After our advance the status is
		 * already 'none', so a stale echo bails here. */
		try { if (await li.getTaskStatus() !== 'done') return; } catch (e) {}
		const rule = this.readRule(li);
		if (!rule || !rule.f) return;
		/* forward trail: the whole series is laid out as real copies, so a
		 * tick simply COMPLETES that occurrence — nothing advances */
		if (rule.tr === 'f') return;

		const segs = li.segments.map((x) => ({ type: x.type, text: x.text }));
		const i = segs.findIndex((x) => x.type === 'datetime');
		if (i < 0) return;
		const cur = new DateTime(segs[i].text);
		const p = cur.getParts();
		if (p.year === undefined) return;
		const due = p.year * 10000 + (p.month + 1) * 100 + p.day;
		const now = new Date();
		const today = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();

		/* Replay dedupe: if the line already sits on the exact date WE advanced
		 * it to moments ago, this event is an echo of that tick, not a new one —
		 * advancing again is the observed "jumps one more day a second later".
		 * A genuine immediate re-tick within the window is the trade-off, and
		 * re-ticking a chore you just watched advance is not a real flow. */
		const la = this.lastAdvance && this.lastAdvance.get(guid);
		if (la && la.to === due && Date.now() - la.at < 8000) return;

		/* CROSS-DEVICE dedupe — the in-memory guards above only exist on the
		 * client that did the advance, and the plugin runs on EVERY client.
		 * A phone waking up later can process the original done-event against
		 * a store where the date has already synced to the advanced day while
		 * the status momentarily still reads done: its local guards all pass
		 * and the date walks ONE MORE step (his Aug 8 tick ending on Aug 10).
		 * So the advance leaves a token ON THE LINE (rs_adv meta property,
		 * synced like everything else): "advanced to t on day d". A done-event
		 * for a line whose due already equals a token minted TODAY is an
		 * advance that already happened somewhere — skip. Trade-offs, both
		 * documented: deliberately re-ticking the same chore twice in one day
		 * is ignored (push with ⌃+ instead), and an echo processed in the
		 * minutes right after midnight can slip the same-day check. */
		let adv = null;
		try { adv = li.props && li.props.rs_adv ? JSON.parse(li.props.rs_adv) : null; } catch (e2) {}
		if (adv && adv.t === due && adv.d === today) return;

		const next = recurAdvance(rule, due, today);
		if (!next) {
			/* an until-dated rule that has run out: this tick is FINAL. The task
			 * stays done; drop the rule so the glyph disappears and the line
			 * behaves like any other from here on. */
			if (rule.u) {
				this.recurBusy.add(guid);
				try {
					await this.writeRule(li, null);
					this.refreshRepeatStyle();
					this.toast('Repeat finished — stays done');
				} catch (e) {
				} finally {
					setTimeout(() => this.recurBusy.delete(guid), 1500);
				}
			}
			return;
		}
		const nd = recurYmdToDate(next);
		const dt = p.hours === undefined
			? DateTime.dateOnly(nd.getFullYear(), nd.getMonth(), nd.getDate())
			: DateTime.dateAndTime(nd.getFullYear(), nd.getMonth(), nd.getDate(), p.hours, p.minutes || 0, p.seconds || 0);
		/* A date RANGE moves as a BLOCK: the end shifts by the same number of
		 * days as the start, so "Mon–Fri every week" stays five days long.
		 * Before this, ticking a repeating range silently DROPPED the end date —
		 * his "repeat doesn't work with an end date" report. */
		const rEnd = cur.getRangeEnd();
		if (rEnd) {
			const ep = rEnd.getParts();
			if (ep.year !== undefined) {
				const shift = Math.round((nd - recurYmdToDate(due)) / 86400000);
				const ed = new Date(ep.year, ep.month, ep.day + shift);
				dt.setRangeEnd(ep.hours === undefined
					? DateTime.dateOnly(ed.getFullYear(), ed.getMonth(), ed.getDate())
					: DateTime.dateAndTime(ed.getFullYear(), ed.getMonth(), ed.getDate(), ep.hours, ep.minutes || 0, ep.seconds || 0));
			}
		}

		/* BACKWARDS TRAIL, corrected semantics (his 2026-08-09 report): the
		 * ticked ORIGINAL stays done — it IS the history, with its backlinks —
		 * and a fresh DUPLICATE carries the rule (and glyph) forward on the
		 * next date, taking the original's slot in the list. Every generation
		 * is a NEW line, which also sidesteps the same-day advance token that
		 * made the first version fire only once. The rs_adv token written on
		 * the original blocks another device replaying this done-event before
		 * the rule removal has synced. */
		if (rule.tr === 'b') {
			this.recurBusy.add(guid);
			try {
				const rec = await ev.getRecord();
				const all = rec ? await rec.getLineItems(false) : null;
				const meRaw = all ? (() => { const m = all.find((x) => x.guid === guid); try { return m && m._getItem ? m._getItem() : null; } catch (e2) { return null; } })() : null;
				const parentLi = meRaw && meRaw.pguid ? (all.find((x) => x.guid === meRaw.pguid) || null) : null;
				let beforeLi = null;
				if (all && meRaw) {
					let prevGuid = null;
					for (const x of all) {
						let r2 = null;
						try { r2 = x._getItem ? x._getItem() : null; } catch (e2) {}
						if (!r2 || rsGone(r2) || r2.pguid !== meRaw.pguid) continue;
						if (x.guid === guid) { beforeLi = prevGuid ? all.find((y) => y.guid === prevGuid) : null; break; }
						prevGuid = x.guid;
					}
				}
				const copy = rec && await rec.createLineItem(parentLi, beforeLi, 'task');
				if (copy) {
					await copy.setMetaProperty('rs_recur', JSON.stringify(rule));
					if (this.recurKnown) this.recurKnown.set(copy.guid, rule);
					const csegs = segs.map((s) => ({ ...s }));
					csegs[i] = { type: 'datetime', text: dt.value() };
					await copy.setSegments(csegs);
				}
				try { await li.setMetaProperty('rs_adv', JSON.stringify({ t: due, d: today })); } catch (e2) {}
				await this.writeRule(li, null);
				this.refreshRepeatStyle();
				this.toast('Done stays · next: ' + this.label(dt) + '  ·  ' + recurLabel(rule));
			} catch (e) {
			} finally {
				setTimeout(() => this.recurBusy.delete(guid), 1500);
			}
			return;
		}

		this.recurBusy.add(guid);
		try {
			/* Status FIRST, segments LAST — the doctrine holds here too: two
			 * writes to the same line and the one that must settle the render is
			 * the segment write. The old order (segments, then status) left the
			 * desktop state without props.rs_recur, which killed the glyph on
			 * the ticked line and made the Tasks view lose the due date. */
			this.time.onNext('L' + guid);
			await li.setTaskStatus('none');
			/* the cross-device token rides the line; segments stay LAST (doctrine) */
			try { await li.setMetaProperty('rs_adv', JSON.stringify({ t: next, d: today })); } catch (e2) {}
			segs[i] = { type: 'datetime', text: dt.value() };
			await li.setSegments(segs);
			this.recurKnown.set(guid, rule);
			if (this.lastAdvance) this.lastAdvance.set(guid, { to: next, at: Date.now() });
			this.toast('Next: ' + this.label(dt) + '  ·  ' + recurLabel(rule));
		} catch (e) {
		} finally {
			setTimeout(() => this.recurBusy.delete(guid), 1500);
		}
	}

	/* Coalesce refreshRepeatStyle: many triggers in a burst (a write's events,
	 * a search rendering its rows) become one rebuild. */
	scheduleRepeatRefresh() {
		if (this.repPending) return;
		this.repPending = true;
		setTimeout(() => {
			this.repPending = false;
			if (this.dead) return;
			this.refreshRepeatStyle();
			this.refreshBinStyle();
			this.refreshProgressStyle();
			try { this.refreshPageChecks(); } catch (e) {}
			try { this.time.refresh(); } catch (e) {}
			this.arrivalScan();
			this.drainDeferredArrivals();
			try { this.roofIndentPass(); } catch (e) {}
		}, 300);
	}

	// ---- page checkboxes ------------------------------------------------------
	/* Pages get a checkbox, like todos have (his 2026-08-13 feature): on
	 * lone-reference lines in documents and on page rows in live searches,
	 * a box that READS the page's status property and WRITES it on click.
	 * His read rule: checked = the status is Done or Dropped (any status
	 * that is neither renders unchecked). Unchecking writes the collection's
	 * reset value. The wiring is per collection — every collection names its
	 * fields differently — and is SEEDED from pageDefaults, i.e. from what
	 * the date box's page-repeat pickers already learned. A collection with
	 * no wiring shows no checkbox until its wiring exists.
	 * NOT rendered on inline references (his call): the lone-ref test only
	 * matches a line whose sole content is the reference. */

	/* Collection names for the Settings list, resolved once per load. */
	async pcFillNames() {
		try {
			const cols = await this.data.getAllCollections();
			for (const c of cols || []) {
				let g = null; let nm = '';
				try { g = c.guid || (c.getGuid && c.getGuid()); } catch (e) {}
				try { nm = (c.getConfiguration && c.getConfiguration().name) || ''; } catch (e) {}
				if (g && nm && this.pcColNames) this.pcColNames[g] = nm;
			}
		} catch (e) {}
	}

	/* THE GLOBAL RULE (his 2026-08-15 ask). One property matched BY NAME across
	 * every collection that has it, so a workspace where every collection
	 * carries the same "Action Status" is configured once instead of N times.
	 * A per-collection configuration always wins over it.
	 *
	 * Matching by name is what makes it global, and value ids still have to
	 * line up — which they do exactly when the collections share one linked
	 * value collection (his do: every Action Status points at Action Types).
	 * Where they do not, no value matches and that collection simply gets no
	 * boxes, which is the honest outcome rather than a wrong one. */
	pcGlobal() {
		if (!this.pageCheckGlobalOn) return null; /* the switch gates it entirely */
		const g = this.pageCheckGlobal;
		return (g && g.name && g.map && Object.keys(g.map).length) ? g : null;
	}

	pcEnabled(collGuid) {
		if (!collGuid) return false;
		if (this.pcGlobal()) return true; /* global on: it speaks for every collection */
		return !!this.pcCfg()[collGuid];
	}

	pcAnyEnabled() { return Object.keys(this.pcCfg()).length > 0 || !!this.pcGlobal(); }

	/* The global rule as a per-collection configuration, if that collection
	 * carries a field with the configured name. Needs the schema, so it is
	 * only answerable once the catalog is in. */
	pcGlobalFor(collGuid) {
		const gl = this.pcGlobal();
		if (!gl || !this.pcCat) return null;
		const info = this.pcCat.find((c) => c.guid === collGuid);
		if (!info) return null;
		const want = String(gl.name).trim().toLowerCase();
		const f = info.fields.find((x) => String(x.label || '').trim().toLowerCase() === want);
		if (!f) return null;
		return { sp: f.id, map: gl.map, off: (gl.off || []).slice(), _type: f.type };
	}

	/* Resolve a collection's wiring once per session. Async because it walks
	 * collections; refreshPageChecks kicks it and repaints when it lands. */
	async pcResolveWire(collGuid) {
		if (!this.pcWire || this.pcWire.has(collGuid)) return;
		/* CONFIGURED collections need no discovery: the dialog already said
		 * which property and which values mean what. */
		/* the global rule, when on, REPLACES every per-collection configuration
		 * — they stay stored and come back untouched when it is switched off */
		let cfg = this.pcGlobal() ? null : this.pcCfg()[collGuid];
		if (!cfg && this.pcGlobal()) {
			cfg = this.pcGlobalFor(collGuid);
			if (!cfg) {
				/* One catalog fetch for the whole workspace, not one per
				 * collection per refresh: without the guard each unresolved
				 * collection re-armed the fetch and the refresh that follows
				 * it, which is the same runaway as above by another route. */
				if (!this.pcCat && !this.pcCatPending) {
					this.pcCatPending = true;
					this.pcCatalog().then(() => {
						this.pcCatPending = false;
						if (this.pcWire) { this.pcWire.clear(); this.scheduleRepeatRefresh(); }
					}, () => { this.pcCatPending = false; });
				}
				this.pcWire.set(collGuid, null);
				return;
			}
		}
		if (cfg && cfg.sp && this.pcValueStates(cfg).size) {
			let type = cfg._type || 'record';
			try {
				const info = (this.pcCat || []).find((c) => c.guid === collGuid);
				const f = info && info.fields.find((x) => x.id === cfg.sp);
				if (f) type = f.type;
			} catch (e) {}
			/* The toast names the value it just wrote. A configuration stores
			 * ids, not names, so the generic words are the floor — but the
			 * repeat wiring already learned this collection's own labels, and
			 * for a collection ADOPTED from the retired "On all pages" switch
			 * they are exactly the values in play. Use them when they match, so
			 * that adoption did not quietly turn "Done" into "Checked". */
			const def = (this.pageDefaults || {})[collGuid] || {};
			const map = this.pcMap(cfg);
			const onV = (map.done || []).length ? String(map.done[0]) : null;
			/* UNCHECKING WRITES NOT DONE. There is no separate reset value to
			 * configure any more (his call 2026-08-15): the Not Done bucket
			 * already says what an unfinished page looks like, so a second
			 * setting for the same question was just a way to disagree with
			 * yourself. A collection with no Not Done value clears instead,
			 * which is the only case where there is nothing to write. */
			const offV = (map.tasks || []).length ? String(map.tasks[0]) : null;
			this.pcWire.set(collGuid, {
				sp: cfg.sp,
				spType: type,
				states: this.pcValueStates(cfg),
				/* the same wiring READ BACKWARDS: status key -> the values that
				 * mean it, in the order he arranged them. `states` answers
				 * "what is this page", this answers "what do I write to make it
				 * that", which is what the ⌃digit chords need on a page. */
				map: map,
				on: onV,
				off: offV,
				onLabel: (def.dvl && String(def.dv) === onV) ? def.dvl : 'Checked',
				offLabel: (def.rvl && offV && String(def.rv) === offV) ? def.rvl : 'Unchecked',
			});
			/* the schema tells us the real field type; fetch it once in the
			 * background and correct the entry if it was not a record field */
			this.pcCatalog().then((cat) => {
				const info = cat.find((c) => c.guid === collGuid);
				const f = info && info.fields.find((x) => x.id === cfg.sp);
				const w = this.pcWire && this.pcWire.get(collGuid);
				if (f && w && w.spType !== f.type) { w.spType = f.type; }
			});
			return;
		}
		this.pcWire.set(collGuid, null); /* resolving marker — stays null on failure */
		const def = (this.pageDefaults || {})[collGuid];
		if (!def || !def.sp || !def.dv) return;
		try {
			const cols = await this.data.getAllCollections();
			const gOf = (c) => { try { return c.guid || (c.getGuid && c.getGuid()); } catch (e) { return null; } };
			const coll = (cols || []).find((c) => gOf(c) === collGuid);
			const conf = coll && coll.getConfiguration && coll.getConfiguration();
			try { if (conf && conf.name) this.pcColNames[collGuid] = conf.name; } catch (e) {}
			const f = conf && (conf.fields || []).find((x) => x.id === def.sp);
			/* checked = the configured done value, plus any sibling status
			 * whose NAME reads as dropped/canceled — his rule names Dropped
			 * explicitly, and the guid differs per status collection */
			const checked = new Set([def.dv]);
			if (f && f.filter_colguid) {
				const sc = (cols || []).find((c) => gOf(c) === f.filter_colguid);
				/* AWAIT — the collection API's getAllRecords returns a PROMISE
				 * (the sync one is DataAPI's). Iterating the promise threw, the
				 * catch below swallowed it, and the wiring silently never
				 * resolved — which was the whole "nothing happens" bug. */
				let recs = sc && sc.getAllRecords ? sc.getAllRecords() : [];
				if (recs && typeof recs.then === 'function') recs = await recs;
				for (const r of recs || []) {
					let nm = ''; let rg = null;
					try { nm = r.getName ? r.getName() : ''; } catch (e) {}
					try { rg = r.guid || (r._getRow && r._getRow().guid); } catch (e) {}
					if (rg && /dropp|cancel/i.test(nm || '')) checked.add(String(rg));
				}
			}
			this.pcWire.set(collGuid, {
				sp: def.sp,
				spType: (f && f.type) || 'record',
				checked: checked,
				on: def.dv,
				off: def.rv && def.rv !== def.dv ? def.rv : null,
				onLabel: def.dvl || 'Done',
				offLabel: def.rvl || 'Reopened',
			});
			this.scheduleRepeatRefresh();
		} catch (e) {}
	}

	/* Every rendered row that shows a PAGE: lone-ref document lines, ref/
	 * transclusion lines, and virtual search rows whose target is a record.
	 * Returns [{domGuid, recGuid}]. */
	pcTargets() {
		const out = [];
		const seen = new Set();
		const add = (domGuid, recGuid) => {
			if (!domGuid || !recGuid || seen.has(domGuid)) return;
			seen.add(domGuid);
			out.push({ domGuid, recGuid });
		};
		const refGuidOf = (d) => {
			if (typeof d === 'string') return d;
			if (d && typeof d === 'object') return d.guid || d.itemref || null;
			return null;
		};
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual) continue;
			/* ref/transclusion LINES: props.itemref is the target */
			const iref = st.props && st.props.itemref;
			if (iref && this.data.getRecord(iref)) { add(g, iref); continue; }
			/* lone-ref TEXT lines: exactly one ref pair, no other visible text.
			 * Inline references fail this on purpose (his call). */
			const ts = st.text_segments || [];
			let refG = null; let extras = false;
			for (let i = 0; i + 1 < ts.length; i += 2) {
				const ty = String(ts[i]);
				if (ty === 'ref') {
					if (refG) { extras = true; break; }
					refG = refGuidOf(ts[i + 1]);
				} else if (ty === 'text') {
					if (typeof ts[i + 1] === 'string' && ts[i + 1].trim()) { extras = true; break; }
				} else { extras = true; break; }
			}
			if (refG && !extras && this.data.getRecord(refG)) add(g, refG);
		}
		/* virtual search rows (page results): itemref is a RECORD guid */
		try {
			for (const lv of (window.g_universe && window.g_universe.listviews) || []) {
				for (const cont of (lv.containers || [])) {
					const map = cont.items_by_guid || {};
					for (const vg in map) {
						const st = map[vg] && map[vg].state;
						const iref = st && st.props && st.props.itemref;
						if (iref && this.data.getRecord(iref)) add(vg, iref);
					}
				}
			}
		} catch (e) {}
		return out;
	}

	/* null = no box (no wiring, disabled, unreadable); else {checked, wire, collGuid} */
	pcState(recGuid) {
		const rec = this.data.getRecord(recGuid);
		if (!rec) return null;
		let collGuid = null;
		try { collGuid = rec._getRow && rec._getRow().pguid; } catch (e) {}
		if (!collGuid || !this.pcEnabled(collGuid)) return null;
		if (!this.pcWire.has(collGuid)) { this.pcResolveWire(collGuid); return null; }
		const wire = this.pcWire.get(collGuid);
		if (!wire) return null;
		/* WHICH state, not whether it is ticked. An empty property, or a value
		 * the map does not mention, is NOT a state: that row gets no box at all
		 * (his 2026-08-15 rule). A multi-value property takes the first value
		 * that IS mapped, so an unrelated extra tag cannot blank the box. */
		let state = null;
		try {
			const vals = this.pagePropValues(rec.prop(wire.sp));
			for (const v of vals) {
				const k = wire.states.get(String(v));
				if (k) { state = k; break; }
			}
		} catch (e) {}
		/* optimistic overlay: our own write wins until the live read agrees
		 * or it times out (the transient props-loss doctrine) */
		const pend = this.pcPend && this.pcPend.get(recGuid);
		if (pend) {
			if (pend.v === state || Date.now() - pend.at > 8000) this.pcPend.delete(recGuid);
			else state = pend.v;
		}
		if (!state) return null;
		return { state, checked: state === 'done', wire, collGuid };
	}

	refreshPageChecks() {
		if (!this.pcStyle || !this.pcLit) return;
		this.pcLit.clear();
		if (this.pcAnyEnabled()) {
			for (const t of this.pcTargets()) {
				const st = this.pcState(t.recGuid);
				if (st) this.pcLit.set(t.domGuid, { recGuid: t.recGuid, state: st.state });
			}
		}
		/* one sheet, two rule groups; the pseudo-element is appended to EVERY
		 * selector (the v0.9.5 trap). All metrics and colours are Thymer's own
		 * --ed-check-* variables, so the box matches todo checkboxes on any
		 * theme, including his. */
		/* one selector group per STATE. Every lit row gets the base box; a state
		 * with a `tc` then repaints it with Thymer's own tokens for that status,
		 * which is all `.tc-<name>` is. */
		const groups = new Map();
		for (const [g, info] of this.pcLit) {
			const k = info.state || 'tasks';
			if (!groups.has(k)) groups.set(k, []);
			groups.get(k).push('.listitem[data-guid="' + g + '"] > .line-div::before');
		}
		/* SIZE: his theme defines --ed-checkbox-size as 1em, and em resolves
		 * against the element's OWN font — our .85em (the glyph size the native
		 * check uses for its icon) therefore shrank the whole box by 15% (his
		 * report: "de behöver vara lika stora"). The native check dodges this by
		 * being TWO elements; a pseudo has one font-size, so the dims divide the
		 * shrink back out. Trade-off, documented: on a theme that defines the
		 * size in px this renders ~18% large — consistently in both states, and
		 * exact on em-based themes like his. */
		/* IN THE LINE'S OWN FLOW, inside `.line-div` (2026-08-15, his call after
		 * the absolute version shipped). The absolute version anchored the box
		 * on the ROW and pushed only the text across with `padding-left` on
		 * `> .line-div`. It bought the grabber its slot, but it cost the two
		 * things he then reported:
		 *   1. it MOVED THE ROW. "Det var ingen bra lösning" — the row's own
		 *      geometry is Thymer's, and a decoration must not relayout it;
		 *   2. it silently did nothing in References and Embeds. Those render
		 *      in a `listview-search-results` editor, where Thymer's own
		 *      `listview-editor.listview-search-results .listitem-ref>.line-div
		 *      {padding:0 2px}` (0,3,1) OUTRANKS our `.listitem[data-guid]
		 *      > .line-div` (0,3,0) — so the text never moved while the box was
		 *      drawn anyway, and the two sat on top of each other ("det är
		 *      inget space mellan de längre").
		 * In flow there is no padding to win and nothing to outrank: the box
		 * takes its own width inside `.line-div`, on every surface, and the
		 * text lands exactly where a todo's does — a todo is
		 * pad + w + mr + (.line-div's own 2px), a page row is
		 * pad + 2px + w + mr. Same sum, no rule of ours involved.
		 * THE GRABBER IS THEREFORE BACK ON OUR BOX on a page row (Thymer parks
		 * the handle just left of the row's first REAL child, and a pseudo is
		 * invisible to that logic, so it measures `.line-div` and lands on the
		 * box). That is an OPEN problem again, deliberately: his call is that
		 * the row must not move, so the handle is what has to, and that is a
		 * separate piece of work.
		 * The em/ch fallbacks are divided by .85 for one reason: the glyph
		 * font-size shrinks the element's own em, so dividing restores the
		 * parent's scale. The measured px readings need no such correction. */
		const m = this.pcMetrics();
		const dim = m ? m.w + 'px' : 'calc(var(--ed-checkbox-size,15px)/0.85)';
		const gap = m ? m.mr + 'px' : 'calc(1ch/0.85)';
		const rad = m ? m.radius : 'var(--ed-checkbox-radius,4px)';
		const bw = m ? m.bw + 'px' : '2px';
		const base = '{content:"";display:inline-flex;align-items:center;justify-content:center;'
			+ 'box-sizing:border-box;width:' + dim + ';height:' + dim + ';'
			+ 'border:' + bw + ' solid var(--ed-check-div-border);border-radius:' + rad + ';'
			+ 'margin-right:' + gap + ';vertical-align:text-bottom;cursor:pointer;'
			+ 'font-family:var(--ed-check-icon-font);font-size:.85em;line-height:.85em;font-weight:700}';
		const glyph = this.pcGlyph();
		let css = '';
		for (const [k, sels] of groups) {
			if (!sels.length) continue;
			const sel = sels.join(',');
			css += sel + base + '\n';
			const st = PC_STATE(k);
			if (!st || !st.tc) continue; /* 'tasks' is the plain box: base only */
			const t = st.tc;
			/* whatever Thymer (and his Custom CSS) draw this status's glyph at —
			 * see pcGlyph. Emitted only when it differs from the base, so the
			 * seven statuses that use .85em keep a one-line rule. */
			const gl = glyph.get(k);
			const scale = gl && (Math.abs(gl.fs - 0.85) > 0.005 || Math.abs(gl.lh - 0.85) > 0.005)
				? ';font-size:' + gl.fs + 'em;line-height:' + gl.lh + 'em' : '';
			/* and whatever it ANIMATES: Alert pulses on a todo, so it pulses on a
			 * page mapped to Alert. The keyframes are Thymer's own and global, so
			 * the name is all we carry. */
			const anim = (gl && gl.anim) || '';
			css += sel + '{content:var(--ed-check-' + t + '-icon,"\\2713");'
				+ 'color:var(--ed-check-' + t + '-fg);'
				+ (t === 'done'
					? 'background:var(--ed-check-done-bg);border-color:var(--ed-check-done-bg)'
					: 'background:var(--ed-check-' + t + '-bg);border-color:var(--ed-check-' + t + '-border)')
				+ (st.extra ? ';' + st.extra : '') + scale + anim + '}\n';
		}
		/* THE BOX'S OWN LEFT EDGE (his 2026-08-15 report, the two red bars:
		 * "checkboxen på Referenses i Live Queries ligger inte i linje med
		 * övriga checkboxar"). A todo's `.line-check-div` is the row's first
		 * child, so it starts at the row's `padding-left` exactly. Ours starts
		 * one `.line-div` padding further in — 4px in a live query, 2px in
		 * References and Embeds, which is why this is measured per row and not
		 * assumed. Pull the box back by that padding and hand the same amount
		 * to its margin-right, so the box lands on the todo column while the
		 * text after it does not move a pixel: total advance stays w + mr, and
		 * the icon ink he confirmed as correct is untouched. */
		const byPull = new Map();
		for (const g of this.pcLit.keys()) {
			const px = this.pcBoxPull(g);
			if (!px) continue;
			if (!byPull.has(px)) byPull.set(px, []);
			byPull.get(px).push(g);
		}
		for (const [px, guids] of byPull) {
			css += guids.map((g) => '.listitem[data-guid="' + g + '"] > .line-div::before').join(',')
				+ '{margin-left:-' + px + 'px;margin-right:' + ((m ? m.mr : 8) + px).toFixed(2) + 'px}\n';
		}
		/* THE LEADING ICON'S INK (his 2026-08-15 report, the red line down his
		 * screenshot: "inte alignad i linje med texten i en todo"). The row's
		 * content BLOCK already starts exactly where a todo's text does — the
		 * box and its margin see to that — but the first thing in it on a page
		 * row is a glyph, and a glyph's ink starts wherever its side bearing
		 * puts it. Measured off his live query: the ⚡ ink sat 2px right of the
		 * todo's text ink on the row below it.
		 * So pull the icon back by the gap, MEASURED (see pcIconShift): the
		 * glyph differs per collection and its bearing is a property of the
		 * glyph, so there is no constant to hardcode here. Grouped by shift so
		 * the sheet stays one rule per distinct value. */
		const byShift = new Map();
		let pending = false;
		for (const g of this.pcLit.keys()) {
			const px = this.pcIconShift(g);
			if (px == null) { pending = true; continue; } /* not measurable YET */
			if (!px) continue;
			if (!byShift.has(px)) byShift.set(px, []);
			byShift.get(px).push(g);
		}
		for (const [px, guids] of byShift) {
			css += guids.map((g) => '.listitem[data-guid="' + g + '"] .lineitem-ref-icon').join(',')
				+ '{margin-left:-' + px + 'px}\n';
		}
		if (this.pcStyle.textContent !== css) this.pcStyle.textContent = css;
		/* ONE MORE PASS, because the ink shift cannot be measured on the build
		 * that creates the box: the icon only reaches its real x once this very
		 * sheet is in the document. The old code just hoped a later refresh
		 * would come along, and after a plugin reload none did — the box and the
		 * `.line-div` pull landed on the first build and the icon then sat
		 * unshifted for the rest of the session (measured 2026-08-15: rules
		 * present, icon margin 0, and one hand-called refreshPageChecks over CDP
		 * fixed it instantly).
		 * Bounded, because a lit row inside a collapsed panel measures zero
		 * forever and would otherwise reschedule for as long as the app is open. */
		if (pending && !this.pcAgain && (this.pcRetry || 0) < 12) {
			this.pcRetry = (this.pcRetry || 0) + 1;
			this.pcAgain = setTimeout(() => {
				this.pcAgain = null;
				if (!this.dead) { try { this.refreshPageChecks(); } catch (e) {} }
			}, 50);
		} else if (!pending) this.pcRetry = 0;
	}

	/* How far right of the todo column this row's box would sit if left alone:
	 * exactly `.line-div`'s OWN padding, because the box is the first thing
	 * inside it and a todo's `.line-check-div` is the same element's sibling,
	 * starting where `.line-div` starts. Read fresh every build and never
	 * cached — it costs one computed style, and the answer differs between a
	 * live query (4px) and References/Embeds (2px), which is exactly the kind
	 * of context difference a cache would smear. Returns 0 when there is
	 * nothing to correct, which emits no rule at all.
	 *
	 * MEASURED AGAINST `.line-div`, NEVER AGAINST THE ROW (his 2026-08-16
	 * report: "när man skapar en referens av en Page på indenterad nivå så
	 * fastnar checkboxen längst till vänster"). The first version took the
	 * distance from the ROW's content edge, which is the same number only at
	 * the top level: Thymer indents a nested line by moving `.line-div`, not by
	 * padding the row, so on an indented row that distance IS the indent and
	 * the box was pulled all the way back to the row's left edge while the text
	 * stayed indented. The row's edge is not a column anything lines up with. */
	pcBoxPull(domGuid) {
		try {
			const row = document.querySelector('.listitem[data-guid="' + domGuid + '"]');
			const ld = row && row.querySelector(':scope > .line-div');
			if (!ld) return 0;
			/* NOT IN REFERENCES AND EMBEDS (his 2026-08-15 correction: "det var
			 * ingen bra idé att dra tillbaka den, den går kant i kant med där
			 * live embeden börjar"). Those render in a `listview-search-results`
			 * editor whose rows start hard against the panel's own edge, so the
			 * 2px this would win puts the box on that edge. There is no todo
			 * column to line up with there in the first place. His rule: leave
			 * it native there, as long as Live Queries keep the alignment. */
			if (row.closest('listview-editor.listview-search-results')) return 0;
			const d = parseFloat(getComputedStyle(ld).paddingLeft) || 0;
			return d > 0.05 ? Math.round(d * 10) / 10 : 0;
		} catch (e) { return 0; }
	}

	/* How far left this row's leading icon must move for its INK to start
	 * where a todo's text does. Everything is measured, nothing assumed:
	 *
	 * - the icon's box position comes from the live element, so whatever else
	 *   the layout does to it (a flex gap, a search-result rule of Thymer's)
	 *   is inside the number without us having to know about it;
	 * - the glyph's left side bearing comes from a canvas measurement of the
	 *   very character the ::before renders, in the very font it renders it
	 *   in, because Tabler ships glyphs with all kinds of bearings and the
	 *   icon changes per collection;
	 * - the target is the todo's TEXT BOX, not a todo's ink. A todo's own
	 *   first glyph has a bearing too, but it depends on which letter that
	 *   todo happens to start with — an unstable target. The box is within a
	 *   fraction of a pixel of it and never moves;
	 * - both distances are measured FROM THE CHECKBOX, not from the row. The
	 *   reference todo and this row are rarely at the same indent, and Thymer
	 *   indents by moving `.line-div`, so anything row-relative carries the
	 *   indent into the number (the same mistake pcBoxPull made, 2026-08-16).
	 *   Checkbox-edge to first-ink is the one distance that is the same on
	 *   every level.
	 *
	 * Cached per icon class + size, and the cache is filled from a row that
	 * has no shift applied yet, so the measurement can never chase its own
	 * output.
	 *
	 * TWO KINDS OF ZERO, and the caller needs them apart: `0` means there is
	 * nothing to correct on this row (no icon at all — a page row can be a
	 * plain reference), while `null` means NOT YET — the box has not landed,
	 * the reference todo has not rendered, the rects are all zero. Only `null`
	 * earns another build; conflating the two is what let the shift go missing
	 * for a whole session. */
	pcIconShift(domGuid) {
		try {
			const m = this.pcMetrics();
			if (!m) return null;
			const row = document.querySelector('.listitem[data-guid="' + domGuid + '"]');
			if (!row) return null; /* not rendered yet */
			const el = row.querySelector('.lineitem-ref-icon');
			if (!el) return 0; /* no leading icon: nothing to align */
			/* NOT BEFORE OUR OWN BOX HAS LANDED. This runs while the sheet is
			 * being BUILT, so on the first pass the row has no box yet and the
			 * icon sits ~22px left of where it will end up. The first build
			 * measured that, got a negative, clamped it to 0 and cached the 0
			 * for good — which is exactly why his second and third screenshots
			 * were identical. The readiness signal is the icon's own distance
			 * from `.line-div`'s content edge: a box wide plus its gap once the
			 * pseudo above is in the flow, ~0 before it. */
			const ld = row.querySelector(':scope > .line-div');
			if (!ld) return null;
			const ldPad = parseFloat(getComputedStyle(ld).paddingLeft) || 0;
			const contentX = ld.getBoundingClientRect().left + ldPad;
			const applied = parseFloat(getComputedStyle(el).marginLeft) || 0;
			/* undo any shift we have already applied — the natural position is
			 * what says whether the box is there, and it must not chase itself */
			const natural = el.getBoundingClientRect().left - applied;
			if (natural - contentX < (m.w + m.mr) - 1) return null; /* not yet — and do not cache */
			/* THE REFERENCE TODO MUST BE IN THIS ROW'S OWN LISTVIEW. The first
			 * build took it from document.querySelectorAll, i.e. whatever todo
			 * the document held first — in his layout one in the note beside
			 * the query, not one in it. Measured in one context, applied in
			 * another. So the reference, and the cache, are per listview. */
			const scope = row.closest('.listview-items') || row.parentElement;
			if (!scope) return null;
			if (!this.pcInk) this.pcInk = new WeakMap();
			let box = this.pcInk.get(scope);
			if (!box) { box = { textX: null, body: 0, by: new Map() }; this.pcInk.set(scope, box); }
			if (box.textX == null) {
				const ref = scope.querySelector('.listitem-task > .line-check-div');
				const rrow = ref && ref.parentElement;
				const rld = rrow && rrow.querySelector(':scope > .line-div');
				if (!rld) return null; /* nothing to align to in here yet */
				/* from the todo's own checkbox to where its text starts */
				box.textX = (rld.getBoundingClientRect().left
					+ (parseFloat(getComputedStyle(rld).paddingLeft) || 0))
					- ref.getBoundingClientRect().left;
				box.body = this.pcBodyBearing(rld);
			}
			/* className is free to read; getComputedStyle on a pseudo forces a
			 * style recalc, and this runs for every lit row on every refresh.
			 * So the cache is keyed on the class alone and dropped wholesale
			 * when the theme changes, which is the only thing that moves it. */
			const key = el.className;
			if (box.by.has(key)) return box.by.get(key);
			const cs = getComputedStyle(el, '::before');
			/* the glyph itself: content is a quoted, escaped string */
			let ch = String(cs.content || '');
			if (ch === 'none' || ch === 'normal' || !ch) ch = el.textContent || '';
			ch = ch.replace(/^["']|["']$/g, '');
			if (!ch) return 0;
			const bearing = this.pcBearing(ch, cs);
			if (bearing == null) return 0;
			/* our own box's left edge: `.line-div`'s content edge, less whatever
			 * pcBoxPull moved the pseudo by. Same source as the emitted rule, so
			 * the two cannot drift, and no second pseudo style read. */
			const boxLeft = contentX - this.pcBoxPull(domGuid);
			/* ink to ink. Measured on his live query: icon box and todo text box
			 * both start at 34.1 — the boxes were never the problem — but the ⚡
			 * carries 2.63px of side bearing against the body font's ~1, so the
			 * first INK on the row sat 1.5px right of the todo's below it. */
			const inkX = (natural - boxLeft) + bearing;
			/* never past the checkbox: the whole gap between box and text is
			 * m.mr, and eating it would put the glyph on top of the tick */
			const px = Math.round(Math.max(0, Math.min(inkX - (box.textX + box.body), m.mr - 1)) * 10) / 10;
			box.by.set(key, px);
			return px;
		} catch (e) { return 0; }
	}

	/* One glyph's left side bearing, in the font it actually renders in.
	 * actualBoundingBoxLeft is positive LEFTWARD of the origin, so the ink's
	 * own offset into the advance is its negation. */
	pcBearing(ch, cs) {
		try {
			const cv = this.pcCanvas || (this.pcCanvas = document.createElement('canvas'));
			const ctx = cv.getContext('2d');
			ctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
			const b = -(ctx.measureText(ch).actualBoundingBoxLeft || 0);
			return isFinite(b) ? b : null;
		} catch (e) { return null; }
	}

	/* What a todo's text ink is typically offset by, for the row font as it is
	 * actually rendering. NOT the bearing of one todo's first letter: that
	 * would tie the whole column to whichever todo happens to be first, and
	 * measured on his font the letters run 0.21 ("W") to 1.40 ("F"). The
	 * MEDIAN over the alphabet is stable, font-derived, and within half a pixel
	 * of any given row. Measured once per listview, cached with it. */
	pcBodyBearing(lineDiv) {
		try {
			const cs = getComputedStyle(lineDiv.querySelector('span, a') || lineDiv);
			const out = [];
			const set = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
			for (const c of set) {
				const b = this.pcBearing(c, cs);
				if (b != null) out.push(b);
			}
			if (!out.length) return 0;
			out.sort((a, b) => a - b);
			return out[Math.floor(out.length / 2)];
		} catch (e) { return 0; }
	}

	/* Is this press on a page-checkbox band? The box is the first ~20px of
	 * the line's own text flow, on the first text line of the row. */
	pcHitTest(e) {
		if (!this.pcLit || !this.pcLit.size) return null;
		const row = e.target && e.target.closest && e.target.closest('.listitem[data-guid]');
		if (!row) return null;
		const g = row.getAttribute('data-guid');
		const info = this.pcLit.get(g);
		if (!info) return null;
		/* HORIZONTALLY the box starts at `.line-div`'s content edge less the
		 * pull, and runs one checkbox wide — the same two numbers the sheet is
		 * built from, so the band follows the box to any indent level.
		 * VERTICALLY it is the first text line, so it comes off `.line-div` and
		 * not off a row that may be several lines tall. */
		const ld = row.querySelector(':scope > .line-div');
		if (!ld) return null;
		const r = ld.getBoundingClientRect();
		let padL = 0;
		try { padL = parseFloat(getComputedStyle(ld).paddingLeft) || 0; } catch (e2) {}
		const m = this.pcMetrics();
		const x0 = r.left + padL - this.pcBoxPull(g);
		if (e.clientX < x0 - 3 || e.clientX > x0 + (m ? m.w : 18) + 3) return null;
		if (e.clientY < r.top || e.clientY > r.top + Math.min(r.height, 30)) return null;
		return { g, info };
	}

	async pcToggle(domGuid, info) {
		const st = info && this.pcState(info.recGuid);
		if (!st) return;
		/* A click toggles DONE, from any state (his call). Every other status is
		 * an indicator: it says what the page is, and clicking still means
		 * "finish this". Unchecking writes the first Not Done value, or clears
		 * the property when that bucket is empty. */
		const next = st.state === 'done' ? null : 'done';
		if (next === 'done' && !st.wire.on) { this.toast('No value is mapped to Done for this collection.'); return; }
		this.pcPend.set(info.recGuid, { v: next, at: Date.now() });
		this.refreshPageChecks(); /* repaint every rendering of this record at once */
		try {
			const rec = this.data.getRecord(info.recGuid);
			const prop = rec && rec.prop(st.wire.sp);
			if (!prop) return;
			await this.setPagePropValue(prop, st.wire.spType, next === 'done' ? st.wire.on : st.wire.off);
			this.toast((rec.getName() || 'Page') + ' · ' + (next === 'done' ? st.wire.onLabel : st.wire.offLabel));
		} catch (e) {}
	}

	/* ---- Page Checkboxes: the configuration dialog -----------------------
	 * His 2026-08-14 verdict on the first settings pass: "duger inte alls" —
	 * it listed only collections that happened to have repeat wiring, showed
	 * guid tails instead of names, and gave no say over WHICH property or
	 * values drive the box. This is the rebuild, on Smart Titles' two-pane
	 * shape (his own established form for exactly this): a rail of configured
	 * collections with a picker over the WHOLE workspace, and per collection
	 * a property plus the value sets that mean checked and unchecked.
	 *
	 * Model: pageCheckCfg[collGuid] = { sp, on:[valueId], off:[valueId] }.
	 * `on` is the SET of values that render the box checked; `off` is the
	 * same for unchecked, and its FIRST entry is what unchecking writes. */

	/* Which status each ⌃1-⌃9 chord sets, in chord order. */
	statusChords() { return (this.statusOrder && this.statusOrder.length) ? this.statusOrder : rsStatusOrder(STATUS_SHORTCUTS); }

	pcCfg() { return this.pageCheckCfg || (this.pageCheckCfg = {}); }

	/* '*' is the global rule; anything else is a collection guid. One accessor
	 * so the row editor, the pickers and the chip handlers never branch. */
	pcCfgFor(g) {
		if (g !== '*') return this.pcCfg()[g];
		return this.pageCheckGlobal || (this.pageCheckGlobal = { name: '', map: {}, off: [] });
	}

	/* Where a row's value NAMES and value MENU come from: the global rule
	 * borrows the first collection that carries its property. */
	pcValueCtx(g) {
		if (g !== '*') {
			const info = (this.pcCat || []).find((c) => c.guid === g);
			const cfg = this.pcCfg()[g];
			return info && cfg ? { coll: g, fld: info.fields.find((x) => x.id === cfg.sp) } : null;
		}
		return this.pcGCol && this.pcGFld ? { coll: this.pcGCol, fld: this.pcGFld } : null;
	}

	/* The value → state map for one collection, migrating the older shape on
	 * read. Until 2026-08-15 a configuration held `on` (the values that render
	 * a tick) and nothing else; those values ARE the Done bucket, so they move
	 * there and every other bucket starts empty. Written back on the next save,
	 * so the migration runs at most once per collection but is safe to repeat. */
	pcMap(cfg) {
		if (!cfg) return {};
		if (!cfg.map || typeof cfg.map !== 'object') {
			cfg.map = {};
			if ((cfg.on || []).length) cfg.map.done = cfg.on.slice();
			delete cfg.on;
			/* `off` used to be "every value that means unchecked", of which
			 * only the first was ever written. The statuses own the display
			 * question now, so it collapses to the one value it always was. */
			delete cfg.off; /* the reset value is gone: Not Done answers for it */
		}
		return cfg.map;
	}

	/* Every value the map mentions, as value → state key. */
	pcValueStates(cfg) {
		const out = new Map();
		const map = this.pcMap(cfg);
		for (const st of PC_STATES) {
			for (const v of (map[st.key] || [])) out.set(String(v), st.key);
		}
		return out;
	}

	/* MEASURE THE REAL THING rather than recompute it. The box used to derive
	 * its size and gap from --ed-checkbox-size and `1ch`, divided by the glyph
	 * font shrink. The size came out right; the GAP did not, because `ch` is a
	 * property of the FONT, and the box sets font-family to the icon font — so
	 * its `ch` is the icon font's, not the row's (measured 7.6px against the
	 * native 4.9px, which is the misalignment he saw). A live `.line-check-div`
	 * settles both numbers exactly, on any theme. Cached, re-measured when the
	 * theme changes. */
	/* HOW BIG THYMER DRAWS EACH STATUS'S GLYPH, as a multiple of the row's font.
	 * Not every status renders its icon at the base `.85em`: Thymer's own sheet
	 * puts `exclaim` and `canceled` at `1.2em` and `alert` at `1.2em` bolder, and
	 * Parham's Custom CSS then takes cancelled back down to `.8em`. We rendered
	 * every status at `.85em` (bar a hardcoded 1.02em for alert that was itself
	 * a fifth too small), so Important came out 29% smaller than the identical
	 * todo beside it — his "alla ikoner är inte lika stora".
	 *
	 * The numbers are READ OFF THE LIVE CASCADE rather than copied: a throwaway
	 * `.listitem-task.state-X > .line-check-div` rig, off-screen in the body,
	 * resolves exactly the rules a real todo of that status resolves — Thymer's,
	 * the theme's and his own — so this stays right when any of the three
	 * changes, which a hardcoded table cannot. Body-level is enough: every rule
	 * involved is scoped to `html[data-theme]` at most.
	 *
	 * Returned as RATIOS, not px. Our pseudo hangs on `.line-div` and the native
	 * one on `.line-check-div`, and both inherit the row's font-size (measured:
	 * 15.2px on both), so the same multiple lands on the same pixels — while a
	 * px reading taken here would be the body's font, not the row's. Font-size
	 * and line-height are measured separately because they genuinely differ:
	 * alert scales the glyph but keeps the base line-height.
	 *
	 * THE ANIMATION COMES ALONG THE SAME WAY (his 2026-08-16 ask: an Alert todo
	 * pulses, a page mapped to Alert sat static). Thymer runs `alert-blink` on
	 * the native glyph, and the keyframes live in the app's own global sheet, so
	 * naming it in our rule is enough — nothing to redefine and nothing to keep
	 * in sync. Copied as LONGHANDS off the probe rather than as the computed
	 * shorthand, whose serialization order is the browser's business.
	 * Read for every status, not just alert: it is the same six lines either way
	 * and it follows Thymer if another status ever gains one. Our box is a
	 * single element carrying border, background AND glyph where the native pair
	 * splits them, so an animation that touched the plate would blink more of
	 * ours than of theirs — harmless for alert, whose border and background are
	 * both transparent on either side. Worth a look before assuming it stays
	 * harmless for a status Thymer animates later. */
	pcGlyph() {
		if (this.pcGl) return this.pcGl;
		const out = new Map();
		let probe = null;
		try {
			probe = document.createElement('div');
			probe.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;pointer-events:none';
			document.body.appendChild(probe);
			for (const st of PC_STATES) {
				probe.innerHTML = '<div class="listitem listitem-task' + (st.tc ? ' state-' + st.tc : '')
					+ '"><div class="line-check-div"></div></div>';
				const chk = probe.querySelector('.line-check-div');
				if (!chk) continue;
				const f = parseFloat(getComputedStyle(chk).fontSize);
				const bcs = getComputedStyle(chk, '::before');
				const b = parseFloat(bcs.fontSize);
				const l = parseFloat(bcs.lineHeight);
				if (!(f > 0) || !(b > 0)) continue;
				out.set(st.key, {
					fs: Math.round((b / f) * 1000) / 1000,
					lh: l > 0 ? Math.round((l / b) * 1000) / 1000 : 0.85,
					anim: this.pcAnimOf(bcs),
				});
			}
		} catch (e) {} finally { try { if (probe) probe.remove(); } catch (e2) {} }
		if (out.size) this.pcGl = out; /* only cache a real reading */
		return out;
	}

	/* A computed style's animation, as declarations we can re-emit. Longhands,
	 * because the computed `animation` shorthand serializes with the NAME LAST
	 * ("2s ease-in-out 0s infinite normal none running alert-blink") and that
	 * ordering is the browser's business, not a contract. Empty string when
	 * there is no animation, which is every status but alert today. */
	pcAnimOf(cs) {
		try {
			const name = String(cs.animationName || 'none').trim();
			if (!name || name === 'none') return '';
			const parts = [
				'animation-name:' + name,
				'animation-duration:' + (cs.animationDuration || '0s'),
				'animation-timing-function:' + (cs.animationTimingFunction || 'ease'),
				'animation-delay:' + (cs.animationDelay || '0s'),
				'animation-iteration-count:' + (cs.animationIterationCount || '1'),
				'animation-direction:' + (cs.animationDirection || 'normal'),
				'animation-fill-mode:' + (cs.animationFillMode || 'none'),
			];
			return ';' + parts.join(';');
		} catch (e) { return ''; }
	}

	pcMetrics() {
		if (this.pcM) return this.pcM;
		let m = null;
		try {
			for (const el of document.querySelectorAll('.listitem-task > .line-check-div')) {
				const b = el.getBoundingClientRect();
				if (!b.width || !b.height) continue;
				const cs = getComputedStyle(el);
				const row = el.parentElement;
				const rcs = row ? getComputedStyle(row) : null;
				m = {
					w: b.width,
					mr: parseFloat(cs.marginRight) || 0,
					mt: parseFloat(cs.marginTop) || 0,
					radius: cs.borderRadius,
					bw: parseFloat(cs.borderTopWidth) || 2,
					pad: rcs ? (parseFloat(rcs.paddingLeft) || 10) : 10,
				};
				break;
			}
		} catch (e) {}
		if (m) this.pcM = m; /* only cache a real reading */
		return m;
	}

	/* Collections + their fields, cheap (schema only, no records). */
	/* Every collection with a date property of its own (not Created/Modified),
	 * for the Dates settings. Fields keep their icon for the pickers. */
	async dueCatalog() {
		if (this.dueCat) return this.dueCat;
		const out = [];
		try {
			for (const c of (await this.data.getAllCollections()) || []) {
				let g = null; let conf = null;
				try { g = c.guid || (c.getGuid && c.getGuid()); conf = c.getConfiguration && c.getConfiguration(); } catch (e) {}
				if (!g || !conf) continue;
				const fields = (conf.fields || []).filter((f) => f && f.active !== false && (f.type === 'datetime' || f.type === 'date')
					&& f.id !== 'created_at' && f.id !== 'updated_at')
					.map((f) => ({ id: f.id, label: f.label || f.name || f.id, icon: f.icon || '' }));
				if (fields.length) out.push({ guid: g, name: conf.name || ('Collection ' + g.slice(-6)), icon: conf.icon || '', fields });
			}
		} catch (e) {}
		out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
		this.dueCat = out;
		return out;
	}

	async pcCatalog() {
		if (this.pcCat) return this.pcCat;
		const out = [];
		try {
			const cols = await this.data.getAllCollections();
			for (const c of cols || []) {
				let g = null; let conf = null;
				try { g = c.guid || (c.getGuid && c.getGuid()); } catch (e) {}
				try { conf = c.getConfiguration && c.getConfiguration(); } catch (e) {}
				if (!g || !conf) continue;
				const fields = (conf.fields || [])
					.filter((f) => f && f.active !== false && (f.type === 'record' || f.type === 'choice'))
					.map((f) => ({ id: f.id, label: f.label || f.name || f.id, type: f.type,
						choices: f.choices || null, link: f.filter_colguid || null }));
				out.push({ guid: g, name: conf.name || ('...' + g.slice(-6)), icon: conf.icon || '', fields });
				if (this.pcColNames) this.pcColNames[g] = conf.name || '';
			}
		} catch (e) {}
		out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
		this.pcCat = out;
		return out;
	}

	/* The pickable VALUES of one field. Choice fields carry them in the
	 * schema; a record field means pages in a linked collection, whose
	 * getAllRecords is a PROMISE (the documented trap). Cached per field. */
	async pcFieldValues(collGuid, f) {
		if (!this.pcVals) this.pcVals = new Map();
		const key = collGuid + '|' + f.id;
		if (this.pcVals.has(key)) return this.pcVals.get(key);
		let out = [];
		try {
			if (f.type === 'choice') {
				/* A choice carries its own icon AND its enum colour index in the
				 * schema — measured on a live field: {active,color,icon,id,label}.
				 * The shared menu renders both, which is what makes it read like
				 * Thymer's own picker instead of a column of dots. His Budget
				 * Category is a CHOICE field, not a record one, so none of the
				 * record-side icon fallback could ever reach it. Inactive choices
				 * are dropped: they cannot be set. */
				out = (f.choices || []).map((c) => (typeof c === 'string'
					? { id: c, label: c, icon: '' }
					: {
						id: String(c.id !== undefined ? c.id : c.value),
						label: String(c.label !== undefined ? c.label : (c.name || c.id)),
						icon: c.icon || '',
						color: c.color,
						active: c.active,
					})).filter((c) => c.active !== false);
			} else if (f.link) {
				const cols = await this.data.getAllCollections();
				const sc = (cols || []).find((c) => {
					try { return (c.guid || (c.getGuid && c.getGuid())) === f.link; } catch (e) { return false; }
				});
				let scIcon = '';
				try { scIcon = (sc && sc.getConfiguration && sc.getConfiguration().icon) || ''; } catch (e) {}
				let recs = sc && sc.getAllRecords ? sc.getAllRecords() : [];
				if (recs && typeof recs.then === 'function') recs = await recs;
				for (const r of recs || []) {
					let g = null; let nm = ''; let row = null;
					try { g = r.guid || (r._getRow && r._getRow().guid); } catch (e) {}
					try { nm = r.getName ? r.getName() : ''; } catch (e) {}
					try { row = r._getRow ? r._getRow() : null; } catch (e) {}
					if (g) out.push({ id: String(g), label: nm || String(g).slice(-6),
						icon: this.pcRecordIcon(r, scIcon), at: (row && (row.u_at || row.c_at)) || 0 });
				}
				/* MOST RECENTLY TOUCHED FIRST, not alphabetical. Saved Searches
				 * established this against Thymer's own pickers: his Timeblocks
				 * come out in the order of a day that way and in no other. */
				out.sort((a, b) => ((b.at || 0) - (a.at || 0)) || String(a.label).localeCompare(String(b.label)));
			}
		} catch (e) {}
		this.pcVals.set(key, out);
		return out;
	}

	/* A value's own icon, so the picker reads like Thymer's — the dots were mine.
	 * `getIcon()` IS the accessor Thymer renders from; the "Icon" property is a
	 * workspace convention that usually agrees, so it is the fallback, not the
	 * source. A page with no icon answers nothing, and a dot is then honest. */
	pcPageIcon(r) {
		try {
			const i = r.getIcon && r.getIcon();
			if (typeof i === 'string' && i.indexOf('ti-') === 0) return i;
		} catch (e) {}
		try {
			const ip = r.prop && r.prop('Icon');
			const t = ip && ip.texts ? ip.texts() : null;
			if (t && typeof t[0] === 'string' && t[0].indexOf('ti-') === 0) return t[0];
		} catch (e) {}
		return '';
	}

	/* THREE levels, which is the whole point — a page that carries no icon of its
	 * own still SHOWS its collection's, because that is what Thymer assigns it and
	 * renders everywhere else. Porting only the first level is what left his
	 * Budget Category values as a column of dots. Saved Searches' _qbRecordIcon
	 * is the reference; the third level covers a record reached without knowing
	 * its collection, by resolving its parent guid against the catalog. */
	pcRecordIcon(r, colIcon) {
		const own = this.pcPageIcon(r);
		if (own) return own;
		if (colIcon) return colIcon;
		try {
			const pg = r._getRow && r._getRow().pguid;
			const c = pg && (this.pcCat || []).find((x) => x.guid === pg);
			if (c && c.icon) return c.icon;
		} catch (e) {}
		return '';
	}

	pcLabelFor(collGuid, fieldId, valueId) {
		const vals = (this.pcVals && this.pcVals.get(collGuid + '|' + fieldId)) || [];
		const hit = vals.find((v) => v.id === valueId);
		return hit ? hit.label : String(valueId || '').slice(-6);
	}

	/* A small element factory; the pickers build their contents in DOM rather
	 * than markup because each item carries a closure over its own value. */
	pcMk(tag, cls, text) {
		const el = document.createElement(tag);
		if (cls) el.className = cls;
		if (text != null) el.textContent = text;
		return el;
	}

	/* The value NAMES behind a collection's stored ids. Chips read as guid
	 * tails until this lands, so Settings kicks it per collection and repaints. */
	async pcPreloadValues(collGuid) {
		const cfg = this.pcCfg()[collGuid];
		const info = (this.pcCat || []).find((c) => c.guid === collGuid);
		const f = cfg && info && info.fields.find((x) => x.id === cfg.sp);
		if (f) await this.pcFieldValues(collGuid, f);
	}

	/* Every page-checkbox picker goes through the SHARED option menu now — it is
	 * Thymer's own command-palette markup, so an icon, a search field and the
	 * native selection state come from the app rather than from us. This
	 * replaced the hand-rolled pcPopover, which had no callers left. */
	pcMenu(anchor, items, current, onPick, extra) {
		rsMenu(anchor, items, current, onPick, Object.assign({
			search: items.length > 8,
			searchPlaceholder: 'Search option ...',
			alignRight: false,
			/* line up with the row, not with the little "+" that opened it */
			alignTo: (anchor.closest && (anchor.closest('.rs-pcstat') || anchor.closest('.rs-pcd-chips'))) || anchor,
			controlRef: () => anchor,
		}, extra || {}));
	}

	pcOpenCollPicker(anchor) {
		const items = (this.pcCat || [])
			.filter((c) => !this.pcCfg()[c.guid] && c.fields.length)
			.map((c) => ({ v: c.guid, label: c.name, icon: 'ti-folder' }));
		this.pcMenu(anchor, items, null, (guid) => {
			const c = (this.pcCat || []).find((x) => x.guid === guid);
			if (!c) return;
			/* seed from the repeat wiring when this collection already has one:
			 * those pickers learned it once already */
			const def = (this.pageDefaults || {})[guid] || {};
			this.pcCfg()[guid] = {
				sp: def.sp || null,
				map: def.dv ? { done: [String(def.dv)] } : {},
				off: def.rv && def.rv !== def.dv ? [String(def.rv)] : [],
			};
			this.pcOpenRow = guid;
			this.pcTouch();
			const f = def.sp && c.fields.find((x) => x.id === def.sp);
			if (f) this.pcFieldValues(guid, f).then(() => this.pcRepaint && this.pcRepaint());
			this.pcRepaint();
		}, { search: true, searchPlaceholder: 'Search collections ...' });
	}

	/* Which status this row means. On the empty row it just arms the row; on a
	 * row that already holds values it MOVES them, so a value landing in the
	 * wrong bucket is one pick to fix rather than a delete and a re-add. */
	pcOpenStatusPicker(anchor, collGuid, curKey, done) {
		const cfg = this.pcCfgFor(collGuid);
		const map = this.pcMap(cfg);
		const items = PC_STATES.filter((st) => {
			if (st.key === 'done' || st.key === 'tasks') return false; /* fixed rows */
			if (st.key === curKey) return true;
			if ((map[st.key] || []).length) return false; /* one row per status */
			return !(this.pcNewRow && this.pcNewRow.key === st.key);
		}).map((st) => ({ v: st.key, label: st.label, icon: st.icon }));
		this.pcMenu(anchor, items, curKey, (key) => {
			if (curKey && curKey !== key) {
				/* MOVE the values rather than making him delete and re-add */
				map[key] = (map[curKey] || []).slice();
				delete map[curKey];
				this.pcTouch();
				if (this.pcNewRow && this.pcNewRow.key === curKey) this.pcNewRow.key = key;
			} else if (!curKey) {
				this.pcNewRow = { col: collGuid, key };
			}
			done();
		});
	}

	/* The global rule has no collection of its own, so its property list is the
	 * DISTINCT field names across the workspace — the same pick-a-property
	 * gesture as a collection, but the thing picked is a name, which is what
	 * makes the rule global. The count says how far each one reaches. */
	pcOpenGlobalPropPicker(anchor, done) {
		const byName = new Map();
		for (const c of (this.pcCat || [])) {
			for (const f of c.fields) {
				const k = String(f.label || '').trim();
				if (!k) continue;
				byName.set(k, (byName.get(k) || 0) + 1);
			}
		}
		const gl = this.pageCheckGlobal || {};
		const items = [...byName.entries()]
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([name, n]) => ({ v: name, label: name, icon: 'ti-tag',
				hint: n + (n === 1 ? ' collection' : ' collections') }));
		this.pcMenu(anchor, items, gl.name || null, (name) => {
			const g = this.pcCfgFor('*');
			if (g.name !== name) { g.name = name; g.map = {}; g.off = []; }
			this.pcTouch();
			done();
		}, { search: true, searchPlaceholder: 'Search properties ...' });
	}

	pcOpenFieldPicker(anchor, collGuid, fields) {
		const items = (fields || []).map((f) => ({ v: f.id, label: f.label, icon: 'ti-tag' }));
		const cfg = this.pcCfgFor(collGuid);
		this.pcMenu(anchor, items, cfg ? cfg.sp : null, async (id) => {
			const f = fields.find((x) => x.id === id);
			if (!f || !cfg) return;
			if (cfg.sp !== f.id) { cfg.sp = f.id; cfg.map = {}; cfg.off = []; }
			this.pcTouch();
			this.pcRepaint();
			await this.pcFieldValues(collGuid, f);
			this.pcRepaint();
		});
	}

	pcOpenValuePicker(anchor, collGuid, fld, which, valueColl) {
		this.pcFieldValues(valueColl || collGuid, fld).then((vals) => {
			const cfg = this.pcCfgFor(collGuid);
			if (!cfg) return;
			/* exclusivity holds WITHIN the statuses; the reset value is a
			 * different axis and shares nothing with them */
			const map = this.pcMap(cfg);
			const taken = new Set([].concat(...PC_STATES.map((st) => map[st.key] || [])).map(String));
			const items = vals.filter((v) => !taken.has(String(v.id)))
				.map((v) => ({ v: v.id, label: v.label, icon: v.icon || 'ti-point' }));
			this.pcMenu(anchor, items, null, (id) => {
				const m = this.pcMap(cfg);
				m[which] = (m[which] || []).concat([id]);
				if (this.pcNewRow && this.pcNewRow.key === which) this.pcNewRow = null;
				this.pcTouch();
				this.pcRepaint();
			}, { search: items.length > 8 });
		});
	}



	/* ---- page timeblocks --------------------------------------------------
	 * The ⌘-digit chords on a PAGE write the collection's "Timeblock"
	 * property (looked up BY NAME, like Due Date — every collection may name
	 * its fields differently, but the convention is the name "Timeblock").
	 * Its values are expected to be named like his slots; matching is
	 * forgiving: case, spaces, dashes and the # are all ignored, and both
	 * the slot's tag and its title are tried. Same chord again clears, the
	 * same contract as on lines. */
	/* HIS RULING 2026-10-30: a row that has a time keeps it and gets no
	 * timeblock, everywhere, the editor included. The clock decides where a
	 * timed row sits, so a block beside it could only contradict it, and his
	 * Google Calendar events are never touched either. ⌘1-9 then writes nothing
	 * and says why, in Timer's words; the same slot again and ⌘0 still clear a
	 * block the row already has. When the row is Timer's selection, Timer has
	 * already said it (its own half of the chord), so this stays quiet. */
	keepsTime(name, t) {
		if (t && t.owner === 'thymer-timeline') return;
		this.toast(name + ' has a time and keeps it. Remove the time to give it a timeblock.');
	}

	/* a page's time lives on the property its date is moved on (dueFieldFor) */
	pageHasTime(rec) {
		try {
			const prop = rec.prop(this.dueFieldFor(rec).key);
			const d = prop && prop.datetime();
			return !!(d && d.getParts().hours !== undefined);
		} catch (e) { return false; }
	}

	async setPageTimeblock(recGuid, tb, t) {
		const rec = this.data.getRecord(recGuid);
		if (!rec) { this.toast('Could not read that page.'); return; }
		const { fields } = await this.pageFields(rec);
		const f = (fields || []).find((x) => x && x.active !== false
			&& /^\s*timeblock\s*$/i.test(String(x.label || x.name || x.id || '')));
		if (!f) { this.toast('No “Timeblock” property in this collection.'); return; }
		const prop = rec.prop(f.id);
		if (!prop) { this.toast('No “Timeblock” property in this collection.'); return; }
		const val = await this.tbPageValue(rec, f, prop, tb);
		if (!val) { this.toast('Timeblock has no “' + (tb.label || tb.tag) + '” value.'); return; }
		const cur = this.pagePropValues(prop).map(String);
		if (cur.indexOf(String(val)) < 0 && this.pageHasTime(rec)) { this.keepsTime(rec.getName() || 'Page', t); return; }
		if (cur.indexOf(String(val)) >= 0) {
			await this.setPagePropValue(prop, f.type, null);
			this.toast((rec.getName() || 'Page') + ' · Timeblock cleared');
		} else {
			await this.setPagePropValue(prop, f.type, val);
			this.toast((rec.getName() || 'Page') + ' · ' + (tb.label || tb.tag));
		}
	}

	/* ---- page statuses ----------------------------------------------------
	 * ⌃1-⌃9 on a PAGE writes the collection's status property, exactly as the
	 * same chord sets a todo's status on a line. The mapping already exists and
	 * is his: the Page Checkboxes configuration says which values of which
	 * property mean In Progress, Important, Blocked and the rest, and the box
	 * on a page row already READS it. This is that same table read the other
	 * way, so a chord and a checkbox can never mean different things.
	 *
	 * Same-chord-again clears, the contract lines and timeblocks both keep. On
	 * a page "cleared" is the Not Done bucket, because that is what an
	 * unfinished page looks like here (the same answer unchecking the box
	 * gives); a collection with no Not Done value empties the property instead.
	 * ⌃8 (Todo) is an explicit Not Done and does not toggle. */
	async setPageStatus(recGuid, act) {
		const w = await this.pcWireOf(recGuid);
		if (!w) { this.toast('Could not read that page.'); return; }
		const name = (() => { try { return w.rec.getName() || 'Page'; } catch (e) { return 'Page'; } })();
		if (!w.wire) {
			this.toast(name + ' · no status wiring for this collection. Set it up under Page Checkboxes.');
			return;
		}
		const wire = w.wire;
		/* the configured map is the full table; the legacy repeat wiring knows
		 * only done and its reset, so those two chords still work on a
		 * collection that was never given a Page Checkboxes configuration */
		const valueFor = (key) => {
			if (wire.map) { const v = wire.map[key]; return (v && v.length) ? String(v[0]) : null; }
			if (key === 'done') return wire.on || null;
			if (key === 'tasks') return wire.off || null;
			return null;
		};
		const cur = this.pcState(recGuid);
		const same = cur && cur.state === act.key && act.key !== 'tasks';
		const key = same ? 'tasks' : act.key;
		const val = valueFor(key);
		if (!val && key !== 'tasks') {
			this.toast('No value is mapped to ' + (act.label || act.key) + ' for this collection.');
			return;
		}
		/* optimistic overlay first, so every rendering of this page repaints
		 * before the write lands — the same path pcToggle takes */
		this.pcPend.set(recGuid, { v: val ? key : null, at: Date.now() });
		try { this.refreshPageChecks(); } catch (e) {}
		const prop = w.rec.prop(wire.sp);
		if (!prop) { this.toast('Could not read that page’s status property.'); return; }
		await this.setPagePropValue(prop, wire.spType, val);
		const lbl = key === 'tasks' ? ((PC_STATE('tasks') || {}).label || 'Not Done') : (act.label || act.key);
		this.toast(name + ' · ' + (val ? lbl : 'Status cleared'));
	}

	/* The status wiring of the collection a page belongs to, RESOLVED. pcState
	 * answers "which state is this page in" and gives up while the wiring is
	 * still being fetched, because it runs on every repaint and must not block;
	 * a keyboard command has no such excuse, so this awaits the same
	 * resolution. Returns null only when the record itself is unreadable. */
	async pcWireOf(recGuid) {
		const rec = this.data.getRecord(recGuid);
		if (!rec) return null;
		let collGuid = null;
		try { collGuid = rec._getRow && rec._getRow().pguid; } catch (e) {}
		if (!collGuid || !this.pcEnabled(collGuid)) return { rec, wire: null, collGuid };
		if (!this.pcWire.has(collGuid)) { try { await this.pcResolveWire(collGuid); } catch (e) {} }
		return { rec, wire: this.pcWire.get(collGuid) || null, collGuid };
	}

	/* slot -> the property's value id, cached per collection+field. Handles
	 * both shapes: a CHOICE field (options in the schema or via choices())
	 * and a RECORD field (values are pages in the linked collection — their
	 * getAllRecords is a PROMISE, the documented trap). */
	async tbPageValue(rec, f, prop, tb) {
		const norm = (x) => String(x || '').toLowerCase().replace(/[#\s_-]/g, '');
		let collGuid = null;
		try { collGuid = rec._getRow && rec._getRow().pguid; } catch (e) {}
		const key = collGuid + '|' + f.id;
		if (!this.tbWire) this.tbWire = new Map();
		let map = this.tbWire.get(key);
		if (!map) {
			map = new Map();
			if (f.type === 'choice') {
				let opts = Array.isArray(f.choices) ? f.choices : null;
				if (!opts) { try { opts = prop.choices(); } catch (e) {} }
				for (const o of opts || []) {
					if (typeof o === 'string') map.set(norm(o), o);
					else if (o) {
						const label = o.label !== undefined ? o.label : (o.name !== undefined ? o.name : o.text);
						const id = o.id !== undefined ? o.id : (o.value !== undefined ? o.value : null);
						if (label != null && id != null) map.set(norm(label), id);
					}
				}
			} else if (f.filter_colguid) {
				try {
					const cols = await this.data.getAllCollections();
					const sc = (cols || []).find((c) => {
						try { return (c.guid || (c.getGuid && c.getGuid())) === f.filter_colguid; } catch (e) { return false; }
					});
					let recs = sc && sc.getAllRecords ? sc.getAllRecords() : [];
					if (recs && typeof recs.then === 'function') recs = await recs;
					for (const r of recs || []) {
						let nm = ''; let g = null;
						try { nm = r.getName ? r.getName() : ''; } catch (e) {}
						try { g = r.guid || (r._getRow && r._getRow().guid); } catch (e) {}
						if (g && nm) map.set(norm(nm), String(g));
					}
				} catch (e) {}
			}
			this.tbWire.set(key, map);
		}
		for (const w of [norm(tb.tag), norm(tb.label)]) {
			if (w && map.has(w)) return map.get(w);
		}
		return null;
	}

	// ---- order by status ------------------------------------------------------
	/* PER HEADING, never global (Parham, 2026-08-08): the mode lives as an
	 * rs_order meta property ON THE HEADING LINE — a JSON array of enabled bin
	 * keys — so it syncs across devices and each section decides for itself.
	 * Two palette commands set presets on the caret's section (all bins, or
	 * Done only), and the ⋯ button that appears next to an ordered heading
	 * opens a menu to fine-tune WHICH status rows are active there.
	 * Flagged tasks move under fixed-order collector rows (ORDER_BINS) at the
	 * bottom of the section; unflagged tasks stay at the top with no heading;
	 * a collector row only exists while it has tasks (GC below catches manual
	 * drag-outs too). Hiding/showing a collector's tasks = Thymer's own fold.
	 * Recurring tasks are never swept (they advance instead — the delay plus
	 * the status re-read lets that win). */
	binKeyOf(st) {
		if (!st) return null;
		const raw = (st.props && (st.props.rs_sweep_bin || (st.props.rs_done_bin ? 'done' : null)))
			|| (st.guid && this.binKnown && this.binKnown.get(st.guid)) /* in-session insurance */
			|| this.binKeyBySignature(st) /* survives everything, see below */
			|| null; /* rs_done_bin = v0.11.0 legacy */
		return raw === 'Done' ? 'done' : raw; /* v0.12.0 stored the label */
	}

	/* The writing client's stale props are NOT always transient — they can
	 * stay wrong for the whole session, and binKnown dies on every plugin
	 * reload (= every deploy). His symptom: turning grouping off dissolved
	 * ONLY the most recently created collector; the older ones were invisible
	 * to recognition. The identifier that survives everything is the CONTENT
	 * SIGNATURE: a text line whose segments are exactly our "<flag icon>
	 * <status name>" (or a legacy text-only label). A user line colliding
	 * with that exact icon+label pair as a child of an ordered heading is
	 * accepted as ours by design. */
	binKeyBySignature(st) {
		/* collectors are H5 headings since v0.16.0; 'text' is the legacy look */
		if (!st || (st.type && st.type !== 'text' && st.type !== 'heading')) return null;
		const ts = st.text_segments || [];
		if (String(ts[0]) === 'icon' && ts.length >= 4 && String(ts[2]) === 'text') {
			const icon = String(ts[1] || '');
			const txt = String(ts[3] || '').trim();
			const b = ORDER_BINS.find((x) => x.icon === icon && x.label === txt);
			if (b) return b.key;
			/* pre-0.17.2 Todo roofs were labelled "Tasks" — keep recognizing
			 * them until relabelBins/the migrate branch rewrites them */
			if (icon === 'ti-checkbox' && txt === 'Tasks') return 'tasks';
			/* hashtag roofs wear ti-tag + the SLOT's title (or bare tag) —
			 * only the ⌘1-9 slots from settings count, never other hashtags */
			if (icon === 'ti-tag') {
				const slot = (this.tbSlots || []).find((s2) =>
					(s2.title || s2.tag.slice(1)) === txt || s2.tag === txt || s2.tag.slice(1) === txt);
				if (slot) return slot.tag;
			}
		}
		if (String(ts[0]) === 'text' && ts.length === 2) {
			const txt = String(ts[1] || '').trim();
			const b = ORDER_BINS.find((x) => x.label === txt || x.label + ' Tasks' === txt || (x.key === 'done' && txt === 'Done Tasks'));
			if (b) return b.key;
		}
		return null;
	}

	/* Rank = collector order under a heading. Status roofs keep their list
	 * order; hashtag roofs rank by SLOT order (⌘1-9 = his day); Tasks and
	 * Done always close the section (50/60 leave room for both scales —
	 * only relative order matters, and modes never mix roofs for long). */
	binRank(key) {
		if (key && key[0] === '#') {
			const i = (this.tbSlots || []).findIndex((s) => s.tag === key);
			return i >= 0 ? i : -1;
		}
		const at = ORDER_BINS.findIndex((b) => b.key === key);
		if (at < 0) return -1;
		if (key === 'tasks') return 50;
		if (key === 'done') return 60;
		return at;
	}

	/* the def a roof renders from — static for statuses, derived from the
	 * CURRENT slot for hashtag roofs (a renamed slot self-heals its roof
	 * label on the next filing via placeInBin's migrate branch) */
	binDef(key) {
		if (key && key[0] === '#') {
			const slot = (this.tbSlots || []).find((s) => s.tag === key);
			return { key, label: slot ? (slot.title || slot.tag.slice(1)) : key.slice(1), icon: 'ti-tag', statuses: [] };
		}
		return ORDER_BINS.find((b) => b.key === key) || null;
	}

	/* the line's SLOT tag (settings ⌘1-9 only, never arbitrary hashtags);
	 * several slot tags on one line = the first in slot order wins */
	slotTagOf(st) {
		const ts = (st && st.text_segments) || [];
		const present = new Set();
		for (let i = 0; i + 1 < ts.length; i += 2) {
			if (String(ts[i]) === 'hashtag') present.add(String(ts[i + 1]));
		}
		if (!present.size) return null;
		for (const s of (this.tbSlots || [])) { if (present.has(s.tag)) return s.tag; }
		return null;
	}

	/* rs_order on a heading = JSON {m:'g'|'s', k:[bin keys]} — 'g' groups tasks
	 * under collector rows, 's' sorts them in place by status rank (with an
	 * optional Done group at the bottom when 'done' is in k). Legacy shapes
	 * (bare array, 'all', 'done') read as group mode. The session cache backs
	 * the read for the same transient-props reason as recurKnown — this is
	 * also what made "Turn off ordering" leave a populated Done collector
	 * behind (the dropped-bins list was computed from a props read that came
	 * back empty; dissolution now trusts the bins actually PRESENT instead). */
	orderConfOf(st) {
		const raw = st && st.props && st.props.rs_order;
		if (!raw) {
			/* cache the explicit OFF tombstone too — it must survive a
			 * transient props loss or the global conf slips through */
			if (raw === '' && st && st.guid && this.orderKnown) this.orderKnown.set(st.guid, null);
			return st && st.guid && this.orderKnown && this.orderKnown.has(st.guid) ? this.orderKnown.get(st.guid) : null;
		}
		if (raw === 'all') return { m: 'g', k: ORDER_BINS.map((b) => b.key) };
		if (raw === 'done') return { m: 'g', k: ['done'] };
		try {
			const a = JSON.parse(raw);
			let conf = null;
			if (Array.isArray(a)) {
				const keys = a.filter((k) => this.binRank(k) >= 0);
				conf = keys.length ? { m: 'g', k: keys } : null;
			} else if (a && (a.m === 'g' || a.m === 's' || a.m === 'h')) {
				let keys = (Array.isArray(a.k) ? a.k : []).filter((k) => this.binRank(k) >= 0);
				/* NORMALISE ON READ: `tasks` (the Todo roof) is a STATUS group
				 * and never belonged in hashtag mode. Dropping it here rather
				 * than only in the menu means sections he already grouped by
				 * hashtag lose the stray roof on the next sweep, instead of
				 * keeping it until he happens to toggle the mode twice. */
				if (a.m === 'h') keys = keys.filter((k) => k !== 'tasks');
				conf = { m: a.m, k: keys };
			}
			/* cache every SUCCESSFUL read: a later transient props loss must
			 * return this, not fall through to the GLOBAL conf — that fall-
			 * through is how an explicitly sorted section grew a status group
			 * (his Important-in-sort-mode report, 2026-08-08) */
			if (conf && st.guid && this.orderKnown) this.orderKnown.set(st.guid, conf);
			return conf;
		} catch (e) { return null; }
	}

	/* which collector rows a conf permits to EXIST */
	allowedBinKeys(conf) {
		if (!conf) return [];
		if (conf.m === 's') return conf.k.indexOf('done') >= 0 ? ['done'] : [];
		return conf.k; /* 'g' and 'h' */
	}

	/* which roof a task belongs under. Hashtag mode (m:'h', 2026-08-08 late):
	 * DONE WINS over any tag (a finished task never lingers in the day plan),
	 * then the line's slot tag, then the Tasks roof for the untagged (only
	 * alongside at least one real roof — same rule as status mode). */
	roofFor(conf, status, tag) {
		if (!conf) return null;
		if (conf.m === 'h') {
			if ((status === 'done' || status === 'canceled') && conf.k.indexOf('done') >= 0) return this.binDef('done');
			if (tag && conf.k.indexOf(tag) >= 0) return this.binDef(tag);
			if (conf.k.indexOf('tasks') >= 0 && conf.k.some((x) => x !== 'tasks')) return this.binDef('tasks');
			return null;
		}
		return this.binForStatus(this.allowedBinKeys(conf), status);
	}

	/* What sweep() acts on: the heading's explicit conf, else the GLOBAL
	 * grouping choices (settings, rs_prefs.globalBins) for any heading that
	 * never opted in.
	 * An explicit turn-off ('' tombstone, or a session-cached null) beats the
	 * global switch — a section the user switched off stays off. Only real
	 * HEADING lines qualify, so the switch can never grow collectors under a
	 * plain indented line. NOTE: the ⋯ chip (chipWanted, our appliesTo for the
	 * shared View Options menu) deliberately keys on the EXPLICIT conf only —
	 * a chip on every heading in the workspace would be noise. */
	effectiveOrderConf(headSt) {
		const explicit = this.orderConfOf(headSt);
		if (explicit) return explicit;
		if (!this.globalBins || !this.globalBins.length) return null;
		if (!headSt || headSt.type !== 'heading') return null;
		if (headSt.props && headSt.props.rs_order === '') return null;
		if (headSt.guid && this.orderKnown && this.orderKnown.has(headSt.guid)) return null;
		const k = this.globalBins.filter((x) => this.binRank(x) >= 0);
		return k.length ? { m: 'g', k } : null;
	}

	/* Sort rank (sort mode): the ORDER_BINS order, then NO-STATUS tasks at the
	 * bottom of the active list (his 2026-08-08 ask — untriaged sinks), with
	 * Done below them and Canceled last of all. My reading of "no status at
	 * the bottom": below every real status but still above the finished ones,
	 * because Done-last is his fixed spec; with the Done group on (the common
	 * config) no-status IS the bottom of the flat list. Flagged, easy to move. */
	rankOfStatus(status) {
		if (!status || status === 'none') return ORDER_BINS.length - 0.5;
		const at = ORDER_BINS.findIndex((b) => b.statuses.indexOf(status) >= 0);
		if (at < 0) return ORDER_BINS.length - 0.5;
		return status === 'canceled' ? at + 1.5 : at + 1;
	}

	binForStatus(keys, status) {
		if (!keys) return null;
		if (!status || status === 'none') {
			/* the Tasks roof gathers the status-less — but ONLY next to at
			 * least one real status group (a lone Tasks roof is just noise) */
			return keys.indexOf('tasks') >= 0 && keys.some((k) => k !== 'tasks')
				? ORDER_BINS.find((b) => b.key === 'tasks')
				: null;
		}
		return ORDER_BINS.find((b) => b.key !== 'tasks' && keys.indexOf(b.key) >= 0 && b.statuses.indexOf(status) >= 0) || null;
	}

	/* arrival=true marks a trigger that carries no user intent about the LINE
	 * ITSELF (it just moved in / got created) — sweep() then refuses to touch
	 * the line the caret is on. A status-change trigger within the same
	 * debounce window downgrades the pending sweep to non-arrival. */
	scheduleSweep(guid, arrival) {
		if (!guid || !this.sweepPending) return;
		if (this.sweepPending.has(guid)) {
			if (!arrival && this.sweepArrival) this.sweepArrival.set(guid, false);
			return;
		}
		this.sweepPending.add(guid);
		if (this.sweepArrival) this.sweepArrival.set(guid, !!arrival);
		setTimeout(() => {
			this.sweepPending.delete(guid);
			const arr = this.sweepArrival ? this.sweepArrival.get(guid) : false;
			if (this.sweepArrival) this.sweepArrival.delete(guid);
			if (!this.dead) this.sweep(guid, arr).catch(() => {});
		}, 1200);
	}

	async sweep(guid, arrival) {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const st = byGuid[guid];
		if (!st || st.is_trashed || st.is_deleted || st.is_virtual || !rsRguid(st)) return;
		if (st.props && (st.props.rs_recur || st.props.itemref)) return;
		if (this.binKeyOf(st)) return; /* never sweep a collector itself */
		/* ONLY TASKS WITH CONTENT ARE FILED (his 2026-10-06 report: "Supertask
		 * forces the indentation to the same level when I press Enter under
		 * it", gone with the plugin off). Since Thymer's 2026-10-02 build a
		 * heading OWNS the lines after it, so Enter under a group's roof makes
		 * the new line a child of that roof. This sweep never asked what it was
		 * moving: a plain or empty line inside a roof counts as "not done" and
		 * was lifted out above the roofs by moveOut, and line.move() resets the
		 * indent to 0 on the way. A line that is not a task is the user's own,
		 * and an empty task has nothing to file yet, so both stay put. */
		if (!this.fileable(st)) return;
		if (arrival) {
			/* An arrival sweep never touches a line being WRITTEN — but a
			 * merely PARKED caret must not block it forever: he sends a task,
			 * clicks it to look at it, and the old guard then deferred the
			 * sweep indefinitely ("doesn't activate automatically", his
			 * report). Typing is what makes a caret line untouchable, so the
			 * guard now requires a keystroke within the last 3s; a deferred
			 * line retries by itself until the typing stops or the caret
			 * leaves (whichever comes first). */
			const sel = this.editorSelection();
			if (sel && sel.lineGuid === guid && Date.now() - (this.lastKeyAt || 0) < 3000) {
				if (this.deferredArrivals && !this.deferredArrivals.has(guid)) {
					this.deferredArrivals.add(guid);
					setTimeout(() => {
						if (this.dead || !this.deferredArrivals) return;
						this.deferredArrivals.delete(guid);
						this.scheduleSweep(guid, true);
					}, 3500);
				}
				return;
			}
		}

		/* where the task stands: directly under the heading, or inside a bin */
		let headSt = st.parent;
		let curBinSt = null;
		if (headSt && this.binKeyOf(headSt)) { curBinSt = headSt; headSt = headSt.parent; }
		if (!headSt || !headSt.guid) return;
		const conf = this.effectiveOrderConf(headSt);
		if (!conf) return; /* this section has not opted in */

		const pl = await this.pageLines(rsRguid(st));
		if (!pl) return;
		const li = pl.byG.get(guid);
		const headLi = pl.byG.get(headSt.guid);
		if (!li || !headLi) return;
		let status = null;
		try { status = await li.getTaskStatus(); } catch (e) {}
		/* re-read: a recurring advance has unticked by now */

		const tag = conf.m === 'h' ? this.slotTagOf(st) : null;
		const bin = this.roofFor(conf, status, tag);
		if (bin) {
			if (curBinSt && this.binKeyOf(curBinSt) === bin.key) {
				/* already under the right roof — but inside Done the internal
				 * order matters (done on top, canceled at the bottom), so a
				 * done↔canceled flip still needs a tidy. The tidy writes
				 * NOTHING when the bin is already ordered, which is what stops
				 * event echoes from cascading into a move storm. */
				if (bin.key === 'done') this.scheduleDoneTidy(curBinSt.guid);
				return;
			}
			await this.placeInBin(pl, li, headSt, headLi, bin, status);
			if (curBinSt) this.scheduleBinGC(); /* the old roof may just have emptied */
			return;
		}
		if (conf.m === 's') {
			/* sort mode: no roof for this status — file it AT ITS RANK in the
			 * flat list (actives by rank, no-status below them, done-ish last) */
			await this.sortPlace(pl, li, headSt, headLi, this.rankOfStatus(status), guid);
			if (curBinSt) this.scheduleBinGC();
			return;
		}
		if (curBinSt) { await this.moveOut(pl, li, headSt, headLi); return; }
		/* group mode, no roof for this status: a line that landed BELOW the
		 * collectors (Move To / Quick Capture sends, his report) belongs above
		 * them — the collectors keep the bottom of the section to themselves */
		const sibs = (headSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
		const firstBinAt = sibs.findIndex((k) => this.binKeyOf(k));
		const myAt = sibs.findIndex((k) => k.guid === guid);
		if (firstBinAt >= 0 && myAt > firstBinAt) await this.moveOut(pl, li, headSt, headLi);
	}

	/* place a task after the LAST non-collector sibling of equal-or-lower
	 * rank; none at all = top of the section. Sibling ranks come from the
	 * API, not state props — state.props.done proved unreliable in practice
	 * (the sort pass read every rank as 0 and concluded "already sorted",
	 * his "order by status does nothing" report). */
	async sortPlace(pl, li, headSt, headLi, myRank, selfGuid) {
		const sibs = (headSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted && k.guid !== selfGuid && !this.binKeyOf(k));
		let after = null;
		for (const k of sibs) {
			const sli = pl.byG.get(k.guid);
			if (!sli) continue;
			let s = null;
			try { s = await sli.getTaskStatus(); } catch (e) {}
			if (this.rankOfStatus(s) <= myRank) after = k;
		}
		/* Already in place = NO write; that termination is what stops the
		 * arrival scan from cascading. "In place" is judged against the
		 * NEIGHBOURS, not one exact position: v0.16.2 compared prev against
		 * "the last sibling of my rank", so every line inside a run of
		 * equal-rank lines looked misplaced and was appended after its run —
		 * each move re-triggered the scan and the section rotated forever
		 * (his recording). Sorted means: nothing above me outranks me,
		 * nothing below me underranks me. */
		const all = (headSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
		const myAt = all.findIndex((k) => k.guid === selfGuid);
		if (myAt >= 0) {
			/* judged against the nearest NON-collector neighbours. A roof
			 * sitting above me does NOT make me misplaced — the roof is the
			 * misplaced one, and binOrderTidy moves IT; when tasks tried to
			 * fix it themselves they leapfrogged each other forever (his
			 * 2026-08-09 recording). */
			let inPlace = true;
			let pAt = myAt - 1;
			while (pAt >= 0 && this.binKeyOf(all[pAt])) pAt--;
			if (pAt >= 0) {
				const pli = pl.byG.get(all[pAt].guid);
				let s = null;
				try { s = pli ? await pli.getTaskStatus() : null; } catch (e) {}
				if (this.rankOfStatus(s) > myRank) inPlace = false;
			}
			if (inPlace) {
				let nAt = myAt + 1;
				while (nAt < all.length && this.binKeyOf(all[nAt])) nAt++;
				if (nAt < all.length) {
					const nli = pl.byG.get(all[nAt].guid);
					let s = null;
					try { s = nli ? await nli.getTaskStatus() : null; } catch (e) {}
					if (this.rankOfStatus(s) < myRank) inPlace = false;
				}
			}
			if (inPlace) return;
		}
		const afterLi = after ? pl.byG.get(after.guid) : null;
		/* line.move() resets the indent: keep the section's (see moveOut) */
		const o = after ? this.oindOf(after.guid) : (sibs.length ? this.oindOf(sibs[0].guid) : 0);
		await this.moveIndented(li, headSt.guid, afterLi ? afterLi.guid : null, o, () => li.move(headLi, afterLi || null));
	}

	/* Create-or-find the collector, INSERTED AT ITS RANK among the existing
	 * collectors at the bottom of the section, then file the task under it.
	 * The sibling snapshot for the ANCHOR comes fresh from getLineItems in
	 * document order (raw items: pguid = parent, mp = meta) — the state's
	 * children array LAGS freshly created siblings, which made simultaneous
	 * sweeps insert every collector at the same stale anchor and come out in
	 * REVERSE rank order (seen live in the e2e run). Note the mutation rule
	 * proven over CDP: create/setMetaProperty/setSegments do NOT invalidate
	 * existing handles; move/delete DO. */
	async placeInBin(pl, li, headSt, headLi, bin, status) {
		const rank = this.binRank(bin.key);
		const all = await pl.rec.getLineItems(false).catch(() => null);
		if (!all) return;
		const fresh = [];
		for (const x of all) {
			let it = null;
			try { it = x._getItem ? x._getItem() : null; } catch (e) {}
			if (!it || rsGone(it) || it.pguid !== headSt.guid) continue;
			const mp = it.mp || {};
			let key = mp.rs_sweep_bin || (mp.rs_done_bin ? 'done' : null)
				|| (this.binKnown && this.binKnown.get(x.guid)) || null;
			if (key === 'Done') key = 'done';
			/* an empty text line with nothing under it (ts holds type/text pairs) */
			const blank = it.type === 'text' && !(it.cguids || []).length
				&& !(it.ts || []).some((v, i) => i % 2 === 1 && String(v).trim());
			fresh.push({ li: x, guid: x.guid, key, blank });
		}
		const headLiF = all.find((x) => x.guid === headSt.guid) || headLi;
		const binEntry = fresh.find((f) => f.key === bin.key) || null;
		let binLi = binEntry ? binEntry.li : null;
		if (!binLi) {
			/* insert BEFORE the first collector of a higher rank; else last */
			/* ABOVE TRAILING EMPTY LINES (his recording 2026-11-05): an empty
			 * line left flush at the end of an indented section made the new
			 * Done flush too, since it may not sit deeper than the line before
			 * it. Landing after the last line with content keeps the indent;
			 * the empty lines stay below, his spacing untouched. */
			let end = fresh.length;
			while (end > 1 && fresh[end - 1].blank && !fresh[end - 1].key) end--;
			let afterLi = end ? fresh[end - 1].li : null;
			const hi = fresh.find((f) => f.key && this.binRank(f.key) > rank);
			if (hi) {
				const at = fresh.indexOf(hi);
				afterLi = at > 0 ? fresh[at - 1].li : null; /* null = prepend = before it */
			}
			/* THE COLLECTOR FOLLOWS THE SECTION'S INDENT (his ruling 2026-11-03:
			 * "om något redan är indragen ska indenteringen följa det"): a task
			 * indented one step under its heading gets a Done one step in, and
			 * the group's tasks one step further. Never deeper than the line it
			 * lands after once the task has left: Thymer folds a line indented
			 * past its flush sibling into that sibling. */
			let prevG = afterLi ? afterLi.guid : null;
			if (prevG === li.guid) { const at = fresh.findIndex((x) => x.guid === li.guid); prevG = at > 0 ? fresh[at - 1].guid : null; }
			const binO = prevG ? Math.min(this.oindOf(li.guid), this.oindOf(prevG)) : this.oindOf(li.guid);
			try {
				/* an H5 HEADING since v0.16.0 (his ask): folds natively, reads
				 * as structure. setHeadingSize only works on 'heading' lines
				 * (bundle: it guards on type, then writes mp.hsize). */
				binLi = await pl.rec.createLineItem(headLiF, afterLi || null, 'heading');
				if (binO > 0 && binLi.guid) await this.setOind(binLi.guid, headSt.guid, afterLi ? afterLi.guid : null, binO);
				/* meta first, segments LAST (doctrine); "<flag icon> <name>" so
				 * the row reads like the status it gathers ("✓ Done") */
				await binLi.setMetaProperty('rs_sweep_bin', bin.key);
				if (this.binKnown && binLi.guid) this.binKnown.set(binLi.guid, bin.key);
				try { await binLi.setHeadingSize(5); } catch (e2) {}
				await binLi.setSegments([{ type: 'icon', text: bin.icon }, { type: 'text', text: ' ' + bin.label }]);
				/* the Done group always STARTS collapsed (his ask) — fold it
				 * the moment it is born, before tasks land under it */
				if (bin.key === 'done') this.foldLines([binLi.guid]);
			} catch (e) { return; }
		} else {
			/* migrate a collector that predates the icon+name look */
			const binSt = (headSt.children || []).find((k) => k && k.guid === binEntry.guid);
			const ts = (binSt && binSt.text_segments) || [];
			if (ts.indexOf('icon') < 0 || String(ts).indexOf(bin.label) < 0) {
				try { await binLi.setSegments([{ type: 'icon', text: bin.icon }, { type: 'text', text: ' ' + bin.label }]); } catch (e) {}
			}
		}
		if (!binLi) return;
		/* done on top, canceled at the bottom (his ask): a canceled task
		 * APPENDS after the roof's last live child; everything else prepends
		 * (newest on top). The child list comes from the same fresh snapshot. */
		let afterKid = null;
		if (bin.key === 'done' && status === 'canceled' && binEntry) {
			for (const x of all) {
				let it = null;
				try { it = x._getItem ? x._getItem() : null; } catch (e) {}
				if (it && !rsGone(it) && it.pguid === binEntry.guid && x.guid !== li.guid) afterKid = x;
			}
		}
		/* ONE WRITE: line.move() hardcodes oind 0, and an indent set after it
		 * drew the line flush first and indented a moment later (his recording
		 * 2026-11-03). The move_tree mutation moves AND indents at once. */
		await this.moveIndented(li, binLi.guid, afterKid ? afterKid.guid : null, this.indentGroups !== false ? 1 : 0, () => li.move(binLi, afterKid));
	}

	/* Move a line under pguid after aguid at indent `oind` in one mutation;
	 * line.move() (indent 0) when there is no indent to keep or the editor's
	 * queue is not there. */
	async moveIndented(li, pguid, aguid, oind, plainMove) {
		if (oind > 0 && pguid && await this.setOind(li.guid, pguid, aguid, oind)) return;
		try { await plainMove(); } catch (e) {}
	}

	/* WHAT SUPERTASK MAY MOVE OR INDENT: a task with something on it. One rule
	 * for the sweep and for the indent pass, so the two can never disagree
	 * about whose line it is. Anything else is the user's own, and an empty
	 * task is one they are about to write. */
	fileable(st) {
		if (!st || st.type !== 'task') return false;
		const ts = st.text_segments || [];
		for (let i = 0; i + 1 < ts.length; i += 2) {
			const v = ts[i + 1];
			if (String(ts[i]) === 'text' ? (typeof v === 'string' && v.trim()) : v) return true;
		}
		return false;
	}

	/* THYMER'S OWN INDENT UNDER A HEADING. Since the 2026-10-02 build a
	 * heading's children draw FLUSH with it, and the indent the user gets from
	 * Tab is the line's overindent (raw `oind`): the move_tree mutation
	 * [pguid, aguid, oind], exactly what Tab enqueues. line.move() hardcodes
	 * oind 0 and the SDK has no setter (playbook, 2026-10-04). The queue drops
	 * a mutation for a line the editor has not loaded, hence getOrLoadItem
	 * first. Best effort: a dropped write leaves the line flush, which is
	 * Thymer's own default and never wrong. */
	/* A LINE'S OWN INDENT under a heading (its overindent; 0 when unknown) */
	oindOf(guid) {
		const st = guid ? ((window.g_universe && window.g_universe.itemsByGuid) || {})[guid] : null;
		return (st && st.overindent) || 0;
	}

	async setOind(guid, pguid, aguid, oind) {
		const ops = window.g_universe && window.g_universe.operations;
		if (!ops || typeof ops.enqueueMutation !== 'function') return false;
		try {
			if (typeof ops.getOrLoadItem === 'function') await ops.getOrLoadItem(guid);
			ops.enqueueMutation({ action: 'move_tree', item_guid: guid, value: [pguid, aguid || null, oind] });
			return true;
		} catch (e) { return false; }
	}

	/* INDENT GROUPED TASKS, applied to every group already on the loaded pages
	 * (his 2026-10-06 call: "some will want indented, others not"). Runs on the
	 * refresh cycle and writes nothing when every task already matches, which
	 * is the loop guard: an oind change alters no child list, so it does not
	 * wake the arrival scan.
	 * THE ORDER IS LOAD-BEARING. Thymer's normalization folds an indented line
	 * that follows a FLUSH sibling into that sibling. So indenting goes top
	 * down and stops at the first line that is not a task (a line he made in
	 * the group is his, and indenting past it would fold tasks under it), and
	 * flattening goes bottom up. Every intermediate state is then one Thymer
	 * leaves alone. Only tasks are ever touched. */
	roofIndentPass() {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const want = this.indentGroups !== false ? 1 : 0;
		if (!this.oindPending) this.oindPending = new Map();
		const now = Date.now();
		/* the line being typed is left alone, the same 3 s guard the sweep uses */
		const sel = this.editorSelection();
		const typing = sel && sel.lineGuid && now - (this.lastKeyAt || 0) < 3000 ? sel.lineGuid : null;
		for (const g in byGuid) {
			const roof = byGuid[g];
			if (!roof || roof.is_trashed || roof.is_deleted || roof.is_virtual || !this.binKeyOf(roof)) continue;
			const kids = (roof.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
			const order = want ? kids : kids.slice().reverse();
			for (const k of order) {
				/* not ours: indenting stops there (past it Thymer would fold the
				 * next indented task under it), flattening steps over it */
				if (!this.fileable(k) || k.guid === typing) { if (want) break; continue; }
				const cur = k.overindent || 0;
				if (want ? cur >= 1 : cur === 0) continue;
				const pend = this.oindPending.get(k.guid);
				if (pend && pend.v === want && now - pend.at < 4000) continue;
				const at = kids.indexOf(k);
				this.oindPending.set(k.guid, { v: want, at: now });
				this.setOind(k.guid, roof.guid, at > 0 ? kids[at - 1].guid : null, want);
			}
		}
	}

	/* status no longer matches any active collector: back to the bottom of
	 * the active list = right before the first collector among the siblings */
	async moveOut(pl, li, headSt, headLi) {
		const sibs = (headSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
		const firstBinAt = sibs.findIndex((k) => this.binKeyOf(k));
		const before = firstBinAt > 0 ? pl.byG.get(sibs[firstBinAt - 1].guid) : null;
		/* the section's indent, as the collector above follows it: the line it
		 * lands after, else the first collector it lands before */
		const o = before ? this.oindOf(before.guid) : (firstBinAt >= 0 ? this.oindOf(sibs[firstBinAt].guid) : 0);
		await this.moveIndented(li, headSt.guid, before ? before.guid : null, o, () => li.move(headLi, before || null));
		this.scheduleBinGC();
	}

	/* Collector GC: a collector with no live children disappears — including
	 * when its tasks were dragged out BY HAND, which no status event reports. */
	scheduleBinGC() {
		if (this.binGCPending) return;
		this.binGCPending = true;
		setTimeout(() => {
			this.binGCPending = false;
			if (!this.dead) this.binGC().catch(() => {});
		}, 2500);
	}

	async binGC() {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual || !rsRguid(st)) continue;
			if (!this.binKeyOf(st)) continue;
			const kids = (st.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
			if (kids.length) continue;
			const pl = await this.pageLines(rsRguid(st));
			const li = pl && pl.byG.get(st.guid);
			if (li) { try { await li.delete(); } catch (e) {} }
		}
		await this.binOrderTidy();
	}

	/* Collectors under one heading must sit in ORDER_BINS rank order. New
	 * ones are inserted at rank by placeInBin; this pass re-seats EXISTING
	 * ones after a rank change (the Tasks roof moved from first to second-
	 * to-last, 2026-08-08). No writes when already ordered — the usual
	 * termination guard; rides the debounced binGC cycle. */
	async binOrderTidy() {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		/* the line being TYPED does not count yet, the sweep's 3 s guard: Enter
		 * under a folded roof and a task typed there must not have the roofs
		 * move under his cursor. The pass comes back once he stops. */
		const sel = this.editorSelection();
		const typing = sel && sel.lineGuid && Date.now() - (this.lastKeyAt || 0) < 3000 ? sel.lineGuid : null;
		let recheck = false;
		const ours = (k) => {
			if (k.guid === typing) { if (this.fileable(k)) recheck = true; return false; }
			return this.fileable(k);
		};
		const heads = new Map();
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual || !rsRguid(st)) continue;
			if (!this.binKeyOf(st)) continue;
			const h = st.parent;
			if (h && h.guid && !heads.has(h.guid)) heads.set(h.guid, h);
		}
		for (const [hg, headSt] of heads) {
			const kids = (headSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
			const bins = kids.filter((k) => this.binKeyOf(k));
			if (!bins.length) continue;
			const ranks = bins.map((k) => this.binRank(this.binKeyOf(k)));
			const ranksOk = ranks.every((r, i) => i === 0 || ranks[i - 1] <= r);
			/* collectors must also sit BELOW every ordinary row — a lone Done
			 * roof stranded ABOVE two tasks was never re-seated (the old
			 * bins<2 bail), and everything downstream assumes roofs-at-the-
			 * bottom, which set off the task leapfrog in his recording */
			/* ...but only below OUR rows: tasks with content (fileable). His
			 * 2026-10-06 recording, after the sweep fix: Enter on the folded Done
			 * roof puts the new line right AFTER it, and this pass then counted
			 * that empty line as "an ordinary row below the roofs" and moved the
			 * whole Done group down under it, so it still jumped. A line that is
			 * not a task is his, and the roofs are not reseated around it. */
			const lastTaskAt = (() => { let at = -1; kids.forEach((k, i) => { if (ours(k)) at = i; }); return at; })();
			const firstBinAt = kids.findIndex((k) => this.binKeyOf(k));
			if (ranksOk && (lastTaskAt < 0 || firstBinAt < 0 || firstBinAt > lastTaskAt)) continue; /* ordered */
			const pl = await this.pageLines(rsRguid(headSt));
			if (!pl) continue;
			const desired = bins.map((k, i) => ({ g: k.guid, r: ranks[i], i }))
				.sort((a, b) => a.r - b.r || a.i - b.i);
			/* re-seat after the last non-collector child, fresh handles per
			 * move (the stale-handle law) */
			/* the block goes after whichever comes LATER: our last task, or the
			 * line right before the first roof. The second keeps a pure rank
			 * reorder in place instead of hoisting the roofs above his own
			 * lines; the first is what pulls the roofs below a stray task. */
			const anchorAt = Math.max(lastTaskAt, firstBinAt - 1);
			let prevGuid = anchorAt >= 0 ? kids[anchorAt].guid : null;
			for (const d of desired) {
				const all = await pl.rec.getLineItems(false).catch(() => null);
				if (!all) return;
				const li = all.find((x) => x.guid === d.g);
				const headLi = all.find((x) => x.guid === hg);
				const anchor = prevGuid ? all.find((x) => x.guid === prevGuid) : null;
				/* the collector keeps its indent (line.move() would reset it to 0, his
				 * report 2026-11-03: Not Done and Done went flush) */
				if (li && headLi) await this.moveIndented(li, hg, prevGuid, this.oindOf(d.g), () => li.move(headLi, anchor || null));
				prevGuid = d.g;
			}
		}
		if (recheck) this.scheduleBinGC();
	}

	/* Inside the Done roof: done tasks on top, canceled at the bottom (his
	 * 2026-08-08 ask). The tidy is a no-op when the bin is already ordered —
	 * that termination is what lets sweep() schedule it on every done-bin
	 * event (echoes included) without moves cascading into more events. */
	scheduleDoneTidy(binGuid) {
		if (!binGuid) return;
		if (!this.doneTidyPending) this.doneTidyPending = new Set();
		if (this.doneTidyPending.has(binGuid)) return;
		this.doneTidyPending.add(binGuid);
		setTimeout(() => {
			this.doneTidyPending.delete(binGuid);
			if (!this.dead) this.tidyDoneBin(binGuid).catch(() => {});
		}, 1500);
	}

	async tidyDoneBin(binGuid) {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const binSt = byGuid[binGuid];
		if (!binSt || binSt.is_trashed || binSt.is_deleted || !rsRguid(binSt)) return;
		if (this.binKeyOf(binSt) !== 'done') return;
		const pl = await this.pageLines(rsRguid(binSt));
		if (!pl) return;
		const all = await pl.rec.getLineItems(false).catch(() => null);
		if (!all) return;
		/* doc-order children + their statuses (API reads — reads never go
		 * stale, only move/delete invalidate handles) */
		const kids = [];
		for (const x of all) {
			let it = null;
			try { it = x._getItem ? x._getItem() : null; } catch (e) {}
			if (it && !rsGone(it) && it.pguid === binGuid) kids.push(x);
		}
		const statuses = [];
		for (const k of kids) {
			let s = null;
			try { s = await k.getTaskStatus(); } catch (e) {}
			statuses.push(s);
		}
		const firstC = statuses.indexOf('canceled');
		if (firstC < 0 || statuses.slice(firstC).every((s) => s === 'canceled')) return; /* ordered */
		/* move each canceled task (doc order) to the end — appending in doc
		 * order preserves their relative order; fresh handles per move */
		const cg = kids.filter((k, i) => statuses[i] === 'canceled').map((k) => k.guid);
		for (const g of cg) {
			const a2 = await pl.rec.getLineItems(false).catch(() => null);
			if (!a2) return;
			const binLi = a2.find((x) => x.guid === binGuid);
			const me = a2.find((x) => x.guid === g);
			let lastKid = null;
			for (const x of a2) {
				let it = null;
				try { it = x._getItem ? x._getItem() : null; } catch (e) {}
				if (it && !rsGone(it) && it.pguid === binGuid && x.guid !== g) lastKid = x;
			}
			if (me && binLi) await this.moveIndented(me, binGuid, lastKid ? lastKid.guid : null, this.oindOf(g), () => me.move(binLi, lastKid));
		}
	}

	/* Fold lines THE WAY THYMER DOES IT — fold state is per-client, not
	 * synced: a key "<workspaceGuid>_<lineGuid>" in localStorage
	 * "folded_items" (capped at 100, read once per listview construction into
	 * lv.fold_loaded_keys — both names unminified in app-4XFIUFOL). Writing
	 * both makes the fold stick for live views AND future sessions; the app's
	 * own unfold removes the key, so a user opening the group is respected
	 * until the next plugin load re-folds it ("always STARTS collapsed"). */
	foldLines(guids) {
		try {
			const u = window.g_universe;
			const ws = (u && u.workspace && u.workspace.guid) || (u && u.workspaceGuid) || null;
			if (!ws || !guids || !guids.length) return;
			const keys = guids.map((g) => ws + '_' + g);
			let cur = [];
			try { cur = JSON.parse(localStorage.getItem('folded_items') || '[]') || []; } catch (e) {}
			if (!Array.isArray(cur)) cur = [];
			for (const k of keys) { if (cur.indexOf(k) < 0) cur.push(k); }
			localStorage.setItem('folded_items', JSON.stringify(cur.slice(-100)));
			for (const lv of (u && u.listviews) || []) {
				if (lv && lv.fold_loaded_keys) for (const k of keys) lv.fold_loaded_keys.add(k);
			}
			/* nudge a re-layout so an already-rendered group actually closes */
			window.dispatchEvent(new Event('resize'));
		} catch (e) {}
	}

	/* State-driven arrival detection, independent of lineitem.moved/created
	 * actually firing (belt-and-braces — his v0.16.2 report says arrivals
	 * still stranded). Runs on the debounced refresh cycle: any ordered
	 * section whose CHILD LIST changed since last look gets every non-
	 * collector child scheduled for an arrival sweep. Sweeps are no-ops for
	 * lines already in place (that termination is the loop guard), so the
	 * cost of a changed section is bounded and a quiet section costs one
	 * string compare. Our own moves change the signature once more and the
	 * re-scan's sweeps all no-op. */
	arrivalScan() {
		if (!this.sectionSig) return;
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual || !rsRguid(st)) continue;
			const conf = this.effectiveOrderConf(st);
			if (!conf) continue;
			const kids = (st.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
			/* the signature must reach INSIDE the collectors: a task appended
			 * as a child of the (collapsed) Done heading changed no direct
			 * child of the section, so the old signature never fired and the
			 * task just stayed there (his report) */
			let sig = '';
			const queue = [];
			/* in HASHTAG mode the routing key is the line's slot tag, and a
			 * tag edit changes no child list — bake the tag into each line's
			 * signature entry so retagging fires the sweep (his report: a
			 * tagged task never moved; ev.segments proved to be another
			 * stale-types field that never arrives at runtime) */
			/* an EMPTY task is not filed (fileable), and typing its text changes no
			 * child list: mark it, so the scan fires once it has text (his report
			 * 2026-11-03: "Test" stayed outside Not Done) */
			const ent = (k) => k.guid + (this.fileable(k) ? '' : ':e') + (conf.m === 'h' ? ':' + (this.slotTagOf(k) || '') : '');
			for (const k of kids) {
				sig += ent(k) + ',';
				if (this.binKeyOf(k)) {
					for (const kk of (k.children || [])) {
						if (kk && !kk.is_trashed && !kk.is_deleted) { sig += ent(kk) + ','; queue.push(kk.guid); }
					}
				} else {
					queue.push(k.guid);
				}
			}
			if (this.sectionSig.get(g) === sig) continue;
			this.sectionSig.set(g, sig);
			for (const q of queue) this.scheduleSweep(q, true);
			/* a shrunken signature can mean a deletion — let GC look */
			this.scheduleBinGC();
		}
	}

	/* arrivals skipped because the caret sat on them: retry once it has left */
	drainDeferredArrivals() {
		if (!this.deferredArrivals || !this.deferredArrivals.size) return;
		const sel = this.editorSelection();
		const cg = sel && sel.lineGuid;
		for (const g of [...this.deferredArrivals]) {
			if (g !== cg) {
				this.deferredArrivals.delete(g);
				this.scheduleSweep(g, true);
			}
		}
	}

	/* Collector rows: optically align the flag icon with the H5 text (his
	 * report: icons sat off the text line). The icon segment renders as
	 * span.lineitem-icon > span.ti (bundle-read). HARD-WON, keep both facts:
	 * (1) `vertical-align` on the glyph has ZERO effect in Thymer's line
	 * layout — proven over CDP 2026-08-08 by pixel-measuring screenshots at
	 * several offsets (identical ink rows every time), which is why three
	 * eyeballed/font-math attempts all "did nothing". Only `position:
	 * relative; top` moves it. (2) The calibrated value comes from that same
	 * ink measurement: the glyph sat exactly 2px high at 15.2px font, and
	 * `top: 0.13em` (= 2px there, scales with the heading size) zeroed the
	 * icon-vs-text ink centres to the pixel. Guid-keyed rules in a plugin-
	 * owned stylesheet — never a touched line. */
	// ---- progress bars --------------------------------------------------------
	/* A heading can carry a progress bar for the tasks beneath it (his ask
	 * 2026-08-10). Opt-in per section via `rs_prog` meta on the heading, or
	 * globally via rs_prefs.progress; an explicit '' tombstone beats the
	 * global switch, exactly like rs_order. Session cache for the documented
	 * transient props loss on the writing client. */
	progConfOf(st) {
		const raw = st && st.props && st.props.rs_prog;
		if (raw === undefined || raw === null) {
			return st && st.guid && this.progKnown && this.progKnown.has(st.guid) ? this.progKnown.get(st.guid) : undefined;
		}
		const on = raw === '1' || raw === 1 || raw === true;
		if (st.guid && this.progKnown) this.progKnown.set(st.guid, on);
		return on;
	}

	/* A bar can sit on a HEADING or on a TASK that has children (his 2026-08-10
	 * refinement: a sub-task list gets its own bar and the parent then rolls it
	 * up). Our own collector roofs never qualify. The global switch only ever
	 * lights up HEADINGS — a bar on every parent task would be noise, so task
	 * bars stay explicit opt-in. */
	canHaveProgress(st) {
		if (!st || st.is_trashed || st.is_deleted || st.is_virtual) return false;
		if (st.type === 'heading') return !this.binKeyOf(st);
		return st.type === 'task' && !!(st.children || []).length;
	}

	effectiveProgress(st) {
		if (!this.canHaveProgress(st)) return false;
		const explicit = this.progConfOf(st);
		if (explicit !== undefined) return explicit;
		return st.type === 'heading' ? !!this.progressGlobal : !!this.progressTodos;
	}

	/* DIRECT children only (his 2026-08-10 correction) — a nested checklist
	 * is its own business and must not inflate the parent. The exception is a
	 * child that carries its OWN bar: that one is a declared group, so its
	 * numbers accumulate upward. Our collector roofs always fold in, since
	 * they hold the section's own tasks, just re-filed. Status is
	 * read from `props.done`, the completion_state number — VERIFIED live
	 * 2026-08-10: 0 none, 1 started, 2 blocked, 3 billable, 4 important,
	 * 5 discuss, 6 alert, 7 starred, 8 done, 9 canceled. (The v1.4.1 note
	 * that props.done "reads 0 in practice" was about the writing client's
	 * transient props loss, not about the field being wrong; a stale count
	 * self-heals on the next refresh, which is why a bar may read one behind
	 * for a moment but never stays wrong.) Canceled counts as RESOLVED, so a
	 * section of nothing-left-to-do reaches 100% — flagged to him. */
	countSection(st, depth) {
		let total = 0; let done = 0;
		for (const k of ((st && st.children) || [])) {
			if (!k || k.is_trashed || k.is_deleted || k.is_virtual) continue;
			if (k.type === 'task') {
				total++;
				const d = k.props && k.props.done;
				if (d === 8 || d === 9) done++;
			}
			/* a child that carries its OWN bar is a group: roll its numbers up
			 * into this one. Without a bar of its own its subtree stays its own
			 * business, so a plain nested checklist does not inflate the parent. */
			if ((depth || 0) < 12 && this.effectiveProgress(k)) {
				const sub = this.countSection(k, (depth || 0) + 1);
				total += sub.total; done += sub.done;
			}
		}
		/* our own collector roofs are not groups the user made — their tasks
		 * belong to the section, so always fold them in */
		for (const k of ((st && st.children) || [])) {
			if (!k || k.is_trashed || k.is_deleted || k.is_virtual) continue;
			if (k.type === 'heading' && this.binKeyOf(k) && (depth || 0) < 12) {
				const sub = this.countSection(k, (depth || 0) + 1);
				total += sub.total; done += sub.done;
			}
		}
		return { total, done };
	}

	/* THE COUNTS HAVE TO OUTLIVE A RELOAD.
	 * A bar belongs to a LINE, but it can only be COMPUTED from that line's
	 * children — and children live in `g_universe.itemsByGuid`, which holds
	 * LOADED PAGES ONLY. Every other surface (live search hit, transclusion,
	 * Tasks-view row) renders a line whose home page is usually shut, so right
	 * after a reload there is nothing to count and the bar is simply absent
	 * there. That is exactly what Parham reported on 2026-08-10, and it is why
	 * the first verification round "passed": the test page had been opened
	 * first, which loaded it. Verified with the page shut — itemsByGuid empty,
	 * zero rules emitted.
	 * So the last known count for every barred line is kept in localStorage and
	 * used whenever the line itself is not loaded. It is a DISPLAY cache, never
	 * an input to anything: a loaded page always wins and immediately refreshes
	 * the entry, and a line that no longer qualifies has its entry retired the
	 * next time its page is open. Per client on purpose — offsets and fold
	 * state already are, and a count is cheap to re-derive. */
	loadProgCache() {
		this.progRemembered = new Map();
		try {
			const raw = JSON.parse(localStorage.getItem('rs_progcache') || '{}');
			for (const g in raw) {
				const v = raw[g];
				if (v && typeof v.l === 'string' && typeof v.p === 'number') this.progRemembered.set(g, { pct: v.p, label: v.l });
			}
		} catch (e) {}
	}

	saveProgCache() {
		if (!this.progRemembered) return;
		const out = {};
		/* bounded: a workspace has few barred lines, but never let a stale
		 * cache grow without limit */
		let n = 0;
		for (const [g, c] of this.progRemembered) {
			if (n++ >= 500) break;
			out[g] = { p: c.pct, l: c.label };
		}
		const s = JSON.stringify(out);
		if (s === this.progCacheRaw) return; /* nothing changed: no write */
		this.progCacheRaw = s;
		try { localStorage.setItem('rs_progcache', s); } catch (e) {}
	}

	progRemember(counts) {
		if (!this.progRemembered) this.loadProgCache();
		for (const [g, c] of counts) {
			const old = this.progRemembered.get(g);
			if (!old || old.pct !== c.pct || old.label !== c.label) this.progRemembered.set(g, { pct: c.pct, label: c.label });
		}
		this.saveProgCache();
	}

	progForget(g) {
		if (!this.progRemembered) return;
		if (this.progRemembered.delete(g)) this.saveProgCache();
	}

	/* THE SUB-TASK GLYPH.
	 * A todo that lives UNDER another todo reads fine on its own page, where
	 * the indentation says so. Seen in a live search or the Tasks view it
	 * arrives naked, and you cannot tell it is one step of something bigger
	 * (his ask, 2026-08-10). So those surfaces get a small tree glyph in front
	 * of the text. Deliberately NOT shown in the document: the indentation
	 * already carries it there, and a glyph on every nested todo would be
	 * noise (his call).
	 * Same discipline as everything else here: a guid-keyed stylesheet, never
	 * a node in a line. Persisted like the bar counts, because the answer
	 * needs the line's PARENT and a foreign surface rarely has the page
	 * loaded. Only the TRUE answers are stored, which keeps the cache small;
	 * the false ones are re-derived per session by the same backfill pass. */
	loadSubCache() {
		this.subKnown = new Map();      /* session: guid → bool, both answers */
		this.subRemembered = new Set(); /* persisted: guids that ARE sub-tasks */
		try {
			const raw = JSON.parse(localStorage.getItem('rs_subcache') || '[]');
			if (Array.isArray(raw)) for (const g of raw) if (typeof g === 'string') this.subRemembered.add(g);
		} catch (e) {}
	}

	saveSubCache() {
		if (!this.subRemembered) return;
		const out = [];
		for (const g of this.subRemembered) { if (out.length >= 500) break; out.push(g); }
		const s = JSON.stringify(out);
		if (s === this.subCacheRaw) return;
		this.subCacheRaw = s;
		try { localStorage.setItem('rs_subcache', s); } catch (e) {}
	}

	subRemember(g, isSub) {
		if (!this.subKnown) this.loadSubCache();
		const before = this.subKnown.get(g);
		if (before === isSub) return;
		this.subKnown.set(g, isSub);
		if (isSub) this.subRemembered.add(g); else this.subRemembered.delete(g);
		this.saveSubCache();
	}

	isSubtask(g) {
		if (this.subKnown && this.subKnown.has(g)) return this.subKnown.get(g);
		return !!(this.subRemembered && this.subRemembered.has(g));
	}

	/* BACKFILL: count a line whose page nobody has opened.
	 * The remembered cache only knows lines this device has already counted,
	 * which is fine for a bar switched on by hand (you were on the page) but
	 * useless for the GLOBAL switches, where every todo with sub-tasks in the
	 * workspace is supposed to have one. His report: a query block full of
	 * tasks that plainly have children, none of them barred, because their
	 * pages were closed (it looked like the blocked status was to blame; it
	 * was not).
	 * So: for every line rendered on a foreign surface that we hold no count
	 * for, load ITS page through the SDK and count it there. `rec.getLineItems`
	 * fetches a closed page, and the flat list carries parents on the raw row
	 * (`_getItem().pguid`), so the counting rule is reproduced against
	 * PluginLineItems. Bounded hard: at most a handful per cycle, one attempt
	 * per guid per session, and pages deduped within a run. */
	/* Either global switch changes who QUALIFIES for a bar, so every earlier
	 * "nothing to count here" verdict is stale. Forget what we tried and let
	 * the next refresh queue it all up again. */
	progRecheck() {
		this.progTried = null;
		this.progQueue = null;
	}

	progBackfill(wanted) {
		if (!this.progTried) this.progTried = new Set();
		if (!this.progQueue) this.progQueue = [];
		for (const g of wanted) {
			if (!g || this.progTried.has(g)) continue;
			this.progTried.add(g);
			this.progQueue.push(g);
		}
		/* DRAIN ON OUR OWN CLOCK, not on the refresh cycle. A journal of query
		 * results is 150+ rows, and a batch-per-refresh only advances when
		 * something mutates the DOM, so the rows further down never got their
		 * turn (measured: 6 of 149 barred, with his own examples among the
		 * missing). Small batches, chained, until the queue is empty. */
		if (!this.progDraining) this.progDrain();
	}

	async progDrain() {
		this.progDraining = true;
		try {
			while (!this.dead && this.progQueue && this.progQueue.length) {
				await this.progBackfillRun(this.progQueue.splice(0, 8));
				await new Promise((r) => setTimeout(r, 120));
			}
		} catch (e) {}
		this.progDraining = false;
	}

	async progBackfillRun(guids) {
		const pages = new Map();
		let changed = false;
		for (const g of guids) {
			if (this.dead) return;
			const by = (window.g_universe && window.g_universe.itemsByGuid) || {};
			const st = by[g];
			/* a rendered foreign row means the REAL line is in the universe (the
			 * search loaded it) even though its siblings and children are not —
			 * so its rguid is the way to its page */
			const pageGuid = st && rsRguid(st);
			if (!pageGuid) continue;
			if (!pages.has(pageGuid)) pages.set(pageGuid, await this.pageLines(pageGuid).catch(() => null));
			const pl = pages.get(pageGuid);
			if (!pl || !pl.byG.has(g)) continue;
			/* the same page fetch answers the sub-task question, so ask it here
			 * — and ask it BEFORE the count, because a plain sub-task has no
			 * children and would otherwise be skipped by the `continue` below */
			this.subFromLineItems(pl, g);
			const c = this.countFromLineItems(pl, g);
			if (!c) continue;
			const old = this.progRemembered && this.progRemembered.get(g);
			if (!old || old.pct !== c.pct || old.label !== c.label) {
				if (!this.progRemembered) this.loadProgCache();
				this.progRemembered.set(g, c);
				changed = true;
			}
		}
		if (changed && !this.dead) { this.saveProgCache(); this.refreshProgressStyle(); }
	}

	/* Is `guid` a child of a TASK, answered from a fetched page. The raw row
	 * carries the parent guid (`pguid`) and the real type — `getType()` comes
	 * back empty on these handles, which is the trap documented in
	 * countFromLineItems. */
	subFromLineItems(pl, guid) {
		const rawOf = (x) => { try { return x._getItem ? x._getItem() : null; } catch (e) { return null; } };
		const me = pl.byG.get(guid);
		const raw = me && rawOf(me);
		if (!raw || raw.type !== 'task') return;
		const parent = raw.pguid && pl.byG.get(raw.pguid);
		const praw = parent && rawOf(parent);
		this.subRemember(guid, !!(praw && praw.type === 'task'));
	}

	/* countSection's rule, reproduced against PluginLineItems for a page that
	 * is not in the universe. Returns null when the line should carry no bar. */
	countFromLineItems(pl, guid) {
		const rawOf = (x) => { try { return x._getItem ? x._getItem() : null; } catch (e) { return null; } };
		const kidsOf = new Map();
		for (const x of pl.all) {
			const raw = rawOf(x);
			if (!raw || rsGone(raw)) continue;
			const p = raw.pguid;
			if (!p) continue;
			if (!kidsOf.has(p)) kidsOf.set(p, []);
			kidsOf.get(p).push(x);
		}
		/* getType() comes back EMPTY on handles from getLineItems (measured
		 * 2026-08-10 — it silently made every child count as a non-task, so
		 * every backfilled count was 0 and no bar was ever produced). The raw
		 * row carries the real type. */
		const typeOf = (x) => {
			const raw = rawOf(x);
			if (raw && typeof raw.type === 'string' && raw.type) return raw.type;
			try { return x.getType ? x.getType() : ''; } catch (e) { return ''; }
		};
		const barOn = (x) => {
			const raw = rawOf(x);
			const v = raw && raw.mp && raw.mp.rs_prog;
			if (v === '1' || v === 1 || v === true) return true;
			if (v === '' || v === 0 || v === false) return false;
			if (!(kidsOf.get(x.guid) || []).length) return false;
			return typeOf(x) === 'heading' ? !!this.progressGlobal : (typeOf(x) === 'task' ? !!this.progressTodos : false);
		};
		const walk = (g, depth) => {
			let total = 0; let done = 0;
			for (const k of (kidsOf.get(g) || [])) {
				if (typeOf(k) === 'task') {
					total++;
					let s = null;
					try { s = k.getTaskStatus ? k.getTaskStatus() : null; } catch (e) {}
					if (s === 'done' || s === 'canceled') done++;
				}
				if (depth < 12 && barOn(k)) {
					const sub = walk(k.guid, depth + 1);
					total += sub.total; done += sub.done;
				}
			}
			return { total, done };
		};
		const me = pl.byG.get(guid);
		if (!me || !barOn(me)) return null;
		const { total, done } = walk(guid, 0);
		if (!total) return null;
		return { pct: Math.round((done / total) * 100), label: done + '/' + total };
	}

	/* One stylesheet, guid-keyed, no nodes in lines (golden rule 2). The
	 * heading row is in NORMAL FLOW — measured live 2026-08-10: padding on it
	 * pushes the following rows down by exactly that much — so the bar gets
	 * its own strip under the title instead of overlapping the first task. */
	refreshProgressStyle() {
		if (!this.progStyle) return;
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const rows = [];
		const counts = new Map(); /* real guid → the numbers, reused by every other surface */
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual) continue;
			/* Is this todo a SUB-task? Free to answer here for anything loaded.
			 * `parent_unknown` is the tell that the tree was never fetched (the
			 * normal state for a line pulled in by a search), and in that case
			 * `parent` is meaningless — the backfill answers those instead. */
			if (st.type === 'task' && !st.parent_unknown && st.parent) {
				this.subRemember(g, st.parent.type === 'task');
			}
			/* headings AND parent tasks; collector roofs are excluded inside
			 * canHaveProgress (caught live: the Done roof sprouted its own
			 * "2 / 2" bar right under the section's real one) */
			if (!this.effectiveProgress(st)) continue;
			const { total, done } = this.countSection(st, 0);
			if (!total) continue; /* a heading with no tasks shows nothing */
			/* INDENT: every row starts at the same x and carries its nesting
			 * inside (measured live — a level-1 task's text sits +55px, a
			 * level-2 one +85px), so a bar at a fixed left would run out to
			 * the far margin under a sub-task. His report. Measure the line's
			 * own text start and put the bar there; rows that are not
			 * currently rendered keep the last known offset. */
			let off = this.progOffsets && this.progOffsets.has(g) ? this.progOffsets.get(g) : 0;
			const el = document.querySelector('.listitem[data-guid="' + g + '"]');
			/* Anchor on the line's OWN INDENT GUIDE — the vertical rule that
			 * drops from it to its children. A heading's guide happens to sit
			 * at its text (both +2), which is why the heading looked right
			 * while a task's bar floated 19px off its guide (+57 vs +38): his
			 * "line-progressbaren är inte alignad". Same axis for both now.
			 * The guide is clipped behind the bar strip below, so nothing
			 * crosses. Falls back to the text when a row has no guide. */
			const tx = el && (el.querySelector('.listitem-indentline') || el.querySelector('span.lineitem-text, .line-div'));
			if (el && tx) {
				const d = Math.round(tx.getBoundingClientRect().left - el.getBoundingClientRect().left);
				if (d >= 0 && d < 600) { off = d; if (this.progOffsets) this.progOffsets.set(g, d); }
			}
			counts.set(g, { pct: Math.round((done / total) * 100), label: done + '/' + total });
			rows.push({ sel: '.listitem[data-guid="' + g + '"]', pct: Math.round((done / total) * 100), label: done + '/' + total, off: off });
		}
		/* Remember every count across reloads — see progRemember — and retire
		 * an entry whose line has STOPPED qualifying (bar switched off, last
		 * task gone). ONLY on positive evidence: children load lazily, so an
		 * empty `children` array means either "no sub-tasks" or "this page
		 * isn't loaded yet", and retiring on the second would wipe the very
		 * entry the other surfaces are painting from. So a line is only
		 * forgotten while its children are demonstrably present. */
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_virtual || counts.has(g)) continue;
			if (!this.progRemembered || !this.progRemembered.has(g)) continue;
			if (!((st.children || []).length)) continue;
			if (!this.effectiveProgress(st) || !this.countSection(st, 0).total) this.progForget(g);
		}
		this.progRemember(counts);
		/* the lines that actually DREW a bar this pass — the ⋯ chip follows
		 * this set, so a bar always has a menu behind it (see chipWanted) */
		const litWas = this.progLit;
		this.progLit = new Set(counts.keys());
		/* Which lines we claim a chip on therefore just changed, and this is the
		 * one input to chipWanted that no user action of ours announces (a bar
		 * can be lit by the global switch, or by a page loading and revealing
		 * sub-tasks). Poke ONLY when the set actually moved: this runs on a
		 * 300ms cycle, and poking every time would put the whole-workspace
		 * sweep back on a timer, which is exactly what the extraction removed. */
		if (!litWas || litWas.size !== this.progLit.size || [...this.progLit].some((g) => !litWas.has(g))) {
			try { rsVoPoke(); } catch (e) {}
		}
		/* THE SAME BAR ON EVERY OTHER SURFACE THAT RENDERS THE LINE.
		 * A live-search hit and a transclusion draw the line under a DIFFERENT
		 * data-guid, so a stylesheet keyed on the real guid misses them (his
		 * report: the bar was on the page but not on the search row). Both are
		 * reached exactly like the repeat glyph: embeds through itemsByGuid,
		 * virtual rows through each listview's containers[].items_by_guid,
		 * mapping props.itemref back to the real line. Search rows fold open
		 * (Reference Extravaganza), so the children ARE visible there and a
		 * bar means the same thing it does in the document — his correction.
		 * Each surface measures its OWN offset: a search row has no indent
		 * guide, so it falls back to the text span. */
		/* countOf: the live count when the line's page is open, otherwise the
		 * remembered one. THIS is what makes the other surfaces work at all
		 * after a reload (his report, 2026-08-10): a search hit or a Tasks-view
		 * row shows a line whose HOME PAGE is closed, and a closed page is not
		 * in itemsByGuid — so there was nothing to count and no rule was ever
		 * emitted. Reproduced with the page shut: itemsByGuid empty, zero rules. */
		const countOf = (g) => counts.get(g) || (this.progRemembered && this.progRemembered.get(g)) || null;
		/* targets rendered on a foreign surface that we hold NO count for: their
		 * page is closed, so they get counted through the SDK — see progBackfill */
		const unknown = new Set();
		const alias = [];
		/* EVERY foreign row and what it points at, whether or not the target
		 * has a bar. `alias` is only the barred subset; the sub-task glyph
		 * needs all of them, because a plain sub-task has no children and so
		 * never has a count. That mismatch is exactly why the glyph drew
		 * nothing on the first attempt. */
		const foreign = [];
		const noteForeign = (dg, ref) => {
			foreign.push([dg, ref]);
			if (countOf(ref)) alias.push([dg, ref]); else unknown.add(ref);
		};
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted) continue;
			const ref = st.props && st.props.itemref;
			if (ref) noteForeign(g, ref);
		}
		try {
			for (const lv of (window.g_universe && window.g_universe.listviews) || []) {
				const containers = lv.containers || (lv.container ? [lv.container] : []);
				for (const cont of containers) {
					const map = cont.items_by_guid || {};
					for (const vg in map) {
						const st = map[vg] && map[vg].state;
						const ref = st && st.props && st.props.itemref;
						if (ref) noteForeign(vg, ref);
					}
				}
			}
		} catch (e) {}
		/* …AND THE SAME THING READ OFF THE DOM, because the two routes above
		 * both go through `g_universe`, and g_universe is NULL until the user
		 * first clicks into an editor (measured 2026-08-10: null right after
		 * every app start, an object the moment a listview is touched, and
		 * non-null from then on). Reload and merely LOOK at a journal full of
		 * live-search rows and there is no universe to enumerate, so no search
		 * row could ever be found — the other half of his report.
		 * Every rendered search row carries its target on its own "open" chip
		 * (`line-button.lineitem-lineref[data-guid]`, the LAST one — an inline
		 * page reference inside the text renders one too, earlier in the row),
		 * so the DOM alone is enough. Guarded three ways so a prose line that
		 * merely MENTIONS a barred line never sprouts its progress: the row
		 * must be a reference/virtual row and the target must differ from it,
		 * so a prose line that merely MENTIONS another line never inherits its
		 * decoration. */
		const seenForeign = new Set(foreign.map((a) => a[0]));
		try {
			for (const el of document.querySelectorAll('.listitem.listitem-virtual[data-guid], .listitem.listitem-ref[data-guid]')) {
				const dg = el.getAttribute('data-guid');
				if (!dg || seenForeign.has(dg) || counts.has(dg)) continue;
				const chips = el.querySelectorAll('line-button.lineitem-lineref[data-guid]');
				const ref = chips.length ? chips[chips.length - 1].getAttribute('data-guid') : null;
				if (!ref || ref === dg) continue;
				seenForeign.add(dg);
				noteForeign(dg, ref);
			}
		} catch (e) {}
		/* the Tasks view names its lines directly, so an unbarred row there is
		 * another line whose page is shut */
		try {
			for (const el of document.querySelectorAll('.tasks-view-row[data-guid]')) {
				const g = el.getAttribute('data-guid');
				if (g && !countOf(g)) unknown.add(g);
			}
		} catch (e) {}
		if (unknown.size) this.progBackfill(unknown);
		for (const [dg, ref] of alias) {
			const c2 = countOf(ref);
			let off = this.progOffsets && this.progOffsets.has(dg) ? this.progOffsets.get(dg) : 0;
			const el = document.querySelector('.listitem[data-guid="' + dg + '"]');
			const tx = el && (el.querySelector('.listitem-indentline') || el.querySelector('span.lineitem-text, .line-div'));
			if (el && tx) {
				const d = Math.round(tx.getBoundingClientRect().left - el.getBoundingClientRect().left);
				if (d >= 0 && d < 600) { off = d; if (this.progOffsets) this.progOffsets.set(dg, d); }
			}
			rows.push({ sel: '.listitem[data-guid="' + dg + '"]', pct: c2.pct, label: c2.label, off: off });
		}
		/* THYMER'S TASKS VIEW renders the same line as `.tasks-view-row` with
		 * the REAL guid on it, so it needs its own selector (measured live:
		 * normal flow like the document, title cell at +48, no indent guide,
		 * and the row is position:static — hence the explicit relative below,
		 * or the absolutely positioned bar would escape to the list). */
		const tvRows = [];
		/* the live counts PLUS every remembered one, so a Tasks-view row whose
		 * page is closed still gets its rule */
		const tvGuids = new Set(counts.keys());
		if (this.progRemembered) for (const g of this.progRemembered.keys()) tvGuids.add(g);
		for (const g of tvGuids) {
			const c3 = countOf(g);
			if (!c3) continue;
			/* Emit for EVERY counted line, whether or not a Tasks-view row is
			 * on screen right now. The rule is inert without a matching row,
			 * and skipping absent rows is what made the bar VANISH there and
			 * never come back (his report): the document rules are derived
			 * from state and survive, but a DOM-derived rule is dropped by any
			 * refresh that happens while the row is unrendered, and nothing
			 * re-triggers when it returns. Same reason the offset is cached. */
			const el = document.querySelector('.tasks-view-row[data-guid="' + g + '"]');
			const key = 'tv:' + g;
			let off = this.progOffsets && this.progOffsets.has(key) ? this.progOffsets.get(key) : 54;
			const tx = el && el.querySelector('.tasks-view-title, .tasks-view-title-cell');
			if (tx) {
				const d = Math.round(tx.getBoundingClientRect().left - el.getBoundingClientRect().left);
				if (d >= 0 && d < 600) { off = d; if (this.progOffsets) this.progOffsets.set(key, d); }
			}
			tvRows.push({ sel: '.tasks-view-row[data-guid="' + g + '"]', pct: c3.pct, label: c3.label, off: off });
		}
		/* the sub-task glyph, its own sheet: it changes far less often than the
		 * counts do, and it must NOT fight the bar for pseudo-elements. The bar
		 * owns ::before and ::after on `.listitem[data-guid]` and on
		 * `.tasks-view-row[data-guid]`, and a sub-task can carry a bar of its
		 * own, so the glyph hangs on an element INSIDE the row instead. */
		if (this.subStyle) {
			const subSel = [];
			for (const [dg, ref] of foreign) {
				if (this.isSubtask(ref)) subSel.push('.listitem[data-guid="' + dg + '"] .line-div::before');
			}
			/* Tasks-view rows are emitted unconditionally for every known
			 * sub-task, same reasoning as the bar: a DOM-conditional rule is
			 * dropped by any refresh that runs while the row is off screen and
			 * never comes back. */
			const seenTv = new Set();
			if (this.subRemembered) for (const g of this.subRemembered) seenTv.add(g);
			if (this.subKnown) for (const [g, v] of this.subKnown) { if (v) seenTv.add(g); else seenTv.delete(g); }
			for (const g of seenTv) subSel.push('.tasks-view-row[data-guid="' + g + '"] .tasks-view-title::before');
			const subIcon = rsIconContent('ti-list-tree');
			const subCss = subSel.length && subIcon
				? subSel.join(',') + '{font-family:\'tabler-icons\';content:' + subIcon + ';margin-right:5px;'
					+ 'font-size:.8em;opacity:.4;position:relative;top:.06em;pointer-events:none}\n'
				: '';
			if (this.subStyle.textContent !== subCss) this.subStyle.textContent = subCss;
		}
		let css = '';
		if (tvRows.length) {
			/* a Tasks-view row stacks title over location, so the same 15px
			 * strip put the bar a whole line away from the title (his "för
			 * långt off"). MEASURED 2026-08-10 on a real row: content box 50px
			 * (location text ends at 40, the title cell's own padding runs to
			 * 49), and a 10px strip with the bar 3px off the bottom left a
			 * 12px gap under the location line — still too far (his second
			 * report, with a screenshot). The bar now sits INSIDE the title
			 * cell's own bottom padding: a 7px strip with the bar 5px up puts
			 * its top at 47, i.e. 7px under the location text, and the label
			 * is centred on it (bottom 2 + 11px tall → centre 49.5, same as
			 * the bar's). Row 57px instead of 60. 4px was tried first and came
			 * back "one step too close" — 7 is the landing point between that
			 * and the original 12. */
			css += tvRows.map((r) => r.sel).join(',') + '{position:relative;padding-bottom:7px}\n'
				+ tvRows.map((r) => r.sel + '::before').join(',')
				+ '{content:"";position:absolute;bottom:5px;width:200px;height:5px;border-radius:3px;pointer-events:none}\n'
				+ tvRows.map((r) => r.sel + '::after').join(',')
				+ '{position:absolute;bottom:2px;height:11px;line-height:11px;letter-spacing:-.04em;font-size:var(--text-size-smaller,11px);opacity:.45;pointer-events:none;font-weight:400}\n';
			for (const r of tvRows) {
				css += r.sel + '::before{left:' + (r.off + 2) + 'px;background:linear-gradient(to right,'
					+ 'var(--rs-prog-fill) 0 ' + r.pct + '%,'
					+ 'var(--rs-prog-track) ' + r.pct + '% 100%)}\n'
					+ r.sel + '::after{left:' + (r.off + 208) + 'px;content:"' + r.label + '"}\n';
			}
		}
		if (rows.length) {
			/* shape shared by all of them — ::before/::after appended to EVERY
			 * selector, never to the joined string (the v0.9.5 trap) */
			css += rows.map((r) => r.sel).join(',') + '{padding-bottom:15px}\n'
				/* the indent guide starts right under the line's text and would
				 * run straight through the bar strip (his screenshots: on the
				 * heading, whose guide shares the bar's x). Clip its top 15px —
				 * exactly the strip we added — so the guide resumes BELOW the
				 * bar. clip-path hides without moving it, so the guide's own
				 * length stays whatever the editor computed, however many
				 * children it spans. */
				+ rows.map((r) => r.sel + ' .listitem-indentline').join(',')
				+ '{clip-path:inset(21px 0 0 0)}\n'
				+ rows.map((r) => r.sel + '::before').join(',')
				+ '{content:"";position:absolute;bottom:5px;width:200px;height:5px;border-radius:3px;pointer-events:none}\n'
				+ rows.map((r) => r.sel + '::after').join(',')
				+ '{position:absolute;bottom:0;height:15px;line-height:15px;letter-spacing:-.04em;font-size:var(--text-size-smaller,11px);opacity:.45;pointer-events:none;font-weight:400}\n';
			for (const r of rows) {
				css += r.sel + '::before{left:' + (r.off + 2) + 'px;background:linear-gradient(to right,'
					+ 'var(--rs-prog-fill) 0 ' + r.pct + '%,'
					+ 'var(--rs-prog-track) ' + r.pct + '% 100%)}\n'
					+ r.sel + '::after{left:' + (r.off + 208) + 'px;content:"' + r.label + '"}\n';
			}
		}
		if (this.progStyle.textContent !== css) this.progStyle.textContent = css;
	}

	/* Turn the bar on/off for one heading. Meta write only — no line content
	 * is touched — then repaint. '' is the explicit-off tombstone so the
	 * global switch cannot switch it back on. */
	async setProgress(headSt, headLi, on) {
		if (this.progKnown) this.progKnown.set(headSt.guid, !!on);
		try { await headLi.setMetaProperty('rs_prog', on ? '1' : ''); } catch (e) {}
		this.refreshProgressStyle();
	}

	refreshBinStyle() {
		if (!this.binStyle) return;
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const sels = [];
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual) continue;
			if (this.binKeyOf(st)) sels.push('.listitem[data-guid="' + g + '"] span.lineitem-icon .ti');
		}
		const css = sels.length
			? sels.join(',\n') + ' { position: relative; top: 0.13em; line-height: 1; }'
			: '';
		if (this.binStyle.textContent !== css) this.binStyle.textContent = css;
	}

	/* Re-label loaded collectors whose def changed (the Tasks→Todo rename,
	 * slot renames): one segment write per stale roof, skipping the caret's
	 * line. placeInBin's migrate branch does the same lazily on filing; this
	 * catches roofs that would otherwise sit stale until touched. */
	async relabelBins() {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const sel = this.editorSelection();
		const caretGuid = sel && sel.lineGuid;
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual || !rsRguid(st) || g === caretGuid) continue;
			const key = this.binKeyOf(st);
			if (!key) continue;
			const def = this.binDef(key);
			if (!def) continue;
			const ts = st.text_segments || [];
			if (String(ts[1]) === def.icon && String(ts[3] || '').trim() === def.label) continue;
			const pl = await this.pageLines(rsRguid(st));
			const li = pl && pl.byG.get(g);
			if (li) { try { await li.setSegments([{ type: 'icon', text: def.icon }, { type: 'text', text: ' ' + def.label }]); } catch (e) {} }
		}
	}

	/* onLoad pass: every loaded Done collector starts the session collapsed. */
	collapseDoneBins() {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const guids = [];
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual) continue;
			if (this.binKeyOf(st) === 'done') guids.push(g);
		}
		if (guids.length) this.foldLines(guids);
	}

	/* One-shot onLoad migration: collectors created before v0.16.0 are plain
	 * text lines; the H5 look requires the 'heading' TYPE, and there is no
	 * type-change API (setHeadingSize refuses non-headings — bundle-verified),
	 * so each one is REBORN: new heading line right after it, children moved
	 * over (reverse order + fresh handles per move, the playbook's rules),
	 * old line deleted. Skipped while the caret sits inside the collector's
	 * subtree — never SDK-write what is being edited; it upgrades on the next
	 * load instead. Only reaches LOADED pages; far-away sections upgrade when
	 * their page next loads with a session in it. */
	async upgradeBins() {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const sel = this.editorSelection();
		const caretGuid = sel && sel.lineGuid;
		const targets = [];
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || st.is_virtual || !rsRguid(st)) continue;
			if (st.type === 'heading') continue;
			const key = this.binKeyOf(st);
			if (key) targets.push({ guid: g, key });
		}
		for (const tg of targets) {
			const st = byGuid[tg.guid];
			if (!st || !st.parent || !st.parent.guid) continue;
			if (caretGuid && (tg.guid === caretGuid
				|| (st.children || []).some((k) => k && k.guid === caretGuid))) continue;
			const bin = this.binDef(tg.key);
			if (!bin) continue;
			const pl = await this.pageLines(rsRguid(st));
			if (!pl) continue;
			let all = await pl.rec.getLineItems(false).catch(() => null);
			if (!all) continue;
			const oldLi = all.find((x) => x.guid === tg.guid);
			const headLi = all.find((x) => x.guid === st.parent.guid);
			if (!oldLi || !headLi) continue;
			let nu = null;
			try {
				nu = await pl.rec.createLineItem(headLi, oldLi, 'heading');
				await nu.setMetaProperty('rs_sweep_bin', tg.key);
				try { await nu.setHeadingSize(5); } catch (e2) {}
				await nu.setSegments([{ type: 'icon', text: bin.icon }, { type: 'text', text: ' ' + bin.label }]);
			} catch (e) { continue; }
			if (!nu || !nu.guid) continue;
			if (this.binKnown) this.binKnown.set(nu.guid, tg.key);
			const kids = (st.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
			for (let i = kids.length - 1; i >= 0; i--) {
				const a2 = await pl.rec.getLineItems(false).catch(() => null);
				if (!a2) break;
				const kli = a2.find((x) => x.guid === kids[i].guid);
				const nli = a2.find((x) => x.guid === nu.guid);
				if (kli && nli) await this.moveIndented(kli, nu.guid, null, this.indentGroups !== false ? 1 : 0, () => kli.move(nli, null));
			}
			const a3 = await pl.rec.getLineItems(false).catch(() => null);
			const ol = a3 && a3.find((x) => x.guid === tg.guid);
			if (ol) { try { await ol.delete(); } catch (e) {} }
			if (tg.key === 'done') this.foldLines([nu.guid]);
		}
	}

	/* The heading the caret's line belongs to (walking up through bins). */
	async currentHeading() {
		const line = this.editorSelection();
		if (!line || !line.lineGuid || !line.pageGuid) return null;
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const pl = await this.pageLines(line.pageGuid);
		if (!pl) return null;
		let cur = byGuid[line.lineGuid];
		while (cur && cur.guid) {
			const li = pl.byG.get(cur.guid);
			if (li) {
				let hs = 0;
				try { hs = await li.getHeadingSize(); } catch (e) {}
				if (hs) return { headSt: cur, headLi: li, pl };
			}
			cur = cur.parent;
		}
		return null;
	}

	/* Palette route to the bar, for headings that carry no ⋯ chip (the chip
	 * only appears on sections with an explicit ordering conf, so it cannot
	 * be the only way in). Acts on the caret's section, like the ordering
	 * commands. */
	async toggleProgress() {
		/* The caret's OWN line wins when it is a parent task: that is the only
		 * way to give a sub-checklist its own bar — and the section above it
		 * then accumulates those numbers. Otherwise act on the section's
		 * heading, like the ordering commands. */
		let st = null; let li = null;
		const sel = this.lineSelection();
		if (sel && sel.lineGuid && sel.pageGuid) {
			const cand = ((window.g_universe && window.g_universe.itemsByGuid) || {})[sel.lineGuid];
			if (cand && cand.type === 'task' && (cand.children || []).length) {
				const pl = await this.pageLines(sel.pageGuid);
				const cli = pl && pl.byG.get(sel.lineGuid);
				if (cli) { st = cand; li = cli; }
			}
		}
		if (!st) {
			const t = await this.currentHeading();
			if (!t) { this.toast('Put the caret under a heading, or on a task with sub-tasks.'); return; }
			st = t.headSt; li = t.headLi;
		}
		const on = !this.effectiveProgress(st);
		await this.setProgress(st, li, on);
		const { total, done } = this.countSection(st, 0);
		this.toast(on
			? (total ? 'Progress bar on · ' + done + '/' + total : 'Progress bar on — nothing to count yet')
			: 'Progress bar off');
	}

	/* The palette commands: presets on the caret's section. Toggling the same
	 * preset again turns ordering OFF and restores the flat list. */
	async toggleOrder(preset) {
		const t = await this.currentHeading();
		if (!t) { this.toast('Put the caret in a list under a heading first.'); return; }
		const cur = this.orderConfOf(t.headSt);
		const same = cur && cur.m === preset.m
			&& cur.k.length === preset.k.length && preset.k.every((k) => cur.k.indexOf(k) >= 0);
		const next = same ? null : preset;
		const name = preset.m === 's' ? 'Order by Status'
			: preset.m === 'h' ? 'Group by Hashtags'
				: (preset.k.length === 1 && preset.k[0] === 'done' ? 'Group Done Tasks' : 'Group by Status');
		this.toast(name + (next ? ': on for this section' : ': off — list restored'));
		await this.setOrderConf(t, next);
	}

	async setOrderConf(t, conf) {
		/* dropped collectors are computed from the bins actually PRESENT under
		 * the heading — never from a props read, which can be transiently
		 * empty on the writing client (the "Turn off left Done behind" bug) */
		const allowed = this.allowedBinKeys(conf);
		const present = (t.headSt.children || [])
			.filter((k) => k && !k.is_trashed && !k.is_deleted)
			.map((k) => this.binKeyOf(k))
			.filter((k, i, a) => k && a.indexOf(k) === i);
		const dropped = present.filter((k) => allowed.indexOf(k) < 0);
		/* '' as the off-tombstone, and NO abort on failure: setMetaProperty
		 * with null can throw, and the old catch{return} silently skipped the
		 * whole teardown — the real reason collectors kept surviving turn-off */
		try { await t.headLi.setMetaProperty('rs_order', conf ? JSON.stringify(conf) : ''); } catch (e) {}
		if (this.orderKnown) this.orderKnown.set(t.headSt.guid, conf || null);
		if (dropped.length) {
			await this.dissolveBins(t, dropped);
			/* the state tree lags the moves a beat; organizing against the
			 * stale children misses everything that just moved out */
			await new Promise((r) => setTimeout(r, 350));
		}
		if (conf) await this.organizeSection(t, conf);
		/* who may show a chip just changed — tell View Options to repaint now */
		try { rsVoPoke(); } catch (e) {}
	}

	/* Retroactive pass when a section opts in or its conf changes. Status
	 * comes straight off the STATE (props.done number map), so finding the
	 * candidates needs no per-line API calls. Group mode: every flagged task
	 * (and every task inside a bin) re-files itself via sweep(). Sort mode:
	 * one stable sort of the flat list by rank (reverse-prepend order), then
	 * done tasks file into the Done group when it is enabled. */
	async organizeSection(t, conf) {
		conf = conf || this.orderConfOf(t.headSt);
		if (!conf) return;
		const live = () => (t.headSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);

		/* statuses via the API, cached per pass — state.props.done reads 0 in
		 * practice, which silently no-opped the whole sort (his report) */
		const statusOf = async (guid) => {
			const li = t.pl.byG.get(guid);
			if (!li) return 'none';
			try { return (await li.getTaskStatus()) || 'none'; } catch (e) { return 'none'; }
		};

		if (conf.m === 's') {
			const tasks = live().filter((k) => !this.binKeyOf(k));
			const ranked = [];
			for (let i = 0; i < tasks.length; i++) {
				ranked.push({ k: tasks[i], i, r: this.rankOfStatus(await statusOf(tasks[i].guid)) });
			}
			ranked.sort((a, b) => a.r - b.r || a.i - b.i);
			const inOrder = ranked.every((x, i) => x.k.guid === tasks[i].guid);
			if (!inOrder) {
				for (let i = ranked.length - 1; i >= 0; i--) {
					/* fresh handles per move — stale ones no-op silently */
					const all = await t.pl.rec.getLineItems(false).catch(() => null);
					if (!all) break;
					const li = all.find((x) => x.guid === ranked[i].k.guid);
					const headLi = all.find((x) => x.guid === t.headSt.guid);
					if (li && headLi) await this.moveIndented(li, t.headSt.guid, null, this.oindOf(ranked[i].k.guid), () => li.move(headLi, null));
				}
			}
		}

		const queue = [];
		for (const k of live()) {
			if (this.binKeyOf(k)) {
				for (const kk of (k.children || [])) { if (kk && !kk.is_trashed && !kk.is_deleted) queue.push(kk.guid); }
			} else if (conf.m === 's') {
				/* the sort above already placed everything; only done/canceled
				 * still need FILING, and only when the Done group is on */
				if (conf.k.indexOf('done') >= 0) {
					const s = await statusOf(k.guid);
					if (s === 'done' || s === 'canceled') queue.push(k.guid);
				}
			} else if (conf.m === 'h') {
				queue.push(k.guid); /* every line: tag, Done or Tasks decides */
			} else {
				const s = await statusOf(k.guid);
				/* unflagged tasks queue too when the Tasks roof is active —
				 * they file under it like any other status files under its own */
				if (s !== 'none' || this.binForStatus(this.allowedBinKeys(conf), 'none')) queue.push(k.guid);
			}
		}
		for (const g of queue) { try { await this.sweep(g); } catch (e) {} }
		/* the Done roof's internal order (done top, canceled bottom) — after
		 * the moves above settle a beat */
		setTimeout(() => {
			if (this.dead) return;
			for (const k of live()) {
				if (this.binKeyOf(k) === 'done') this.tidyDoneBin(k.guid).catch(() => {});
			}
		}, 600);
		this.scheduleBinGC();
	}

	/* Move the named bins' tasks back out (reverse order preserves their
	 * order — the playbook's move() rule) and delete the bins.
	 *
	 * FRESH HANDLES BEFORE EVERY MUTATION. Proven live over CDP (2026-08-08):
	 * PluginLineItem handles from one getLineItems snapshot go STALE after the
	 * first mutation in the record — the next move() returns null and the next
	 * delete() returns false, silently. That single fact was the entire
	 * "turn-off dissolves only the topmost collector" saga; five recognition
	 * theories died before the data pointed here. */
	async freshLine(rec, guid) {
		try {
			const all = await rec.getLineItems(false);
			return all.find((x) => x.guid === guid) || null;
		} catch (e) { return null; }
	}

	async dissolveBins(t, keysToDrop) {
		const { headSt, pl } = t;
		for (const binSt of [...(headSt.children || [])].filter((k) => k && !k.is_trashed && !k.is_deleted && this.binKeyOf(k) && keysToDrop.indexOf(this.binKeyOf(k)) >= 0)) {
			const sibs = (headSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
			const firstBinAt = sibs.findIndex((k) => this.binKeyOf(k));
			const anchorGuid = firstBinAt > 0 ? sibs[firstBinAt - 1].guid : null;
			const binKids = (binSt.children || []).filter((k) => k && !k.is_trashed && !k.is_deleted);
			for (let i = binKids.length - 1; i >= 0; i--) {
				const all = await pl.rec.getLineItems(false).catch(() => null);
				if (!all) break;
				const kli = all.find((x) => x.guid === binKids[i].guid);
				const headLi = all.find((x) => x.guid === headSt.guid);
				const anchor = anchorGuid ? all.find((x) => x.guid === anchorGuid) : null;
				/* back into the section at the section's indent, which is the collector's own */
				if (kli && headLi) await this.moveIndented(kli, headSt.guid, anchorGuid, this.oindOf(binSt.guid), () => kli.move(headLi, anchor || null));
			}
			const binLi = await this.freshLine(pl.rec, binSt.guid);
			if (binLi) { try { await binLi.delete(); } catch (e) {} }
		}
	}

	// ---- the shared View Options menu: Supertask's provider -------------------
	/* The ⋯ chip, the menu surface and all the rendering belong to the View
	 * Options plugin, so several plugins can hang their own options off ONE menu
	 * on a line instead of each growing a chip of its own. What stays here is
	 * Supertask's PROVIDER, and that is the whole seam: we say WHEN the chip is
	 * wanted and WHAT rows we contribute, as plain data; View Options renders
	 * them and calls our onSelect back. It never learns what a row does.
	 *
	 * Everything that used to live here — the measured chip, the scroll rAF, the
	 * three liveness checks, the menu surface — is over there now, and until
	 * 2026-09-19 it was ALSO spliced into this file as a generated region. Do
	 * not re-grow a copy here; fix it in the View Options plugin. */
	voProvider() {
		let version = '';
		try { version = String((this.getConfiguration() || {}).version || ''); } catch (e) {}
		return {
			id: RS_VO_ID,
			version: version,
			order: 10,
			appliesTo: (ctx) => {
				try { return this.chipWanted(ctx.state, ctx.guid); } catch (e) { return false; }
			},
			/* OUR ROWS ARE OFFERED MORE WIDELY THAN OUR CHIP. `appliesTo` above
			 * is "this line warrants a chip because of me", and it is narrow on
			 * purpose. But since the shared chip now also appears on the HOVERED
			 * row, a heading that HAS todos and simply has not been ordered yet
			 * would open a menu with nothing of ours in it, and no way in to
			 * ordering or the bar. So the rows show wherever they would DO
			 * something: a heading or parent task with a todo somewhere beneath
			 * it. On a block of plain text they stay hidden (his call,
			 * 2026-08-13) — Description and the filter have nothing to do with
			 * tasks and should not drag our options along. */
			appliesToRow: (ctx) => {
				const st = ctx.state;
				try {
					if (this.chipWanted(st, ctx.guid)) return true;
					if (!st || st.is_trashed || st.is_deleted || st.is_virtual) return false;
					if (this.binKeyOf(st)) return false; /* our own collector roof */
					if (st.type !== 'heading' && st.type !== 'task') return false;
					return this.hasTodoUnder(st, 0);
				} catch (e) { return false; }
			},
			build: (ctx) => this.voBuild(ctx),
		};
	}

	/* A todo ANYWHERE below, not just among the direct children: "there is
	 * something here worth ordering" is a question about the whole section, and
	 * a heading whose todos sit one level down is the common shape. Depth-capped
	 * because nothing good comes of walking an unbounded tree on a hover. */
	hasTodoUnder(st, depth) {
		if (!st || (depth || 0) > 12) return false;
		for (const k of ((st.children) || [])) {
			if (!k || k.is_trashed || k.is_deleted) continue;
			if (k.type === 'task') return true;
			if (this.hasTodoUnder(k, (depth || 0) + 1)) return true;
		}
		return false;
	}

	/* TWO rows in the MAIN menu, because the main menu is where each plugin's
	 * features live (his rule, 2026-08-13):
	 *   "Progress bar"          a leaf toggle, accent when the bar is on
	 *   "Order/Group Section"   a submenu: the three modes, the rows the current
	 *                           mode owns, and Turn off ordering
	 * The submenu title itself goes accent when the section IS ordered or
	 * grouped, so the main menu tells you what is active without opening it.
	 * That reads EFFECTIVE ordering, not just an explicit conf: a section
	 * grouped by the global switch is visibly grouped, so it must say so.
	 *
	 * THE PENDING OVERLAY IS LOAD-BEARING. The module rebuilds this tree after
	 * every pick, which is how the menu stays open while several statuses are
	 * ticked — but the write behind a pick is async, so the rebuild happens
	 * while `props` still holds the OLD value and the row would not appear to
	 * toggle. The session caches cannot cover this on their own: `orderConfOf`
	 * and `progConfOf` OVERWRITE their cache from a successful props read, so
	 * an optimistic cache write is thrown away by the very next read. Hence
	 * `voPending`, a per-guid overlay that beats the props read and is dropped
	 * only once every write outstanding for that line has landed. This is what
	 * the old menu's local `conf` variable did, kept honest across repaints. */
	voBuild(ctx) {
		const st = ctx.state;
		if (!st) return [];
		const pend = (this.voPending && this.voPending.get(ctx.guid)) || null;
		/* THE EFFECTIVE conf, and `conf === null` MEANS NOTHING IS ACTIVE.
		 * Two things this gets right that the older read did not:
		 *   - Turning ordering off used to leave "Group by Status" lit. The
		 *     menu read a `{m:'g',k:[]}` fallback and lit the mode from it, so
		 *     the shape it would USE was indistinguishable from the mode it WAS
		 *     using (his report, 2026-08-13). The fallback now only supplies a
		 *     shape for building the rows; `conf` alone decides what is active.
		 *   - Reading EFFECTIVE ordering (not just an explicit conf) makes the
		 *     submenu agree with its own title: a section grouped by the global
		 *     switch shows the mode and rows it is actually running, instead of
		 *     an accent title over a submenu with nothing lit. Picking a row
		 *     there writes an explicit conf for this section, which is what
		 *     customising a globally-ordered section should do. */
		const conf = (pend && pend.hasConf) ? pend.conf : this.effectiveOrderConf(st);
		const cur = conf || { m: 'g', k: [] };
		const progOn = (pend && pend.hasProg) ? pend.prog : this.effectiveProgress(st);

		const modeRow = (m, label) => ({
			key: 'm-' + m,
			label: label,
			/* only a mode that is actually RUNNING reads as active */
			selected: !!conf && cur.m === m,
			/* Clicking the ALREADY-ACTIVE mode does nothing (his call — an
			 * earlier version turned ordering off there and kept surprising
			 * him). Only Turn off ordering turns it off. */
			onSelect: (c) => {
				if (m === cur.m) return;
				/* carry what translates: sort keeps only the Done group; the two
				 * group modes start from their full row sets */
				const next = m === 's'
					? { m: 's', k: cur.k.indexOf('done') >= 0 ? ['done'] : [] }
					: m === 'h'
						/* hashtag mode groups by HASHTAG. `tasks` (Todo) is a
						 * status roof and has no business here — his call,
						 * 2026-08-13. Done survives as the same bottom group
						 * Order by Status offers, so finished work still files
						 * itself out of the way. */
						? { m: 'h', k: (this.tbSlots || []).map((s) => s.tag).concat(['done']) }
						: { m: 'g', k: ORDER_BINS.map((b) => b.key) };
				this.voSetOrder(c, next);
			},
		});
		const keyRow = (k, icon, label) => ({
			key: 'k-' + k,
			label: label,
			icon: icon,
			checked: cur.k.indexOf(k) >= 0,
			onSelect: (c) => this.voSetOrder(c, {
				m: cur.m,
				k: cur.k.indexOf(k) >= 0 ? cur.k.filter((x) => x !== k) : cur.k.concat([k]),
			}),
		});

		const sub = [];
		sub.push(modeRow('g', 'Group by Status'));
		sub.push(modeRow('h', 'Group by Hashtags'));
		sub.push(modeRow('s', 'Order by Status'));
		sub.push({ sep: true });
		if (cur.m === 'g') {
			for (const b of ORDER_BINS) sub.push(keyRow(b.key, b.icon, b.label));
		} else if (cur.m === 'h') {
			/* the ⌘1-9 slots from settings, in slot order — never other
			 * hashtags. NO Todo roof: that is a STATUS group and it does not
			 * belong under a grouping by hashtag (his report, 2026-08-13).
			 * Done stays, worded and separated exactly as in sort mode, so
			 * finished work still collects at the bottom. */
			for (const s of (this.tbSlots || [])) sub.push(keyRow(s.tag, 'ti-tag', s.title || s.tag.slice(1)));
			sub.push({ sep: true });
			sub.push(keyRow('done', 'ti-check', 'Done group at the bottom'));
		} else {
			/* the Done row wears the same icon + accent treatment as its
			 * group-mode sibling (his call) */
			sub.push(keyRow('done', 'ti-check', 'Done group at the bottom'));
		}
		sub.push({ sep: true });
		sub.push({
			/* the row says what it will actually undo: the two group modes file
			 * tasks under collector roofs, sort mode only re-orders them in
			 * place, and calling both "ordering" described neither (his call,
			 * 2026-08-13). The KEY stays 'off' — it is the identity the open
			 * submenu path is tracked by, and it must not move with the label. */
			key: 'off',
			label: cur.m === 's' ? 'Turn Off Ordering' : 'Turn Off Grouping',
			/* nothing to turn off when nothing is running — an option that does
			 * nothing must not look live (playbook §12) */
			disabled: !conf,
			onSelect: (c, api) => { api.close(); this.voSetOrder(c, null); },
		});

		/* ONE source of truth for "is this section ordered": the same `conf` the
		 * rows inside are built from, so the title can never disagree with what
		 * the submenu shows. */
		return [
			{
				key: 'prog', label: 'Progress Bar', checked: progOn,
				onSelect: (c) => this.voSetProgress(c, !progOn),
			},
			{ key: 'section', label: 'Order/Group Section', checked: !!conf, submenu: sub },
		];
	}

	/* Both writers are FIRE-AND-FORGET from the menu's point of view: the
	 * pending overlay is written synchronously, so the repaint the module does
	 * right after onSelect already shows the new state, and the real write lands
	 * behind it. They are serialized on ONE promise chain so rapid picks cannot
	 * interleave a dissolve pass with an organize pass.
	 *
	 * The overlay is refcounted per guid, not cleared by whichever write
	 * finishes first: ticking two statuses quickly leaves two writes in flight,
	 * and dropping the overlay when the FIRST lands would show the first conf
	 * again until the second caught up. */
	voSetOrder(ctx, conf) {
		const p = this.voPend(ctx.guid);
		p.conf = conf; p.hasConf = true;
		if (this.orderKnown) this.orderKnown.set(ctx.guid, conf || null);
		this.voRun(ctx.guid, (t) => this.setOrderConf(t, conf));
	}

	voSetProgress(ctx, on) {
		const p = this.voPend(ctx.guid);
		p.prog = !!on; p.hasProg = true;
		if (this.progKnown) this.progKnown.set(ctx.guid, !!on);
		this.voRun(ctx.guid, (t) => this.setProgress(t.headSt, t.headLi, on));
	}

	voPend(guid) {
		if (!this.voPending) this.voPending = new Map();
		let p = this.voPending.get(guid);
		if (!p) { p = { n: 0 }; this.voPending.set(guid, p); }
		return p;
	}

	voRun(guid, fn) {
		const p = this.voPend(guid);
		p.n++;
		this.voChain = (this.voChain || Promise.resolve())
			.then(() => this.voTarget(guid))
			.then((t) => (t ? fn(t) : null))
			.catch(() => {})
			.then(() => {
				/* the overlay has done its job once nothing is still in flight
				 * for this line; from then on props and the session caches are
				 * authoritative again. Cleared in every outcome, so a failed
				 * write cannot leave the menu showing a lie forever. */
				if (!this.voPending) return;
				const q = this.voPending.get(guid);
				if (q && --q.n <= 0) this.voPending.delete(guid);
			});
	}

	/* setOrderConf / setProgress want a live LineItem handle, which needs the
	 * page's lines. Resolved per action rather than held: handles go stale
	 * after the first move/delete in a record (the stale-handle law). */
	async voTarget(guid) {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const headSt = byGuid[guid];
		if (!headSt || !rsRguid(headSt)) return null;
		const pl = await this.pageLines(rsRguid(headSt));
		const headLi = pl && pl.byG.get(guid);
		if (!headLi) return null;
		return { headSt, headLi, pl };
	}

	/* WHO GETS THE ⋯ CHIP.
	 * Wherever the section is actually doing something the menu controls, so
	 * the menu can always be reached to undo it. Three ways in:
	 *   1. an EXPLICIT ordering conf on the heading;
	 *   2. a progress bar that is actually drawn (`progLit`), however it was
	 *      switched on — requiring an explicit `rs_prog` meant a line lit by
	 *      the global switch had no way into its own menu;
	 *   3. ordering INHERITED from the global switch, which is the one that
	 *      bit him: such a heading has no explicit conf, so the chip existed
	 *      only because of the bar, and turning the bar off took the menu away
	 *      from a section that was still visibly grouped. Only "Turn off
	 *      ordering" should do that.
	 * Case 3 is narrowed to headings that have something to sort, or every
	 * heading in the workspace would sprout a chip the moment the global
	 * switch is on.
	 *
	 * OUR OWN COLLECTOR ROOFS NEVER QUALIFY, whatever the three cases say.
	 * A collector ("Done", "Important", …) is an H5 heading we created and it
	 * holds tasks, so case 3 matched it the moment the global switch was on and
	 * every group inside a section sprouted its own chip (his report,
	 * 2026-08-13; it predates the shared menu — the case-3 widening in 6a4f62e
	 * introduced it). A collector is not a section: it has no ordering of its
	 * own to configure, and its parent's menu already controls it. Same guard
	 * `canHaveProgress` already uses to keep bars off them. */
	chipWanted(st, g) {
		if (this.binKeyOf(st)) return false;
		if (this.orderConfOf(st)) return true;
		if (this.progLit && this.progLit.has(g)) return true;
		if (!this.effectiveOrderConf(st)) return false;
		for (const k of ((st && st.children) || [])) {
			if (!k || k.is_trashed || k.is_deleted) continue;
			if (k.type === 'task') return true;
			if (k.type === 'heading' && this.binKeyOf(k)) return true; /* our own collector roof */
		}
		return false;
	}
	/* Recurring lines get a repeat glyph in front of their date.
	 *
	 * The glyph is driven ENTIRELY from a stylesheet the plugin owns, keyed on
	 * each line's data-guid. Nothing on the line is touched — no inserted node
	 * (v0.9.0, which broke caret offsets) and no class on Thymer's chip (v0.9.2,
	 * which flickered: the editor re-renders the chip on every keystroke and
	 * drops the class, and the observer put it back a frame later, so the glyph
	 * blinked once per character). A stylesheet cannot be undone by a re-render,
	 * so it needs no observer and does no work while you type. */
	refreshRepeatStyle() {
		const byGuid = (window.g_universe && window.g_universe.itemsByGuid) || {};
		const has = new Set();
		for (const g in byGuid) {
			const st = byGuid[g];
			if (st && st.props && st.props.rs_recur) has.add(g);
		}
		/* The session cache overrides the scan in both directions: props can
		 * transiently lose rs_recur on the client that just WROTE to the line
		 * (his desktop-loses-the-glyph-after-ticking report; mobile kept it). */
		if (this.recurKnown) {
			for (const [g, r] of this.recurKnown) { if (r) has.add(g); else has.delete(g); }
		}
		/* Forward-series COPIES carry the glyph only while their ORIGINAL is
		 * still around with a live rule — copies live on the same page, so the
		 * original's state is loaded whenever the copy's is. Without this
		 * check a deleted original left its orphans glyphed forever. */
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted || has.has(g)) continue;
			const sid = st.props && st.props.rs_series;
			if (!sid || !has.has(sid)) continue;
			const o = byGuid[sid];
			if (o && !o.is_trashed && !o.is_deleted) has.add(g);
		}
		const guids = [...has];
		/* EMBEDS: a transclusion / block-ref is a REAL line whose props.itemref
		 * points at the target. The embedded copy renders under the EMBED
		 * line's own guid, so the target-keyed selector never matches it (his
		 * report: no glyph on an embedded repeating task). Map itemref → target
		 * exactly like the virtual rows below, but over itemsByGuid. Trashed
		 * transclusions linger in the map with flags — skip them. */
		for (const g in byGuid) {
			const st = byGuid[g];
			if (!st || st.is_trashed || st.is_deleted) continue;
			const ref = st.props && st.props.itemref;
			if (ref && has.has(ref)) guids.push(g);
		}
		/* A live search renders VIRTUAL rows: an ephemeral V-guid that is NEVER
		 * in itemsByGuid (the universe asserts is_virtual==false before adding),
		 * with props.itemref pointing at the real line. The chip the user sees
		 * carries the V-guid, so a stylesheet keyed on real guids misses every
		 * recurring line inside a search. The virtual states live in each
		 * listview's containers[].items_by_guid; map them through itemref. */
		try {
			for (const lv of (window.g_universe && window.g_universe.listviews) || []) {
				const containers = lv.containers || (lv.container ? [lv.container] : []);
				for (const c of containers) {
					const map = c.items_by_guid || {};
					for (const vg in map) {
						const st = map[vg] && map[vg].state;
						const ref = st && st.is_virtual && st.props && st.props.itemref;
						if (ref && has.has(ref)) guids.push(vg);
					}
				}
			}
		} catch (e) {}
		/* ::before belongs on EVERY selector, not just the last one. Appending it
		 * to the joined string put the icon-font and 82% size on the CHIPS of all
		 * but the final line, so their dates rendered tiny and unstyled.
		 *
		 * Three surfaces, one stylesheet:
		 *   1. editor lines — glyph before the date chip
		 *   2. Tasks view rows WITH a due pill — the pill's calendar icon
		 *      becomes the repeat icon (his ask: "i Due date-chippet")
		 *   3. Tasks view rows WITHOUT a pill (the view hides future dues in
		 *      Today scope, and the row stays because the line lives on today's
		 *      journal page) — glyph after the title, or nothing shows at all */
		/* position:relative + top nudges the glyph down onto the text baseline —
		 * the icon font centres its glyphs in the em box, so at .82em next to
		 * the chip text it rides visibly high (his screenshot) */
		const icon = rsIconContent('ti-repeat');
		const css = guids.length && icon
			? guids.map((g) => '.listitem[data-guid="' + g + '"] span.lineitem-datetime::before').join(',\n')
				+ "{font-family:'tabler-icons';content:" + icon + ";margin-right:4px;font-size:.82em;opacity:.85;position:relative;top:.07em}\n"
			+ guids.map((g) => '.tasks-view-date-pill[data-guid="' + g + '"] .ti-calendar-due::before').join(',\n')
				+ "{content:" + icon + "}\n"
			+ guids.map((g) => '.tasks-view-row.has-no-due[data-guid="' + g + '"] .tasks-view-title::after').join(',\n')
				+ "{font-family:'tabler-icons';content:" + icon + ";margin-left:6px;font-size:.82em;opacity:.7;position:relative;top:.07em}"
			: '';
		if (this.repStyle && this.repStyle.textContent !== css) this.repStyle.textContent = css;
	}

	/* Remove the date entirely, the way native's Clear does. */
	async clearDate(t) {
		if (t.kind === 'field') { t.field.onPick(null); return true; }   /* pickField: Clear */
		if (t.kind === 'record') {
			const rec = this.data.getRecord(t.guid);
			const due = rec ? this.dueFieldFor(rec) : { key: this.dueName || DUE_DATE_FIELD, label: this.dueName || DUE_DATE_FIELD };
			const prop = rec && rec.prop(due.key);
			if (!prop) { this.toast('No ' + due.label + ' field to clear.'); return; }
			/* Verified live: set([]) clears. set(null) is a NO-OP that silently
			 * leaves the old date, and setFromDate(null) sets it to NOW. */
			/* no date left, nothing to repeat (his ruling 2026-11-03), the same as
			 * Clear on a line: the rule goes, and a forward trail's open copies with it */
			const pr = this.pageRuleFor(t.guid);
			if (pr && pr.origin === t.guid) {
				try { await this.reconcilePageSeries(rec, { ...pr.rule, tr: null }); } catch (e) {}
				delete this.pageRules[t.guid];
				this.saveRules([rsStoreKey(t.guid)], true);
			}
			prop.set([]);
			this.toast(due.label + ' cleared');
			return;
		}
		const li = await this.lineItem(t.line);
		if (!li) { this.toast('Could not read that line.'); return; }
		const segs = li.segments.map((s) => ({ type: s.type, text: s.text }));
		const i = segs.findIndex((s) => s.type === 'datetime');
		if (i < 0) { this.toast('No date on that line.'); return; }
		segs.splice(i, 1);
		this.healGap(segs, i);
		/* no date left, nothing to repeat — and the rule goes FIRST: the segment
		 * write must be the LAST write to the line (doctrine), or the second
		 * render lands after the caret work */
		await this.writeRule(li, null);
		await li.setSegments(segs);
		try {
			const plc = await this.pageLines(t.line.pageGuid);
			if (plc) this.reconcileLineSeries(plc.rec, li, null, 0).catch(() => {});
		} catch (e2) {}
		this.refreshRepeatStyle();
		if (!t.line.noCaret) await this.restoreCaret(t.line.domGuid || t.line.lineGuid, t.line.caret);
		this.toast('Date cleared');
	}

	// ---- the commands -------------------------------------------------------

	async shift(days) {
		const t = this.dateTarget();
		if (!t) { this.toast('Put the caret on a line, or focus a row in a collection view.'); return; }
		if (t.err) { this.toast(t.err); return; }

		const cur = this.currentDate(t);
		let next;
		if (cur) {
			next = this.shiftValue(cur.value(), days);
			if (!next) { this.toast('That date is a time with no day, so there is nothing to move.'); return; }
		} else {
			next = this.fromToday(days);
		}
		await this.writeDate(t, next);
	}

	/* Timeblocks always belong to the LINE — a page has no timeblock. An existing
	 * timeblock tag is swapped IN PLACE: wherever you put it, mid-sentence or
	 * before the date, it stays there. (Filtering it out and appending the new
	 * one instead walked the tag to the end of the line and left its old
	 * separating space behind, so the gap grew by one space per press.) Other
	 * hashtags (#recurring and the rest) are never touched. Pressing the same
	 * one again clears it. */
	async setTimeblock(tb) {
		/* PAGES take the chord too (his 2026-08-14 ask): resolved with the
		 * SAME order the date commands use — focused collection row, page
		 * from a live search, lone page reference — writing the collection's
		 * "Timeblock" property instead of a hashtag. dateTarget is reused so
		 * the two families can never disagree about what a chord acts on. */
		const t = this.dateTarget();
		if (t && t.err) { this.toast(t.err); return; }
		if (t && t.kind === 'record') { await this.setPageTimeblock(t.guid, tb, t); return; }
		const line = t && t.kind === 'line' ? t.line : this.lineSelection();
		if (line && line.recordGuid) { await this.setPageTimeblock(line.recordGuid, tb, t); return; }
		if (!line || !line.lineGuid || !line.pageGuid) { this.toast('Put the caret on a line first.'); return; }
		const li = await this.lineItem(line);
		if (!li) { this.toast('Could not read that line.'); return; }

		const segs = li.segments.map((s) => ({ type: s.type, text: s.text }));
		const i = segs.findIndex((s) => s.type === 'hashtag' && this.timeblockTags.has(s.text));
		/* the same slot again still clears; anything else on a timed line is refused */
		const timed = segs.some((s) => { if (s.type !== 'datetime') return false; try { return new DateTime(s.text).getParts().hours !== undefined; } catch (e) { return false; } });
		if (timed && !(i >= 0 && segs[i].text === tb.tag)) {
			const name = segs.filter((s) => s.type === 'text').map((s) => s.text).join('').replace(/\s+/g, ' ').trim();
			this.keepsTime(name || 'This line', t);
			return;
		}

		let cleared = false;
		const created = i < 0;
		if (i < 0) {
			if (this.needsGap(segs, segs.length)) segs.push({ type: 'text', text: ' ' });
			/* no trailing separator: the tag is last, so a space after it is
			 * nothing but a blank on the end of the line (his report). The
			 * caret is placed with caretToLineEnd instead of being aimed at
			 * that span. */
			segs.push({ type: 'hashtag', text: tb.tag });
		} else if (segs[i].text === tb.tag) {
			segs.splice(i, 1);
			this.healGap(segs, i);
			cleared = true;
		} else {
			segs[i] = { type: 'hashtag', text: tb.tag };
		}

		await li.setSegments(segs);
		/* Same rule as dates: reposition only when the tag is NEW. Swapping one
		 * timeblock for another leaves the caret exactly where it was. */
		const dom = line.domGuid || line.lineGuid;
		if (!line.noCaret) {
			if (created) await this.placeCaret(dom, 'hashtag', tb.tag);
			else await this.restoreCaret(dom, line.caret);
		}
		this.toast(cleared ? 'Timeblock cleared' : tb.label);
	}

	/* ⌘0: CLEAR WHICHEVER TIMEBLOCK IS THERE (his 2026-09-22 ask). The per-slot
	 * chords already clear on a second press, but only if you know which slot
	 * the line holds; this one does not ask. Resolved through the same
	 * dateTarget as every other chord, so it acts on exactly the line or page
	 * ⌘1-⌘9 would. On a line it removes the one configured timeblock hashtag
	 * and heals the gap it leaves, other hashtags untouched; on a page it
	 * empties the collection's Timeblock property. Nothing there to clear says
	 * so rather than doing nothing silently. */
	async clearTimeblock() {
		const t = this.dateTarget();
		if (t && t.err) { this.toast(t.err); return; }
		if (t && t.kind === 'record') { await this.clearPageTimeblock(t.guid); return; }
		const line = t && t.kind === 'line' ? t.line : this.lineSelection();
		if (line && line.recordGuid) { await this.clearPageTimeblock(line.recordGuid); return; }
		if (!line || !line.lineGuid || !line.pageGuid) { this.toast('Put the caret on a line first.'); return; }
		const li = await this.lineItem(line);
		if (!li) { this.toast('Could not read that line.'); return; }
		const segs = li.segments.map((s) => ({ type: s.type, text: s.text }));
		const i = segs.findIndex((s) => s.type === 'hashtag' && this.timeblockTags.has(s.text));
		if (i < 0) { this.toast('No timeblock on this line.'); return; }
		segs.splice(i, 1);
		this.healGap(segs, i);
		await li.setSegments(segs);
		if (!line.noCaret) await this.restoreCaret(line.domGuid || line.lineGuid, line.caret);
		this.toast('Timeblock cleared');
	}

	/* the page half of ⌘0: the same "Timeblock" field setPageTimeblock writes */
	async clearPageTimeblock(recGuid) {
		const rec = this.data.getRecord(recGuid);
		if (!rec) { this.toast('Could not read that page.'); return; }
		const name = rec.getName() || 'Page';
		const { fields } = await this.pageFields(rec);
		const f = (fields || []).find((x) => x && x.active !== false
			&& /^\s*timeblock\s*$/i.test(String(x.label || x.name || x.id || '')));
		const prop = f && rec.prop(f.id);
		if (!prop) { this.toast('No “Timeblock” property in this collection.'); return; }
		if (!this.pagePropValues(prop).length) { this.toast(name + ' · no timeblock set'); return; }
		await this.setPagePropValue(prop, f.type, null);
		this.toast(name + ' · Timeblock cleared');
	}

	/* Close the hole left by removing a segment: join the text on either side
	 * without doubling the space, and drop a separator left dangling at the end
	 * of the line. Without this, clearing a timeblock leaves trailing blanks that
	 * the next one is appended after. */
	healGap(segs, i) {
		if (i > 0 && i < segs.length && segs[i - 1].type === 'text' && segs[i].type === 'text') {
			const a = segs[i - 1].text;
			const b = /\s$/.test(a) ? segs[i].text.replace(/^\s/, '') : segs[i].text;
			segs[i - 1].text = a + b;
			segs.splice(i, 1);
		}
		const last = segs[segs.length - 1];
		if (last && last.type === 'text' && /^\s*$/.test(last.text)) segs.pop();
		/* the removed segment was the LAST one, so the space that separated it
		 * now trails the line. Typed text keeps that space inside the word's own
		 * segment ("Read " before "#lateevening"), not in a segment of its own,
		 * which is why the pop above misses it. Found by the ⌘0 test; the same
		 * blank was already left by a second ⌘-digit press and by the date
		 * box's Clear, the "no trailing blank" rule of 4f3e3d0. */
		else if (last && last.type === 'text' && i >= segs.length) last.text = last.text.replace(/\s+$/, '');
	}

	// ---- the date box -------------------------------------------------------

	/* The calendar is built from Thymer's OWN datepicker markup and class names
	 * (.datepicker-wrapper > .datepicker-calendar > .datepicker-header /
	 * -weekdays / -days, day cells as <div class="day current-month selected
	 * today"><span class="day-inner">), because those rules live in the app's
	 * global stylesheet and are not scoped to a shadow root. Reusing them means
	 * Thymer styles this picker itself — verified live: with the wrapper present
	 * the cells pick up --day-height, the selected day gets
	 * --button-primary-bg-color and today gets --text-hilite. Style nothing here
	 * that Thymer already styles, or the two will drift apart on a theme change.
	 * `.datepicker-compact` is the in-menu density, which is what the native
	 * "Assign due date" popup uses. */
	openPicker() {
		this.closePicker();
		const t = this.dateTarget();
		if (!t) { this.toast('Put the caret on a line, or focus a row in a collection view.'); return; }
		if (t.err) { this.toast(t.err); return; }

		const pop = document.createElement('div');
		pop.className = 'rs-pop';
		/* the wrapper lives INSIDE the popup, never on it: .datepicker-compact
		 * carries width:100% and would otherwise stretch the box to the window */
		pop.innerHTML = `
			<div class="rs-head"></div>
			<input class="rs-input" type="text" spellcheck="false" placeholder="today, Aug 1, monday 3pm">
			<div class="datepicker-wrapper datepicker-compact"><div class="datepicker-calendar">
				<div class="datepicker-header">
					<span class="current-month" style="flex:1"></span>
					<span style="display:flex; gap:10px">
						<button class="button-none button-small button-minimal-hover prev-month"><span class="ti ti-chevron-left"></span></button>
						<button class="button-none button-small button-minimal-hover go-to-today"><span class="ti ti-point"></span></button>
						<button class="button-none button-small button-minimal-hover next-month"><span class="ti ti-chevron-right"></span></button>
					</span>
				</div>
				<div class="datepicker-weekdays"></div>
				<div class="datepicker-days"></div>
				<div class="datepicker-time">
					<div class="rs-timerow">
						<div class="rs-timetoggle">
							<input-switch class="rs-switch switch-compact"></input-switch>
							<span class="rs-timelbl">Set time</span>
							<input class="rs-time" type="time" style="display:none">
						</div>
						<div class="button-minimal-hover button-none button-small rs-addend">+ End date</div>
					</div>
				</div>
			</div></div>
			<div class="rs-reprow rs-repbtn">
				<span style="opacity:.6">Repeat</span>
				<span class="rs-repval"><span class="rs-repnow"></span><span class="ti ti-chevron-right" style="opacity:.45"></span></span>
			</div>
			<div class="rs-custom" style="display:none">
				<label><span>Frequency</span><span class="rs-sel rs-freq" data-v="d"><span class="rs-sel-lbl">Daily</span><span class="ti ti-chevron-down"></span></span></label>
				<label><span>Every</span><input class="rs-int" type="number" min="1" max="99" value="1"><span class="rs-unit">days</span></label>
				<div class="rs-gram rs-gram-w" style="display:none"><div class="rs-days"></div></div>
				<div class="rs-gram rs-gram-m" style="display:none">
					<label><input type="radio" name="rs-mmode" value="each" checked>Each</label>
					<div class="rs-mdays"></div>
					<label><input type="radio" name="rs-mmode" value="ord">On the</label>
					<div class="rs-ordrow rs-mordrow">
						<span class="rs-sel rs-mord" data-v="1"><span class="rs-sel-lbl">first</span><span class="ti ti-chevron-down"></span></span>
						<span class="rs-sel rs-mod" data-v="day"><span class="rs-sel-lbl">day</span><span class="ti ti-chevron-down"></span></span>
					</div>
				</div>
				<div class="rs-gram rs-gram-y" style="display:none">
					<div class="rs-months"></div>
					<label><input type="checkbox" class="rs-ycheck">On the</label>
					<div class="rs-ordrow rs-yordrow">
						<span class="rs-sel rs-yordsel" data-v="1"><span class="rs-sel-lbl">first</span><span class="ti ti-chevron-down"></span></span>
						<span class="rs-sel rs-yod" data-v="day"><span class="rs-sel-lbl">day</span><span class="ti ti-chevron-down"></span></span>
					</div>
				</div>
				<label class="rs-fromrow" title="Day selections always repeat on schedule — Count from applies to plain intervals only"><span>Count From</span><span class="rs-sel rs-from" data-v="a"><span class="rs-sel-lbl">The Due Date</span><span class="ti ti-chevron-down"></span></span></label>
				<label title="When the SERIES stops. + End date up top is different: it makes each occurrence a date RANGE."><span>End Repeat</span><span class="rs-sel rs-endsel" data-v=""><span class="rs-sel-lbl">Never</span><span class="ti ti-chevron-down"></span></span><input class="rs-cnt" type="number" min="1" max="100" value="3" style="display:none"><input class="rs-until" type="text" spellcheck="false" style="display:none"></label>
				<label class="rs-trailrow" title="Backwards keeps a completed copy each time you tick. Forward lays out every future occurrence up front (needs Until, schedule-based rules only)."><span>Leave a Trail</span><span class="rs-sel rs-trail" data-v=""><span class="rs-sel-lbl">Off</span><span class="ti ti-chevron-down"></span></span></label>
				<label class="rs-namerow" style="display:none" title="Name the laid-out copies from a template — {title} is the original's name, {n} numbers the occurrences (the original is #1), and the date tokens come from each copy's own date. The original always keeps its name."><span>Name Copies</span><span class="rs-sel rs-name" data-v=""><span class="rs-sel-lbl">Off</span><span class="ti ti-chevron-down"></span></span></label>
			</div>
			<div class="rs-foot">
				<span class="rs-result"></span>
				<span class="button-none button-small button-minimal-hover rs-clear">Clear</span>
			</div>`;
		pop.querySelector('.rs-head').textContent = this.targetLabel(t);
		/* TOUCH shape. Appended BEFORE the box is measured, so place() sees the
		 * real height and the box never lands half off-screen. */
		const rsTouch = rsTouchUI();
		if (rsTouch) {
			pop.classList.add('rs-touch');
			const strip = document.createElement('div');
			strip.className = 'rs-tbtns';
			strip.innerHTML = '<div class="rs-tbtn rs-tsave">Save</div><div class="rs-tbtn rs-tclear">Clear</div>';
			pop.appendChild(strip);
		}
		document.body.appendChild(pop);
		this.shieldKeys(pop);
		this.pop = pop;

		const input = pop.querySelector('.rs-input');
		const timeInput = pop.querySelector('.rs-time');
		const sw = pop.querySelector('.rs-switch');
		let cur = this.currentDate(t);

		/* Preselect: the date already set, else TODAY — so opening the box and
		 * pressing Enter schedules today without touching the mouse. */
		let start = cur || new DateTime(new Date());
		let sp = start.getParts();
		/* a TIME-ONLY date (hours without a year) NaN:ed the whole calendar
		 * ("Invalid Date", his split-view screenshot) — treat it as today at
		 * that time */
		let timeOnly = false;
		if (sp.year === undefined) {
			const nd = new Date();
			timeOnly = sp.hours !== undefined;
			start = timeOnly
				? DateTime.dateAndTime(nd.getFullYear(), nd.getMonth(), nd.getDate(), sp.hours, sp.minutes || 0, 0)
				: new DateTime(nd);
			sp = start.getParts();
			cur = null;
		}
		this.view = { y: sp.year, m: sp.month };
		this.sel = cur || DateTime.dateOnly(sp.year, sp.month, sp.day);
		this.dayBase = this.sel; /* the day a typed bare time lands on (compose) */
		this.endMode = false;
		this.rangeEnd = cur ? cur.getRangeEnd() : null;
		/* a time-only line still SHOWS its time (his report 2026-08-28: the
		 * box opened with Set time off although the row said 11:00 - 12:00) */
		if ((cur || timeOnly) && sp.hours !== undefined) {
			sw.checked = true;
			timeInput.style.display = '';
			timeInput.value = String(sp.hours).padStart(2, '0') + ':' + String(sp.minutes || 0).padStart(2, '0');
		}

		let committed = false;
		const commit = (dt) => {
			if (committed) return; /* one box, one write */
			committed = true;
			/* capture the repeat rule BEFORE closePicker clears the picker state */
			t.pendingRule = this.rule ? { ...this.rule } : null;
			/* ONLY when something in the Repeat part changed (his 2026-10-28
			 * ask, Apple's "this event only"): picking a day writes the date and
			 * leaves the rule, its anchor and a forward trail's copies alone */
			t.ruleChanged = rsRuleKey(this.rule) !== this.ruleSnap;
			t.ruleTouched = t.ruleChanged || !!t.wireTouched;
			this.closePicker();
			this.writeDate(t, dt).catch((e) => this.toast('Failed: ' + ((e && e.message) || e)));
		};

		/* Closing WITHOUT committing must put the caret back. The box stole
		 * focus when it opened, and an Escape that merely removes it leaves the
		 * editor dead (his report: cannot type until the line is clicked) — and
		 * the NEXT open then has no on-screen caret to anchor to, so place()
		 * falls back to the panel's top-left corner. The caret was captured in
		 * dateTarget() while it was still live; put it back. Commits do not come
		 * through here — writeDate does its own caret work. */
		this.cancelPicker = () => {
			const line = t.kind === 'line' ? t.line : null;
			this.closePicker();
			if (line && !line.noCaret) this.restoreCaret(line.domGuid || line.lineGuid, line.caret);
		};

		/* Whatever is picked or typed, the time toggle and the end date are
		 * re-applied on top, so switching one never silently drops the others. */
		const compose = () => {
			if (!this.sel) return null;
			let p = this.sel.getParts();
			/* A TYPED TIME KEEPS THE DAY (his ruling 2026-10-31). "07:00" parses as
			 * a time with no day, and it was written as is: a page with no day
			 * has no place in any day, so Timer lost the row. The day is the one
			 * the box had picked before the typing (the row's own date, or today
			 * when it had none); the clock below was already set by the typing. */
			if (p.year === undefined) {
				const b = this.dayBase ? this.dayBase.getParts() : null;
				const nd = new Date();
				p = b && b.year !== undefined ? { year: b.year, month: b.month, day: b.day } : { year: nd.getFullYear(), month: nd.getMonth(), day: nd.getDate() };
			}
			let dt = DateTime.dateOnly(p.year, p.month, p.day);
			if (sw.checked && timeInput.value) {
				const [hh, mm] = timeInput.value.split(':').map(Number);
				dt = DateTime.dateAndTime(p.year, p.month, p.day, hh || 0, mm || 0, 0);
			}
			if (this.rangeEnd) {
				let re = this.rangeEnd;
				/* a typed time range ("07:00-08:00") ends on the same day, never on none */
				try {
					const q = re.getParts();
					if (q.year === undefined) re = q.hours !== undefined ? DateTime.dateAndTime(p.year, p.month, p.day, q.hours, q.minutes || 0, 0) : null;
				} catch (e) { re = null; }
				if (re) try {
					/* A SAME-DAY end is a DURATION, not a second date: when the
					 * picked day moves, it moves along (his broken chip
					 * 2026-08-28, "Fri Aug 28 - Thu Aug 27 22:30": the old end
					 * survived a new start). A multi-day end stays absolute,
					 * and an end at or before the start is never written. */
					const cs = cur && cur.getParts();
					const rp = re.getParts();
					if (cs && cs.year !== undefined && rp.year !== undefined
						&& rp.year === cs.year && rp.month === cs.month && rp.day === cs.day
						&& (p.year !== rp.year || p.month !== rp.month || p.day !== rp.day)) {
						re = rp.hours !== undefined
							? DateTime.dateAndTime(p.year, p.month, p.day, rp.hours, rp.minutes || 0, 0)
							: DateTime.dateOnly(p.year, p.month, p.day);
					}
				} catch (e) {}
				try {
					/* SET TIME OFF strips the END's clock too (his report
					 * 2026-08-29: the start lost its 12:15, the end kept it —
					 * "Fri Aug 28 - Fri Aug 28 12:15"). Without a clock a
					 * same-day end is no range at all and is dropped; a
					 * multi-day end survives as a plain date. */
					if (!sw.checked) {
						const rp2 = re.getParts();
						if (rp2.year !== undefined) {
							if (rp2.year === p.year && rp2.month === p.month && rp2.day === p.day) re = null;
							else if (rp2.hours !== undefined) re = DateTime.dateOnly(rp2.year, rp2.month, rp2.day);
						}
					}
				} catch (e) {}
				if (re && re.toDate() > dt.toDate()) dt.setRangeEnd(re);
			}
			return dt;
		};

		const show = () => {
			this.renderCal(pop);
			const dt = compose();
			const res = pop.querySelector('.rs-result');
			/* The field itself mirrors the selection (as its PLACEHOLDER, so the
			 * value stays empty — a real value would stop ←/→ driving the
			 * calendar and would have to be cleared before typing). He read the
			 * static syntax hint as a wrong date; the selection is more useful. */
			if (!input.value) input.placeholder = dt ? this.label(dt) : 'today, Aug 1, monday 3pm';
			if (this.endMode) {
				/* the OLD placement of this hint was inside the no-date branch, which
				 * never runs (today is always preselected) — so arming end-date mode
				 * gave no feedback at all and read as a dead button (his report) */
				res.textContent = 'Pick the end date in the calendar';
				res.classList.add('rs-bad');
			} else if (dt) {
				/* the footer mirrors the COMPOSED value, not this.rangeEnd raw:
				 * compose can drop or move the end (Set time off, a moved day)
				 * and the old preview kept showing an end that would never be
				 * written (his 12:15 report, 2026-08-29) */
				const de = dt.getRangeEnd ? dt.getRangeEnd() : null;
				res.textContent = this.label(dt) + (de ? ' → ' + this.label(de) : '');
				res.classList.remove('rs-bad');
			} else {
				res.textContent = input.value.trim() ? 'Not a date' : 'Pick a day or type a date';
				res.classList.add('rs-bad');
			}
			const addend = pop.querySelector('.rs-addend');
			addend.textContent = this.rangeEnd ? '− End date' : '+ End date';
			addend.classList.toggle('rs-armed', this.endMode);
			pop.querySelector('.rs-clear').style.display = cur ? '' : 'none';
			const tclr = pop.querySelector('.rs-tclear');
			if (tclr) tclr.style.display = cur ? '' : 'none';
		};
		this.showPicker = show;

		/* The time switch remembers whether TYPING turned it on. Every keystroke is
		 * parsed, and a half-typed year reads as a time: "25 aug 2" is 14:00,
		 * "25 aug 202" is 14:02, and the finished "25 aug 2026" has no time at all,
		 * yet the switch stayed on at 14:02 (his recording, 2026-10-11). When the
		 * text no longer holds a time, the switch and clock go back to what they
		 * were before the text took over (off, or the time already set); one he
		 * set himself (switch or clock) is his and stays. */
		let typedTime = false, beforeTyped = null;
		input.addEventListener('input', () => {
			const raw = input.value.trim();
			const parsed = raw ? rsParseDate(raw)
				: (cur || DateTime.dateOnly(sp.year, sp.month, sp.day));
			if (parsed) {
				const p = parsed.getParts();
				if (p.year !== undefined) this.view = { y: p.year, m: p.month };
				/* typing "monday 3pm" should flip the time switch on by itself */
				if (p.hours !== undefined) {
					if (raw && !typedTime) beforeTyped = { on: sw.checked, v: timeInput.value };
					sw.checked = true;
					timeInput.style.display = '';
					timeInput.value = String(p.hours).padStart(2, '0') + ':' + String(p.minutes || 0).padStart(2, '0');
					typedTime = !!raw;
				} else if (typedTime) {
					sw.checked = !!(beforeTyped && beforeTyped.on);
					timeInput.style.display = sw.checked ? '' : 'none';
					timeInput.value = (beforeTyped && beforeTyped.v) || '';
					typedTime = false;
				}
			}
			/* Always mirror what is typed. Latching the range end here is what made
			 * "Aug 5" produce Aug 1–31: the keystrokes pass through "Aug", which
			 * parses as a whole-month RANGE, and the end date then survived into
			 * the finished single date. "5 aug" never passes through a range,
			 * which is why that spelling looked fine. */
			this.rangeEnd = parsed ? parsed.getRangeEnd() : null;
			/* the last day picked or typed stays the base for a bare time */
			try { if (this.sel && this.sel.getParts().year !== undefined) this.dayBase = this.sel; } catch (e) {}
			this.sel = parsed;
			show();
		});
		const ARROWS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
		/* Enter and Escape are handled on WINDOW (capture), not on the box: the
		 * native macOS <select> menu can close WITHOUT firing change (Esc, or
		 * re-picking the same value), and focus then ends up on <body> — a
		 * handler on the box never sees those keys, which is exactly "Enter goes
		 * dead after using Custom". On window it commits no matter where focus
		 * fell. Removed in closePicker. */
		this.popKeys = (e) => {
			if (!this.pop) return;
			if (e.key !== 'Enter' && e.key !== 'Escape') return;
			e.stopPropagation();
			/* an OPEN POPOVER (repeat menu, After-count, Name Copies) is a
			 * sub-state exactly like endMode: Enter and Escape close just the
			 * popover, never commit or close the box. The close must happen
			 * HERE — the stopPropagation above kills the event before the
			 * popover input's own handler would see it (live-verified: Enter
			 * in the count popover did nothing at all before this). */
			if (this.repMenu && this.repMenu.isConnected) {
				e.preventDefault();
				try { this.repMenu.remove(); } catch (e2) {}
				this.repMenu = null;
				input.focus({ preventScroll: true });
				return;
			}
			this.repMenu = null; /* a closed menu must not eat the next key (live-caught) */
			if (e.key === 'Escape') {
				e.preventDefault();
				/* an armed end-date mode is a sub-state: Escape backs out of IT
				 * first, and only a second Escape closes the box */
				if (this.endMode) { this.endMode = false; this.endHover = null; show(); return; }
				this.cancelPicker();
				return;
			}
			e.preventDefault();
			const dt = compose();
			if (dt) commit(dt);
		};
		window.addEventListener('keydown', this.popKeys, true);

		/* Enter and Escape live on the window handler above — do NOT also handle
		 * them here, or one keypress commits twice and the second pass overwrites
		 * the first with the state the first one already cleared. */
		input.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.key === 'Enter' || e.key === 'Escape') return;
			/* Arrows walk the calendar: ←/→ a day, ↑/↓ a week. Left and right are
			 * left alone once something is typed, so the text field stays
			 * editable; up and down never do anything useful in a one-line field
			 * so they always drive the calendar. */
			const step = ARROWS[e.key];
			if (step === undefined) return;
			const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
			if (horizontal && input.value.length) return;
			e.preventDefault();
			const base = this.sel && this.sel.getParts().year !== undefined ? this.sel : new DateTime(new Date());
			const moved = this.shiftParts(base, step);
			if (!moved) return;
			this.sel = moved;
			const p = moved.getParts();
			this.view = { y: p.year, m: p.month };
			show();
		}, true);

		pop.querySelector('.datepicker-header').addEventListener('click', (e) => {
			const b = e.target.closest('button');
			if (!b) return;
			if (b.classList.contains('go-to-today')) { const d = new Date(); this.view = { y: d.getFullYear(), m: d.getMonth() }; }
			else {
				const d = new Date(this.view.y, this.view.m + (b.classList.contains('prev-month') ? -1 : 1), 1);
				this.view = { y: d.getFullYear(), m: d.getMonth() };
			}
			show();
		});

		pop.querySelector('.datepicker-days').addEventListener('click', (e) => {
			const cell = e.target.closest('.day[data-date]');
			if (!cell) return;
			if (cell.classList.contains('rs-dis')) return; /* not a legal end */
			const [y, m, d] = cell.getAttribute('data-date').split('-').map(Number);
			if (this.endMode) {
				this.rangeEnd = DateTime.dateOnly(y, m - 1, d);
				this.endMode = false;
				this.endHover = null;
				this.endPickedAt = Date.now();
				show();
				return;
			}
			/* the SECOND click of a double that just picked the end date must not
			 * fall through here — it would move the START to the end day and
			 * commit a collapsed range */
			if (e.detail >= 2 && this.endPickedAt && Date.now() - this.endPickedAt < 500) return;
			/* Clicking a day only SELECTS it. Committing on the click made Repeat
			 * unreachable with a mouse — the box was already gone. Enter commits,
			 * and so does a double click for anyone who never leaves the trackpad. */
			this.sel = DateTime.dateOnly(y, m - 1, d);
			show();
			if (e.detail >= 2) { const dt = compose(); if (dt) commit(dt); }
		});
		/* the hover preview drives the calendar only while END mode is armed */
		pop.querySelector('.datepicker-days').addEventListener('mousemove', (e) => {
			if (!this.endMode) return;
			const cell = e.target.closest('.day[data-date]');
			if (!cell || cell.classList.contains('rs-dis')) return;
			const [y, m, d] = cell.getAttribute('data-date').split('-').map(Number);
			const nd = new Date(y, m - 1, d);
			if (!this.endHover || this.endHover.getTime() !== nd.getTime()) { this.endHover = nd; show(); }
		});
		pop.querySelector('.datepicker-days').addEventListener('mouseleave', () => {
			if (this.endHover) { this.endHover = null; if (this.endMode) show(); }
		});

		sw.addEventListener('change', () => {
			typedTime = false;
			timeInput.style.display = sw.checked ? '' : 'none';
			if (sw.checked && !timeInput.value) timeInput.value = '09:00';
			show();
		});
		pop.querySelector('.rs-timelbl').addEventListener('click', () => {
			sw.checked = !sw.checked;
			sw.dispatchEvent(new Event('change'));
		});
		timeInput.addEventListener('input', () => { typedTime = false; show(); });
		/* + End date arms the mode (and shows it); clicking again disarms; once an
		 * end is set the same control reads "− End date" and removes it — there
		 * was previously no way to undo an end date short of retyping. */
		pop.querySelector('.rs-addend').addEventListener('click', () => {
			if (this.rangeEnd) { this.rangeEnd = null; this.endMode = false; }
			else this.endMode = !this.endMode;
			this.endHover = null;
			show();
		});
		pop.querySelector('.rs-clear').addEventListener('click', () => {
			this.closePicker();
			this.clearDate(t).catch((e) => this.toast('Failed: ' + ((e && e.message) || e)));
		});
		/* the touch pair does exactly what Enter and Clear do — one commit
		 * path, one clear path, no second implementation to drift */
		const tsave = pop.querySelector('.rs-tsave');
		if (tsave) tsave.addEventListener('click', () => { const dt = compose(); if (dt) commit(dt); });
		const tclear = pop.querySelector('.rs-tclear');
		if (tclear) tclear.addEventListener('click', () => {
			this.closePicker();
			this.clearDate(t).catch((e) => this.toast('Failed: ' + ((e && e.message) || e)));
		});

		/* ---- Repeat ---------------------------------------------------- */
		const repBtn = pop.querySelector('.rs-repbtn');
		const custom = pop.querySelector('.rs-custom');
		const freq = pop.querySelector('.rs-freq');
		const trailSel = pop.querySelector('.rs-trail');
		const intv = pop.querySelector('.rs-int');
		const from = pop.querySelector('.rs-from');
		const UNITS = { d: 'day', w: 'week', m: 'month', y: 'year' };
		const FREQOPTS = [['d', 'Daily'], ['w', 'Weekly'], ['m', 'Monthly'], ['y', 'Yearly']];
		const FROMOPTS = [['a', 'The Due Date'], ['c', 'When I Tick It']];
		/* short labels by design (his 2026-08-10 fit call): the row title
		 * "Leave a Trail" carries the context, and anything over ~17 chars
		 * ellipsizes in the chip — "Lay Out Occurrences" would still clip */
		const TRAILOPTS = [['', 'Off'], ['b', 'Keep Done Copies'], ['f', 'All Occurrences']];
		const ORDOPTS = [['1', 'first'], ['2', 'second'], ['3', 'third'], ['4', 'fourth'], ['5', 'fifth'], ['-2', 'next to last'], ['-1', 'last']];
		const ODOPTS = [['day', 'day'], ['weekday', 'weekday'], ['weekendday', 'weekend day'],
			['0', 'Monday'], ['1', 'Tuesday'], ['2', 'Wednesday'], ['3', 'Thursday'], ['4', 'Friday'], ['5', 'Saturday'], ['6', 'Sunday']];
		const odParse = (v) => (v === 'day' || v === 'weekday' || v === 'weekendday') ? v : +v;
		const selVal = (el) => el.getAttribute('data-v');
		const setSel = (el, v, opts) => {
			const o = opts.find((x) => x[0] === v) || opts[0];
			el.setAttribute('data-v', o[0]);
			el.querySelector('.rs-sel-lbl').textContent = o[1];
		};
		/* the three multi-select grids; single letters for days, like Apple's */
		pop.querySelector('.rs-days').innerHTML = RECUR_DAYNAMES.map((d, i) => '<div class="rs-cell" data-i="' + i + '">' + d[0] + '</div>').join('');
		let mdHtml = '';
		for (let d2 = 1; d2 <= 31; d2++) mdHtml += '<div class="rs-cell" data-i="' + d2 + '">' + d2 + '</div>';
		pop.querySelector('.rs-mdays').innerHTML = mdHtml;
		pop.querySelector('.rs-months').innerHTML = RECUR_MONTHNAMES.map((m2, i) => '<div class="rs-cell" data-i="' + i + '">' + m2 + '</div>').join('');
		const pageSeries = t.kind === 'record' ? this.pageRuleFor(t.guid) : null;
		this.rule = t.kind === 'line' ? this.readRule(t.line)
			: (pageSeries ? { ...pageSeries.rule } : null);
		/* what the rule was when the box opened: commit compares against it */
		this.ruleSnap = rsRuleKey(this.rule);
		t.wireTouched = false;
		/* Name Copies: the template survives syncCustom's from-controls rebuild
		 * as picker state, not as a control value. nameBase feeds the popover's
		 * live preview (the {title} stand-in). */
		this.nameTpl = (this.rule && this.rule.nt) || null;
		this.nameBase = '';
		try {
			if (t.kind === 'line') {
				this.nameBase = (t.line.segments || [])
					.filter((s) => s.type === 'text' && typeof s.text === 'string')
					.map((s) => s.text).join('').replace(/\s+/g, ' ').trim();
			} else {
				const nrec = this.data.getRecord(t.guid);
				this.nameBase = (nrec && nrec.getName()) || '';
			}
		} catch (e) {}
		/* Recurrence is scoped to LINES; a page's Due Date cannot repeat. With the
		 * row visible on a record target, a rule could be set and was then thrown
		 * away silently on commit — writeDate's record branch has nowhere to put
		 * it. Hide the row instead of lying. */
		/* records repeat too — the panel carries per-page field pickers (his
		 * call 2026-08-09: per-collection wiring was the wrong shape; a
		 * chooser stays, per page for now) */
		if (t.kind === 'record') this.wirePageRows(pop, t).catch(() => {});

		const paintRepeat = () => {
			/* the value is ALWAYS shown, "Never" included, and styled as a button so
			 * it reads as the current setting you can change rather than a label —
			 * and a real rule lights up in the accent (his request) */
			const now = pop.querySelector('.rs-repnow');
			now.textContent = recurLabel(this.rule)
				+ (this.rule && this.rule.aftN && !this.rule.u ? ', ' + this.rule.aftN + ' times' : '');
			now.classList.toggle('rs-set', !!(this.rule && this.rule.f));
			const n = Math.max(1, (this.rule && this.rule.n) || 1);
			pop.querySelector('.rs-unit').textContent = UNITS[(this.rule && this.rule.f) || 'd'] + (n === 1 ? '' : 's');
		};
		const openRepeatMenu = () => {
			this.refreshMenuColors();
		document.querySelectorAll('.rs-repmenu').forEach((m) => m.remove());
			const menu = document.createElement('div');
			menu.className = 'rs-repmenu';
			const presets = [['', 'Never'], ['d', 'Every Day'], ['w', 'Every Week'], ['m', 'Every Month'], ['y', 'Every Year']];
			const cur = this.rule || {};
			/* a preset row is "on" only for the PLAIN version of its frequency; any
			 * grammar (weekdays, month days, ordinals, until, interval, mode)
			 * belongs to Custom */
			const plain = (cur.n || 1) === 1 && !cur.from && !cur.wd && !cur.md && !cur.mo && !cur.ord && !cur.u;
			menu.innerHTML = presets.map(([f, lbl]) =>
				'<div data-f="' + f + '"' + ((cur.f || '') === f && plain ? ' class="rs-on"' : '') + '>' + lbl + '</div>').join('')
				+ '<div data-f="custom"' + (cur.f && !plain ? ' class="rs-on"' : '')
				+ ' style="border-top:1px solid rgba(127,127,127,.25); margin-top:3px; padding-top:6px">Custom…</div>';
			document.body.appendChild(menu);
			const br = repBtn.getBoundingClientRect();
			const mh = menu.offsetHeight;
			const top = br.bottom + 4 + mh > window.innerHeight - 8 ? br.top - mh - 4 : br.bottom + 4;
			menu.style.top = Math.max(8, top) + 'px';
			menu.style.left = Math.max(8, Math.min(br.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8)) + 'px';
			this.repMenu = menu;
			menu.addEventListener('click', (e) => {
				const row = e.target.closest('div[data-f]');
				if (!row) return;
				const f = row.getAttribute('data-f');
				if (f === 'custom') {
					if (!this.rule) this.rule = { f: 'd', n: 1 };
					custom.style.display = '';
					primeCustom(this.rule);
				} else {
					this.rule = f ? { f, n: 1 } : null;
					this.nameTpl = null; /* presets discard the custom extras, template included */
					custom.style.display = 'none';
				}
				menu.remove();
				if (this.repMenu === menu) this.repMenu = null;
				paintRepeat();
				/* deliberately NOT re-placing the box: place() re-anchors to the
				 * caret, and by now the caret element has moved or gone, so the box
				 * jumped across the screen. Position once, on open, and let it grow
				 * downward. */
				this.fit(pop);
				input.focus({ preventScroll: true });
			});
		};
		repBtn.addEventListener('click', openRepeatMenu);

		const until = pop.querySelector('.rs-until');
		const mOrdRadio = pop.querySelector('input[name="rs-mmode"][value="ord"]');
		const mEachRadio = pop.querySelector('input[name="rs-mmode"][value="each"]');
		const yCheck = pop.querySelector('.rs-ycheck');

		/* Show the grammar section for the chosen frequency, grey the half of the
		 * monthly/yearly choice that is not active, and hide the lot in
		 * count-from-completion mode, where the engine ignores day selections. */
		const updateGrammar = () => {
			const f = selVal(freq);
			const fromC = selVal(from) === 'c';
			pop.querySelector('.rs-gram-w').style.display = !fromC && f === 'w' ? '' : 'none';
			pop.querySelector('.rs-gram-m').style.display = !fromC && f === 'm' ? '' : 'none';
			pop.querySelector('.rs-gram-y').style.display = !fromC && f === 'y' ? '' : 'none';
			pop.querySelector('.rs-mdays').classList.toggle('rs-dim', mOrdRadio.checked);
			pop.querySelector('.rs-mordrow').classList.toggle('rs-dim', !mOrdRadio.checked);
			pop.querySelector('.rs-yordrow').classList.toggle('rs-dim', !yCheck.checked);
			/* Grammar and count-from-completion are mutually exclusive: 'c' counts
			 * a plain interval from the tick day, so the engine ignores every day
			 * selection. The grammar already hides in 'c' mode; the mirror image
			 * is dimming Count from once ANY day selection exists — it is
			 * effectively locked to "the due date" then. */
			const hasGrammar = !fromC && (
				(f === 'w' && !!pop.querySelector('.rs-days .rs-cell.is-on'))
				|| (f === 'm' && (mOrdRadio.checked || !!pop.querySelector('.rs-mdays .rs-cell.is-on')))
				|| (f === 'y' && (yCheck.checked || !!pop.querySelector('.rs-months .rs-cell.is-on'))));
			pop.querySelector('.rs-fromrow').classList.toggle('rs-dim', hasGrammar);
			this.fit(pop);
		};

		/* Rebuild the rule from every control. Empty selections are LEFT OUT, so
		 * the engine falls back to the anchor day, same as before. */
		const syncCustom = () => {
			const f = selVal(freq);
			const rule = { f, n: Math.max(1, parseInt(intv.value, 10) || 1) };
			if (selVal(from) === 'c') rule.from = 'c';
			else if (f === 'w') {
				const wd = [...pop.querySelectorAll('.rs-days .rs-cell.is-on')].map((c) => +c.getAttribute('data-i'));
				if (wd.length) rule.wd = wd;
			} else if (f === 'm') {
				if (mOrdRadio.checked) {
					rule.ord = +selVal(pop.querySelector('.rs-mord'));
					rule.od = odParse(selVal(pop.querySelector('.rs-mod')));
				} else {
					const md = [...pop.querySelectorAll('.rs-mdays .rs-cell.is-on')].map((c) => +c.getAttribute('data-i'));
					if (md.length) rule.md = md;
				}
			} else if (f === 'y') {
				const mo = [...pop.querySelectorAll('.rs-months .rs-cell.is-on')].map((c) => +c.getAttribute('data-i'));
				if (mo.length) rule.mo = mo;
				if (yCheck.checked) {
					rule.ord = +selVal(pop.querySelector('.rs-yordsel'));
					rule.od = odParse(selVal(pop.querySelector('.rs-yod')));
				}
			}
			/* End Repeat: After stores the count (compiled to a date at commit);
			 * On Date parses the field (typed text goes through Thymer's own
			 * parser, the picker writes the same format) */
			until.classList.remove('rs-bad-date');
			let endMode = selVal(pop.querySelector('.rs-endsel'));
			if (endMode === 'n' && selVal(from) === 'c') {
				/* completion-counted rules cannot know future days */
				setSel(pop.querySelector('.rs-endsel'), '', [['', 'Never'], ['n', 'After'], ['d', 'On Date']]);
				endMode = '';
			}
			if (endMode === 'n') {
				rule.aftN = Math.max(1, Math.min(100, parseInt(cnt.value, 10) || 1));
			} else if (endMode === 'd') {
				const uraw = until.value.trim();
				if (uraw) {
					const up = DateTime.parseDateTimeString(uraw);
					const upp = up && up.getParts();
					if (upp && upp.year !== undefined) rule.u = upp.year * 10000 + (upp.month + 1) * 100 + upp.day;
					else until.classList.add('rs-bad-date');
				}
			}
			const tv = selVal(trailSel);
			if (tv) rule.tr = tv;
			/* forward needs an end date and a schedule-based rule; the engine
			 * quietly refuses otherwise, so make the gap visible right here */
			if (tv === 'f' && !rule.u && !rule.aftN) until.classList.add('rs-bad-date');
			/* the copy-name template rides only on forward trails (backwards
			 * chains clone each generation from the last, so a template would
			 * compound: "Hyra August September …") */
			if (tv === 'f' && this.nameTpl) rule.nt = this.nameTpl;
			this.rule = rule;
			paintRepeat();
			paintEnd();
			paintName();
			updateGrammar();
		};

		/* Push an existing rule into every control (the reverse of syncCustom) */
		const primeCustom = (r) => {
			setSel(freq, r.f, FREQOPTS); intv.value = r.n || 1; setSel(from, r.from || 'a', FROMOPTS);
			pop.querySelectorAll('.rs-days .rs-cell').forEach((c) => c.classList.toggle('is-on', !!(r.wd && r.wd.indexOf(+c.getAttribute('data-i')) >= 0)));
			pop.querySelectorAll('.rs-mdays .rs-cell').forEach((c) => c.classList.toggle('is-on', !!(r.md && r.md.indexOf(+c.getAttribute('data-i')) >= 0)));
			pop.querySelectorAll('.rs-months .rs-cell').forEach((c) => c.classList.toggle('is-on', !!(r.mo && r.mo.indexOf(+c.getAttribute('data-i')) >= 0)));
			mOrdRadio.checked = !!r.ord && r.f === 'm';
			mEachRadio.checked = !mOrdRadio.checked;
			yCheck.checked = !!r.ord && r.f === 'y';
			if (r.ord) { setSel(pop.querySelector('.rs-mord'), String(r.ord), ORDOPTS); setSel(pop.querySelector('.rs-yordsel'), String(r.ord), ORDOPTS); }
			if (r.od !== undefined) { setSel(pop.querySelector('.rs-mod'), String(r.od), ODOPTS); setSel(pop.querySelector('.rs-yod'), String(r.od), ODOPTS); }
			const endMode2 = r.aftN ? 'n' : (r.u ? 'd' : '');
			until.value = endMode2 === 'd' && r.u ? (r.u % 100) + ' ' + RECUR_MONTHNAMES[Math.floor(r.u / 100) % 100 - 1] + ' ' + Math.floor(r.u / 10000) : '';
			until.classList.remove('rs-bad-date');
			cnt.value = r.aftN || 3;
			setSel(pop.querySelector('.rs-endsel'), endMode2, [['', 'Never'], ['n', 'After'], ['d', 'On Date']]);
			paintEnd();
			setSel(trailSel, r.tr || '', TRAILOPTS);
			this.nameTpl = r.nt || null;
			paintName();
			updateGrammar();
		};

		/* Frequency, Count-from and the ordinal pickers are OUR dropdowns, not
		 * <select>: the native macOS menu renders at the system font size
		 * (unstylable — he reported the options too small) and can close without
		 * firing change, stranding focus outside the box, which was the original
		 * Enter-dead bug. A plugin menu keeps focus, keys and typography
		 * in-house. Enter always commits regardless of focus (window handler). */
		const wireSel = (el, opts) => el.addEventListener('click', () =>
			this.openSelMenu(el, opts, selVal(el), (v) => { setSel(el, v, opts); syncCustom(); }));
		wireSel(freq, FREQOPTS);
		wireSel(from, FROMOPTS);
		/* trailSel is wired below, after End Repeat exists — picking the
		 * forward trail must arm an End Repeat with it */
		/* End Repeat is Apple's shape (his screenshots): Never / After n times /
		 * On Date with a real date picker. After compiles to a date at COMMIT
		 * (occurrence #n from the committed anchor, engine-computed) so no
		 * counters ever need mutating on ticks; completion-counted rules
		 * cannot know future days, so After is absent from the menu there. */
		const endSel = pop.querySelector('.rs-endsel');
		const cnt = pop.querySelector('.rs-cnt');
		const ENDOPTS_ALL = [['', 'Never'], ['n', 'After'], ['d', 'On Date']];
		/* the ROW never grows (the Is-set-to lesson): the chip carries the
		 * whole value ("After 3 times" / "9 Sep 2026") and picking After or
		 * On Date opens a POPOVER over the field — a count box or the month
		 * picker — instead of squeezing inputs into the row */
		const paintEnd = () => {
			const v = selVal(endSel);
			const l = endSel.querySelector('.rs-sel-lbl');
			if (v === 'n') l.textContent = 'After ' + (parseInt(cnt.value, 10) || 3) + ' times';
			else if (v === 'd') l.textContent = until.value.trim() || 'On Date';
			else l.textContent = 'Never';
		};
		const endApply = (v) => {
			setSel(endSel, v, ENDOPTS_ALL);
			if (v === 'n') {
				this.openCountPop(endSel, parseInt(cnt.value, 10) || 3, (n2) => {
					cnt.value = n2;
					syncCustom();
				});
			} else if (v === 'd') {
				if (!until.value.trim()) {
					const b = (this.sel || new DateTime(new Date())).getParts();
					const d2 = new Date(b.year, b.month + 1, b.day);
					until.value = d2.getDate() + ' ' + RECUR_MONTHNAMES[d2.getMonth()] + ' ' + d2.getFullYear();
				}
				const up = DateTime.parseDateTimeString(until.value.trim());
				const upp = up && up.getParts();
				this.openMiniCal(endSel, upp && upp.year !== undefined ? upp : null, (y2, m2, d3) => {
					until.value = d3 + ' ' + RECUR_MONTHNAMES[m2] + ' ' + y2;
					syncCustom();
				});
			} else {
				until.value = '';
				until.classList.remove('rs-bad-date');
			}
			syncCustom();
		};
		endSel.addEventListener('click', () => {
			const opts = selVal(from) === 'c' ? ENDOPTS_ALL.filter((o) => o[0] !== 'n') : ENDOPTS_ALL;
			this.openSelMenu(endSel, opts, selVal(endSel), endApply);
		});
		/* the forward trail is NEVER unbounded (his call): picking it with
		 * End Repeat on Never arms "After 3 times" and opens the count
		 * popover so the bound is visible and adjustable in the same beat */
		trailSel.addEventListener('click', () =>
			this.openSelMenu(trailSel, TRAILOPTS, selVal(trailSel), (v) => {
				setSel(trailSel, v, TRAILOPTS);
				if (v === 'f' && !selVal(endSel)) {
					setSel(endSel, 'n', ENDOPTS_ALL);
					cnt.value = cnt.value || 3;
					syncCustom();
					this.openCountPop(endSel, parseInt(cnt.value, 10) || 3, (n2) => {
						cnt.value = n2;
						syncCustom();
					});
					return;
				}
				syncCustom();
			}));
		/* Name Copies: a conditional row (forward trail only) whose chip
		 * carries the whole template, edited in a popover — the End Repeat
		 * idiom, so the panel never grows */
		const nameRow = pop.querySelector('.rs-namerow');
		const nameSel = pop.querySelector('.rs-name');
		const paintName = () => {
			nameRow.style.display = selVal(trailSel) === 'f' ? '' : 'none';
			/* the chip says "Custom", never the raw template (his call — the
			 * template is token soup in a chip this small; the popover shows
			 * the real thing). A bare {title} is Off. */
			nameSel.querySelector('.rs-sel-lbl').textContent = this.nameTpl ? 'Custom' : 'Off';
			this.fit(pop);
		};
		nameSel.addEventListener('click', () => {
			this.openNamePop(nameSel, () => syncCustom());
		});
		wireSel(pop.querySelector('.rs-mord'), ORDOPTS);
		wireSel(pop.querySelector('.rs-mod'), ODOPTS);
		wireSel(pop.querySelector('.rs-yordsel'), ORDOPTS);
		wireSel(pop.querySelector('.rs-yod'), ODOPTS);
		for (const sel of ['.rs-days', '.rs-mdays', '.rs-months']) {
			pop.querySelector(sel).addEventListener('click', (e) => {
				const c = e.target.closest('.rs-cell');
				if (!c) return;
				c.classList.toggle('is-on');
				syncCustom();
			});
		}
		mOrdRadio.addEventListener('change', syncCustom);
		mEachRadio.addEventListener('change', syncCustom);
		yCheck.addEventListener('change', syncCustom);
		intv.addEventListener('input', syncCustom);
		until.addEventListener('input', syncCustom);
		/* Prime the Custom fields but keep the panel CLOSED. Opening it on load
		 * changed the box height after place() had run, which is why reopening a
		 * line that already had a rule made the box jump, and the extra fields
		 * took the focus off the text input so nothing could be typed. The rule is
		 * already summarised on the Repeat row; the panel is for editing it. */
		if (this.rule) primeCustom(this.rule);
		paintRepeat();

		show();
		this.place(pop, t);
		this.outside = (e) => {
			if (e.target.closest && e.target.closest('.rs-repmenu')) return; /* the menu is a body child now */
			/* a click anywhere else closes the repeat menu — without this, clicking
			 * back into the calendar left the menu floating over the box */
			if (this.repMenu) { try { this.repMenu.remove(); } catch (e2) {} this.repMenu = null; }
			if (this.pop && !this.pop.contains(e.target)) this.closePicker();
		};
		setTimeout(() => document.addEventListener('pointerdown', this.outside, true), 0);
		/* focus last, and once more on the next frame: laying out the repeat row
		 * can move focus, and a box you cannot type into is worse than useless */
		/* On touch the box must NOT grab the field: the keyboard would slam up
		 * over the calendar before a single day has been looked at. Tapping the
		 * field is what asks for it, and then the box climbs above the keyboard. */
		if (!rsTouch) {
			input.focus({ preventScroll: true });
			requestAnimationFrame(() => { if (this.pop === pop && document.activeElement !== input) input.focus({ preventScroll: true }); });
		} else if (window.visualViewport) {
			const vv = window.visualViewport;
			const reanchor = () => {
				/* self-removing: the box outlives no listener of its own */
				if (!document.body.contains(pop)) {
					vv.removeEventListener('resize', reanchor);
					vv.removeEventListener('scroll', reanchor);
					return;
				}
				const h = pop.offsetHeight;
				pop.style.top = Math.max(vv.offsetTop + 8, vv.offsetTop + vv.height - h - 8) + 'px';
			};
			input.addEventListener('focus', () => {
				vv.addEventListener('resize', reanchor);
				vv.addEventListener('scroll', reanchor);
				setTimeout(reanchor, 250);
			});
		}
	}

	/* A small dropdown of options under an anchor, on the repeat menu's surface
	 * (body-parented and fixed for the same overflow:hidden reason). Used by the
	 * Frequency and Count-from controls in place of a native <select>. */
	openSelMenu(anchor, items, cur, onPick) {
		this.refreshMenuColors();
		document.querySelectorAll('.rs-repmenu').forEach((m) => m.remove());
		const menu = document.createElement('div');
		menu.className = 'rs-repmenu';
		menu.innerHTML = items.map(([v, lbl]) =>
			'<div data-v="' + v + '"' + (v === cur ? ' class="rs-on"' : '') + '>' + lbl + '</div>').join('');
		document.body.appendChild(menu);
		const br = anchor.getBoundingClientRect();
		const mh = menu.offsetHeight;
		const top = br.bottom + 4 + mh > window.innerHeight - 8 ? br.top - mh - 4 : br.bottom + 4;
		menu.style.top = Math.max(8, top) + 'px';
		menu.style.left = Math.max(8, Math.min(br.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
		this.repMenu = menu;
		menu.addEventListener('click', (e) => {
			const row = e.target.closest('div[data-v]');
			if (!row) return;
			menu.remove();
			if (this.repMenu === menu) this.repMenu = null;
			onPick(row.getAttribute('data-v'));
		});
	}

	/* Native's own day-cell shape, so native's CSS lights it up:
	 * <div class="day current-month|prev-month|next-month [today] [selected]
	 * [inrange]" data-date="YYYY-MM-DD"><span class="day-inner">N</span></div> */
	/* A compact month picker for End Repeat: On Date — Thymer's OWN datepicker
	 * markup (wrapper INSIDE the popover, the doctrine) so the app styles and
	 * themes it. Carries .rs-repmenu so the box's outside-click handler
	 * treats it as one of ours. */
	openMiniCal(anchorEl, startParts, onPick) {
		this.refreshMenuColors();
		document.querySelectorAll('.rs-minical').forEach((m) => m.remove());
		const box = document.createElement('div');
		box.className = 'rs-repmenu rs-minical';
		const now = new Date();
		let vy = startParts ? startParts.year : now.getFullYear();
		let vm = startParts ? startParts.month : now.getMonth();
		const selYmd = startParts ? startParts.year * 10000 + (startParts.month + 1) * 100 + startParts.day : 0;
		const paint = () => {
			const first = new Date(vy, vm, 1);
			const lead = (first.getDay() + 6) % 7;
			let days = '';
			for (let i = 0; i < 42; i++) {
				const d = new Date(vy, vm, 1 - lead + i);
				const ymd = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
				const cls = ['day', d.getMonth() === vm ? 'current-month' : (d < first ? 'prev-month' : 'next-month')];
				if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) cls.push('today');
				if (ymd === selYmd) cls.push('selected');
				days += '<div class="' + cls.join(' ') + '" data-ymd="' + ymd + '"><span class="day-inner">' + d.getDate() + '</span></div>';
			}
			box.innerHTML = '<div class="datepicker-wrapper datepicker-compact"><div class="datepicker-calendar">'
				+ '<div class="datepicker-header"><span class="current-month" style="flex:1">'
				+ new Date(vy, vm, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
				+ '</span><span class="rs-mc-nav rs-mc-prev">‹</span><span class="rs-mc-nav rs-mc-next">›</span></div>'
				+ '<div class="datepicker-weekdays">' + DOW.map((d) => '<div class="weekday">' + d + '</div>').join('') + '</div>'
				+ '<div class="datepicker-days">' + days + '</div>'
				+ '</div></div>';
		};
		paint();
		document.body.appendChild(box);
		/* SELF-SQUARING: measure the real rendered content (fonts, UI zoom
		 * and app CSS all bend static values — seven rounds proved it) and
		 * set an exact square with the leftover distributed as equal air. */
		const squareUp = () => {
			try {
				const days2 = box.querySelector('.datepicker-days');
				const header2 = box.querySelector('.datepicker-header');
				const cells2 = box.querySelectorAll('.datepicker-days .day');
				if (!days2 || !header2 || !cells2.length) return;
				box.style.width = 'auto';
				box.style.padding = '0';
				const dr = days2.getBoundingClientRect();
				const hr = header2.getBoundingClientRect();
				const lastR = cells2[cells2.length - 1].getBoundingClientRect();
				const cW = dr.width;
				const cH = lastR.bottom - hr.top;
				const air = 17; /* his call: ~85% of the first square */
				const side = Math.max(cW, cH) + air * 2;
				box.style.width = side + 'px';
				box.style.height = side + 'px';
				box.style.paddingLeft = box.style.paddingRight = ((side - cW) / 2) + 'px';
				box.style.paddingTop = ((side - cH) / 2) + 'px';
				box.style.paddingBottom = '0';
				box.style.boxSizing = 'border-box';
			} catch (e) {}
		};
		squareUp();
		/* ABOVE the anchor row and horizontally inside the box frame (his
		 * call — dropping below the field pushed it to the screen's bottom) */
		const r = anchorEl.getBoundingClientRect();
		const frame = this.pop ? this.pop.getBoundingClientRect() : null;
		let top = r.top - box.offsetHeight - 6;
		if (top < 8) top = Math.min(r.bottom + 4, window.innerHeight - box.offsetHeight - 8);
		let left = r.left;
		if (frame) left = Math.max(frame.left + 4, Math.min(left, frame.right - box.offsetWidth - 4));
		box.style.top = Math.max(8, top) + 'px';
		box.style.left = Math.max(8, Math.min(left, window.innerWidth - box.offsetWidth - 8)) + 'px';
		const outside = (e) => { if (!box.contains(e.target) && e.target !== anchorEl) close(); };
		const close = () => { document.removeEventListener('pointerdown', outside, true); box.remove(); };
		setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
		box.addEventListener('click', (e) => {
			const nav = e.target.closest('.rs-mc-nav');
			if (nav) {
				vm += nav.classList.contains('rs-mc-next') ? 1 : -1;
				if (vm < 0) { vm = 11; vy--; }
				if (vm > 11) { vm = 0; vy++; }
				paint();
				squareUp();
				return;
			}
			const day = e.target.closest('.day');
			if (day) {
				const ymd = +day.getAttribute('data-ymd');
				close();
				onPick(Math.floor(ymd / 10000), Math.floor(ymd / 100) % 100 - 1, ymd % 100);
			}
		});
	}

	/* the After-count popover: writes through live, Enter or an outside
	 * click closes — the chip label always mirrors the value */
	openCountPop(anchorEl, current, onSet) {
		this.refreshMenuColors();
		document.querySelectorAll('.rs-repmenu').forEach((m) => m.remove());
		const box = document.createElement('div');
		box.className = 'rs-repmenu rs-countpop';
		box.innerHTML = '<label style="display:flex;align-items:center;gap:6px;padding:4px 8px;">After <input class="rs-cnt" type="number" min="1" max="100" value="' + (current || 3) + '"> times</label>';
		document.body.appendChild(box);
		this.shieldKeys(box);
		const r = anchorEl.getBoundingClientRect();
		const top = r.bottom + 4 + box.offsetHeight > window.innerHeight - 8 ? r.top - box.offsetHeight - 4 : r.bottom + 4;
		box.style.top = Math.max(8, top) + 'px';
		box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8)) + 'px';
		this.repMenu = box;
		const input = box.querySelector('input');
		this.reclaimFocus(input, box);
		input.focus();
		input.select();
		input.addEventListener('input', () => onSet(Math.max(1, Math.min(100, parseInt(input.value, 10) || 1))));
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				e.stopPropagation();
				box.remove();
				if (this.repMenu === box) this.repMenu = null;
			}
		});
	}

	/* the Name Copies popover: template field, clickable token chips, and a
	 * LIVE preview of the first two copy names — the preview is what makes
	 * the tokens understandable without a manual. Writes through on every
	 * keystroke (this.nameTpl + onChange → syncCustom); Enter or an outside
	 * click closes. */
	openNamePop(anchorEl, onChange) {
		this.refreshMenuColors();
		document.querySelectorAll('.rs-repmenu').forEach((m) => m.remove());
		const box = document.createElement('div');
		box.className = 'rs-repmenu rs-namepop';
		/* HIS mock (2026-08-10): token first, muted example after, chips in a
		 * two-column grid under a hairline. Date examples come from today so
		 * the chips double as a live legend. Clicking one inserts its token. */
		const nowD = new Date();
		const TOKENS = [
			['{title}', 'Title'], ['{week}', 'Week no.'],
			['{n}', 'Number'], ['{month}', RECUR_MONTHNAMES_FULL[nowD.getMonth()]],
			['{date}', nowD.getDate() + ' ' + RECUR_MONTHNAMES[nowD.getMonth()]], ['{mon}', RECUR_MONTHNAMES[nowD.getMonth()]],
			['{day}', String(nowD.getDate())], ['{year}', String(nowD.getFullYear())],
		];
		box.innerHTML = '<input type="text" spellcheck="false" placeholder="{title} – {month}">'
			+ '<div class="rs-name-sep"></div>'
			+ '<div class="rs-name-prev"></div>'
			+ '<div class="rs-name-hint">' + TOKENS.map(([t2, l2]) =>
				'<div class="rs-tokrow" data-t="' + t2 + '"><span class="rs-tok-t">' + t2 + '</span><span class="rs-tok-l">' + l2 + '</span></div>').join('') + '</div>'
			+ '<div class="rs-name-off">Off - copies keep the original’s name</div>';
		document.body.appendChild(box);
		this.shieldKeys(box);
		const r = anchorEl.getBoundingClientRect();
		const top = r.bottom + 4 + box.offsetHeight > window.innerHeight - 8 ? r.top - box.offsetHeight - 4 : r.bottom + 4;
		box.style.top = Math.max(8, top) + 'px';
		box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8)) + 'px';
		this.repMenu = box;
		const input = box.querySelector('input');
		/* {title} starts pre-picked (his mock): the field opens with it so the
		 * user only adds their suffix. A bare {title} still MEANS Off — copies
		 * named exactly like the original are no template at all. */
		input.value = this.nameTpl || '{title}';
		this.reclaimFocus(input, box);
		const prev = box.querySelector('.rs-name-prev');
		const preview = () => {
			const tpl = input.value.trim();
			/* active chips keep the accent (his call): every token present in
			 * the template stays lit */
			box.querySelectorAll('.rs-tokrow').forEach((row) => {
				row.classList.toggle('is-on', !!row.getAttribute('data-t') && tpl.indexOf(row.getAttribute('data-t')) >= 0);
			});
			if (!tpl) { prev.textContent = '—'; return; }
			const rule = this.rule || { f: 'd', n: 1 };
			const sp2 = (this.sel || new DateTime(new Date())).getParts();
			let anchor;
			if (sp2.year !== undefined) anchor = sp2.year * 10000 + (sp2.month + 1) * 100 + sp2.day;
			else { const nd = new Date(); anchor = nd.getFullYear() * 10000 + (nd.getMonth() + 1) * 100 + nd.getDate(); }
			let o2 = 0;
			try {
				if (rule.from !== 'c') o2 = recurNext({ ...rule, a: anchor }, anchor);
			} catch (e) {}
			if (!o2) o2 = recurAddInterval(anchor, rule.f || 'd', rule.n || 1);
			/* ONE example, on a GENERIC stand-in title (his call: real titles
			 * can be long and would break the popover again) */
			prev.textContent = recurCopyName(tpl, 'Title of Page', o2, 2);
		};
		input.addEventListener('input', () => {
			const v = input.value.trim();
			this.nameTpl = !v || v === '{title}' ? null : v;
			preview();
			onChange();
		});
		/* clicking a legend chip inserts its token at the caret. pointerdown
		 * is prevented so the click never BLURS the input — the blur/refocus
		 * dance is what left the field caret-dead after an insert (his
		 * freeze report): focus bounced through <body>, where Thymer's own
		 * capture dispatcher owns the keys. */
		const hint = box.querySelector('.rs-name-hint');
		hint.addEventListener('pointerdown', (e) => e.preventDefault());
		hint.addEventListener('mousedown', (e) => e.preventDefault());
		hint.addEventListener('click', (e) => {
			const row = e.target.closest('.rs-tokrow');
			if (!row) return;
			const tok = row.getAttribute('data-t');
			let caret;
			if (input.value.indexOf(tok) >= 0) {
				/* the chips are TOGGLES (his call): a token already in the
				 * template is REMOVED on click — every occurrence, so a
				 * hand-typed {week}{week}{week} heals in one click — and a
				 * dangling separator left at the end is tidied away */
				input.value = input.value.split(tok).join('')
					.replace(/\s{2,}/g, ' ')
					.replace(/[\s\-–—·:,.]+$/, '');
				caret = input.value.length;
			} else {
				const a = input.selectionStart == null ? input.value.length : input.selectionStart;
				const b = input.selectionEnd == null ? a : input.selectionEnd;
				input.value = input.value.slice(0, a) + tok + input.value.slice(b);
				caret = a + tok.length;
			}
			input.focus();
			input.setSelectionRange(caret, caret);
			input.dispatchEvent(new Event('input'));
			/* re-assert on the next frame — syncCustom's repaint can steal it */
			requestAnimationFrame(() => { if (document.body.contains(box)) input.focus(); });
		});
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				e.stopPropagation();
				box.remove();
				if (this.repMenu === box) this.repMenu = null;
			}
		});
		preview();
		input.focus();
	}

	/* anchor the pending rule on the committed day and compile "After n
	 * times" into its concrete end date (occurrence #1 = the anchor) */
	finalizeRule(pending, anchorYmd) {
		if (!pending) return null;
		const rule = { ...pending, a: anchorYmd };
		delete rule.mv; /* a new anchor: nothing was moved off it */
		if (rule.aftN) {
			const nth = recurNthOccurrence(rule, anchorYmd, rule.aftN);
			if (nth) rule.u = nth;
		}
		/* an UNBOUNDED forward trail must never be stored (his call
		 * 2026-08-10: without an End Repeat it would lay out forever) — the
		 * UI auto-arms an End Repeat when the trail is picked, so this is
		 * the belt-and-braces layer for typed-empty Until and old rules */
		if (rule.tr === 'f' && !rule.u) {
			delete rule.tr;
			this.toast('Forward trail needs an End Repeat — trail dropped.');
		}
		return rule;
	}

	renderCal(pop) {
		const { y, m } = this.view;
		pop.querySelector('.current-month').textContent =
			new Date(y, m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
		pop.querySelector('.datepicker-weekdays').innerHTML =
			DOW.map((d) => '<div class="weekday">' + d + '</div>').join('');

		const first = new Date(y, m, 1);
		const lead = (first.getDay() + 6) % 7; // JS weeks start Sunday, ours Monday
		const today = new Date();
		const same = (a, b) => a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
		const selD = this.sel && this.sel.getParts().year !== undefined ? this.sel.toDate() : null;
		/* while END mode is armed the HOVERED day previews the range, so the
		 * span is visible as you drag it out (his ask 2026-08-29) */
		const endD = this.rangeEnd ? this.rangeEnd.toDate()
			: (this.endMode && this.endHover ? this.endHover : null);
		const sel0 = selD ? new Date(selD.getFullYear(), selD.getMonth(), selD.getDate()) : null;

		let html = '';
		for (let i = 0; i < 42; i++) {
			const d = new Date(y, m, 1 - lead + i);
			const cls = ['day', d.getMonth() === m ? 'current-month' : (d < first ? 'prev-month' : 'next-month')];
			if (same(d, today)) cls.push('today');
			if (same(d, selD) || same(d, endD)) cls.push('selected');
			if (selD && endD && d > selD && d < endD) cls.push('inrange');
			if (selD && endD) {
				if (same(d, selD)) cls.push('rs-r0');
				if (same(d, endD)) cls.push('rs-r1');
			}
			/* picking an END: a day before the start is not a legal end —
			 * native greys it and refuses the click; ours let it through and
			 * BACKWARDS ranges were born (his report 2026-08-29) */
			if (this.endMode && sel0 && d < sel0) cls.push('rs-dis');
			const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
			html += '<div class="' + cls.join(' ') + '" data-date="' + iso + '"><span class="day-inner">' + d.getDate() + '</span></div>';
		}
		pop.querySelector('.datepicker-days').innerHTML = html;
	}

	/* Anchor under whatever the command is acting on. Parham's spec (2026-08-08):
	 * the box sits JUST BELOW the line, at the date chip's x (or where the chip
	 * will land — after the last text), so the line's text stays visible right
	 * above it. Anchoring at the CARET was wrong three ways: the caret stands
	 * wherever the cursor happens to be (box over the text), in embeds and live
	 * searches the caret lookup misses and the box fell to the panel corner,
	 * and the flip was caret-relative so it could cover the line. The LINE
	 * element is the anchor now — we always know its domGuid — searched in the
	 * ACTIVE panel first, because an embedded copy renders the same data-guid
	 * in another panel and document-order querySelector may find the wrong one.
	 * Flip goes ABOVE THE LINE, so the line is never covered in either
	 * direction. Caret and panel fallbacks remain for lineless cases, and
	 * everything clamps to the panel column + viewport at the end. */
	place(pop, t) {
		const panel = this.activePanelEl();
		const w = pop.offsetWidth || 320;
		const h = pop.offsetHeight || 400;

		const cell = panel && (panel.querySelector('.table-view-cell.is-focused')
			|| CARD_SELECTORS.reduce((f, sel) => f || panel.querySelector(sel), null));
		const domGuid = !cell && t
			? (t.kind === 'line' ? (t.line && (t.line.domGuid || t.line.lineGuid)) : t.domGuid)
			: null;
		const sel = domGuid && '.listitem[data-guid="' + domGuid + '"]';
		/* A row published by another plugin is not a `.listitem`, so it hands us
		 * its own element to anchor on (see externalTarget). Everything below
		 * then treats it like any other row: under it, flipped above when it
		 * does not fit, clamped inside its own panel. */
		const extEl = t && (t.anchorEl || (t.line && t.line.anchorEl));
		const lineEl = (extEl && extEl.isConnected ? extEl : null)
			|| (sel ? ((panel && panel.querySelector(sel)) || document.querySelector(sel)
				|| document.querySelector('.tasks-view-row[data-guid="' + domGuid + '"]')) : null);
		if (lineEl) {
			const lr = lineEl.getBoundingClientRect();
			const col = lineEl.closest('.panel');
			const colr = col ? col.getBoundingClientRect() : { left: 0, right: window.innerWidth };
			/* a TASKS-VIEW row: native opens its picker under the date chip at
			 * the row's right edge — mirror that (his screenshots) */
			if (lineEl.classList.contains('tasks-view-row')) {
				const when = lineEl.querySelector('.tasks-view-when');
				const wr = (when || lineEl).getBoundingClientRect();
				const left = Math.max(8, colr.left + 8, Math.min(wr.right - w, colr.right - w - 8, window.innerWidth - w - 8));
				let top = lr.bottom + 6;
				if (top + h > window.innerHeight - 8) top = lr.top - h - 6;
				pop.style.left = left + 'px';
				pop.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
				return;
			}
			const chip = lineEl.querySelector('span.lineitem-datetime');
			/* A provider can say WHERE on its row the box belongs — its rows have
			 * no date chip and no segment spans to find, and the row's left edge
			 * is not where the editor would put it (his screenshot: after the
			 * line's text). */
			const extX = t && (t.anchorX || (t.line && t.line.anchorX));
			/* a provider can also RIGHT-ALIGN the box (Timeline's day-click,
			 * 2026-08-28): anchorR is the x its date slot ends at, so the box
			 * lands on the same spot for every row whatever the text length */
			const extR = t && (t.anchorR || (t.line && t.line.anchorR));
			let ax;
			if (typeof extR === 'number') {
				ax = extR - w;
			} else if (typeof extX === 'number') {
				ax = extX;
			} else if (chip) {
				ax = chip.getBoundingClientRect().left;
			} else {
				const spans = this.segmentSpans(domGuid);
				const last = spans[spans.length - 1];
				ax = last ? last.getBoundingClientRect().right + 8 : lr.left;
			}
			const left = Math.max(8, colr.left + 8, Math.min(ax, colr.right - w - 8, window.innerWidth - w - 8));
			let top = lr.bottom + 6;
			if (top + h > window.innerHeight - 8) top = lr.top - h - 6; /* above the line, never over it */
			pop.style.left = left + 'px';
			pop.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
			return;
		}

		let r = null;
		if (cell) {
			const cr = cell.getBoundingClientRect();
			r = { left: cr.left, bottom: cr.bottom };
		}
		if (!r) {
			try {
				const lv = this.activeListview();
				const inPanel = lv && lv.$container && (!panel || panel.contains(lv.$container));
				const c = inPanel && lv.$carets && lv.$carets.querySelector('.listview-caret');
				const cr = c && c.getBoundingClientRect();
				if (cr && cr.top > 0 && cr.top < window.innerHeight) r = { left: cr.left, bottom: cr.top + 26 };
			} catch (e) {}
		}
		if (!r) {
			const pr = panel && panel.getBoundingClientRect();
			r = pr ? { left: pr.left + 24, bottom: pr.top + 90 } : { left: (window.innerWidth - w) / 2, bottom: 114 };
		}

		let top = r.bottom + 6;
		if (top + h > window.innerHeight - 8) top = r.bottom - h - 40; // flip above the anchor
		pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
		pop.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
	}

	/* Keep the box on screen after it changes height, WITHOUT re-anchoring it —
	 * only the top edge moves, and only if it would otherwise hang off. */
	fit(pop) {
		const r = pop.getBoundingClientRect();
		if (r.bottom <= window.innerHeight - 8) return;
		pop.style.top = Math.max(8, window.innerHeight - 8 - r.height) + 'px';
	}

	/* THE FREEZE FIX, from the bundle this time, not a guess: Thymer's key
	 * dispatcher (EL) is registered on WINDOW BUBBLE — its only registration
	 * — and forwards every unmatched key to g_focusedComponent.onKeyDown.
	 * Clicks in plugin UI map to NO Thymer component (Li returns null), so
	 * the component focus stays parked on e.g. the collection TABLE VIEW,
	 * whose handler eats Space and letters even while a plugin input holds
	 * DOM focus. That is why the template field froze in collection views
	 * but never on lines. Stopping propagation at our own surface starves
	 * the bubble dispatcher; the browser default still runs (text lands in
	 * the field), and popKeys is window CAPTURE so Enter/Escape handling is
	 * unaffected. CDP typing bypassed all of this, which is how two rounds
	 * shipped "verified" — the v0.7.1 testing trap, honored at last. */
	/* Menu surface colours, recomputed from the LIVE background: his exact
	 * #2A2A31 / #D5D4D4 on dark themes, and on light ones a surface a touch
	 * darker than the page with the theme's own foreground (the hex would be
	 * a black slab on white). Cheap enough to call on every popover open. */
	refreshMenuColors() {
		try {
			/* THE DISCRIMINATOR IS THE CLASS, not a sampled colour (live-read
			 * 2026-08-10). Two traps killed the first attempt: `document.body`
			 * has NO background at all (`rgba(0,0,0,0)`), so a luminance test
			 * on it always answered "dark" and the menus stayed dark on light
			 * themes; and `--cmdpal-bg-color` is `color(display-p3 .129 …)` on
			 * his dark theme, which no naive digit-parse survives either. The
			 * app stamps `is-dark` / `is-light` on <html> and reruns it on
			 * every theme change — that is the signal. */
			const cl = document.documentElement.classList;
			const dark = cl.contains('is-dark') || (!cl.contains('is-light') && !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches));
			document.documentElement.style.setProperty('--rs-menu-bg', dark
				? '#2A2A31'
				: 'color-mix(in srgb, var(--cmdpal-bg-color, #fff) 94%, var(--cmdpal-fg-color, #000))');
			document.documentElement.style.setProperty('--rs-menu-fg', dark
				? '#D5D4D4'
				: 'var(--cmdpal-fg-color, var(--text-color, #333))');
		} catch (e) {}
	}

	shieldKeys(el) {
		for (const t of ['keydown', 'keypress', 'keyup']) {
			el.addEventListener(t, (e) => {
				const n = e.target;
				if (n && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA')) e.stopPropagation();
			});
		}
	}

	/* belt-and-braces for the popover fields: if something yanks DOM focus
	 * to <body> or Thymer's virtual input while the popover is open, take
	 * it back — but never from a legitimate focus move into other UI */
	reclaimFocus(input, box) {
		input.addEventListener('blur', () => {
			setTimeout(() => {
				if (!document.body.contains(box)) return;
				const ae = document.activeElement;
				if (!ae || ae === document.body || ae.id === 'virtualinput-wrapper') input.focus();
			}, 0);
		});
	}

	closePicker() {
		if (this.popKeys) { window.removeEventListener('keydown', this.popKeys, true); this.popKeys = null; }
		if (this.outside) { document.removeEventListener('pointerdown', this.outside, true); this.outside = null; }
		if (this.pop) { try { this.pop.remove(); } catch (e) {} this.pop = null; }
		this.refreshMenuColors();
		document.querySelectorAll('.rs-repmenu').forEach((m) => m.remove());
		this.repMenu = null;
		this.sel = this.dayBase = this.view = this.rangeEnd = this.endHover = this.showPicker = this.cancelPicker = null;
		this.nameTpl = this.nameBase = null;
		this.endMode = false;
	}

	// ---- misc ---------------------------------------------------------------

	showShortcuts() {
		const rows = (this.timeblocks || []).map((t) => KEY_TAG(t.code.slice(5)) + '&nbsp; ' + t.label + ' &nbsp;<span style="opacity:.5">' + t.tag + '</span>').join('<br>')
			+ '<br>' + KEY_TAG(10) + '&nbsp; Clear timeblock';
		this.ui.addToaster({
			title: 'Supertask',
			messageHTML: rows
				+ '<br><br>' + this.statusChords().map((key, i) => {
				const b = ORDER_BINS.find((x) => x.key === key);
				return KEY_STATUS(i + 1) + '&nbsp; ' + (key === 'tasks' ? 'Clear status (Todo)' : (b ? b.label : key));
			}).join('<br>')
				+ '<br><br>' + KEY_NUDGE + '&nbsp; move the date one day forward / back'
				+ (this.timeOn ? '<br>' + KEY_CLOCK + '&nbsp; start or pause the clock' : '')
				+ '<br>' + KEY_BOX + '&nbsp; date box — arrows walk the calendar, Enter sets, Clear removes',
			dismissible: true,
			autoDestroyTime: 15000,
		});
	}

	toast(message, onUndo) {
		try {
			let tt = null;
			tt = this.ui.addToaster(Object.assign(
				{ title: 'Supertask', message, dismissible: true, autoDestroyTime: onUndo ? 8000 : 3200 },
				onUndo ? { primaryLabel: 'Undo', onPrimary: () => { try { onUndo(); } catch (e) {} try { tt && tt.destroy(); } catch (e) {} } } : {}));
		} catch (e) {}
	}
}
