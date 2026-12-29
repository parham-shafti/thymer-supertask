# Changelog

## v1.16.0 - 2026-12-29

- **Spirit Animals.** Finish a task or a page and one of five animals crosses the screen: a dragon that sneezes petals, a mole dazzled by its own nose, a hare that flies with its ears, a hedgehog that leaves flowers behind and the fastest snail in the world. Off until you turn them on under *Spirit Animals* in Settings.
- **Now and Then, or Every Task.** Now and Then brings one about every third task. Sub-tasks stay quiet until the last of them is done, and then the Dragonfly comes.
- **Pick your animals.** Each has its own switch, and *Play* shows it right away. They never block a click or a key, make no sound, and stand still if your system asks for less motion.

## v1.15.0 - 2026-12-28

- **Track time on tasks and projects.** Press `Ctrl+T` on a task, or click the chip after it, to start and pause a clock. The chip shows the total, and sub-tasks add up into their parent. Off until you turn on *Track Time* under Time in Settings.
- **Make any page or collection a project.** Run *Supertask: Track as Project* on it, and the time of everything inside adds up after its title. A project inside another counts in both.
- **See what the time went to.** The report shows every session with its day, times and what was done, by day, by task or across all projects, for any week, month or year. *Copy as Table* gives you a table to paste into Thymer, a document or a spreadsheet.
- **Write down what you did.** When the clock stops, a small box asks. One line and `Enter`, or ignore it.
- **Fix it afterwards.** Add a session you forgot with its date and times, change or delete one, or take the time off a task altogether.
- **The time is yours.** Every session is a row in a normal collection, Time Log, that you can filter and export.

## v1.14.0 - 2026-12-27

- **Set a page's date from inside the page.** Clicking or tapping a page's *Due Date* property now opens Supertask's date box, with repeats, times and typed dates, instead of Thymer's picker. `Enter` and `⌘⇧S` do the same while the property is selected. It follows the date property you chose under Settings > Pages; other date properties keep Thymer's picker.
- **Type a span the way you would say it.** The date box understands `today until 10 January`, `between today and 10 January`, `from 28 dec until 10 january`, `10-14 january` and `tomorrow 10am-2pm`. Before, only "to" and a plain hyphen worked.
- **The repeat symbol is back.** A Thymer update renumbered its icons, so repeating rows showed a dashed square and sub-tasks a loading symbol. Supertask now finds its icons by name, so the next update will not mix them up again.
- **A finished page stays finished.** A page whose repeat had just been removed, or a second device waking up with an older copy of the rule, could turn Done back into In Progress and move the date on. Only the device where you tick the page moves it now.

## v1.13.2 - 2026-11-15

- **Supertask works in the editor again after a Thymer update.** Thymer changed how a line knows which page it is on, so `Cmd+Shift+S` said "Put the caret on a line", and Done groups and progress bars stopped updating. All of it works again.

## v1.13.1 - 2026-11-05

- **Done keeps your indentation when the section ends in an empty line.** If the tasks under a heading were indented and the last line of the section was an empty one, a new Done group landed flush with the heading. It now sits above the empty lines, at the same level as your tasks.

## v1.13.0 - 2026-11-05

- **Moving a repeating page or task moves only that occurrence.** Push today's occurrence to tomorrow and the series keeps its rhythm: the next one comes on its usual day, and other pages made from the repeat are left alone.
- **Changing a repeat no longer reloads Supertask.** Page repeat rules now live in a hidden collection of their own, Supertask Data, instead of in the plugin's settings, so editing a rule is instant and nothing flickers.
- **Removing a date removes its repeat.** Delete the date from a task or empty a page's date field and the repeat goes with it. A cancelled repeating task without a date now lands under Done like any other.
- **Typing just a time keeps the day.** Writing "07:00" in the date box keeps the date already chosen, or today if there was none. A page never gets a time without a day.
- **⌘1-9 leaves a row with a time alone.** A row or page that has a clock time gets no timeblock; you see a short message instead. ⌘0 and the same digit again still remove a block.
- **Groups follow your indentation.** When a task under a heading is already indented, Done and the other groups are indented with it. A task no longer jumps left before settling into a group, a task you type into a grouped section is filed, and a group never gets a duplicate.
- **Pick which property holds a page's date.** Settings > Pages lets you choose the date property per collection, for collections that call it When instead of Due Date.
- **A page repeat without "Done when" follows the Checkboxes rule for every page.**
- **Settings stay in their own workspace.** With more than one workspace on the same computer, saving Supertask's settings in one could later overwrite another. Each workspace now keeps its own, and opening and closing Settings never saves anything you did not change.
- **For plugin authors:** `window.__rsRecur` can create and replace a page's rule (`put`), and `window.__rsDateBox` offers the bare calendar for another plugin's date field.

## v1.12.1 - 2026-10-08

- **The Repeat value in the date box is back to normal size.** Since v1.12.0, opening the date box on a page or task that repeats showed a huge empty green block where the rule should be. It now reads "Every year" (or whatever the rule is) on one line again.
- **Quick Capture gets the normal date box.** Opened with `⌘⇧Y` outside Thymer, Quick Capture's narrow window made the date box switch to its phone layout although you were using a mouse. The phone layout now only appears on a touch screen or in Thymer's own phone mode.

## v1.12.0 - 2026-10-06

- **Settings, redesigned.** One dialog with four pages in a side rail, **Task Status**, **Timeblocks**, **Progress Bar** and **Page Checkboxes**, in the same layout as the other plugins' settings. Shortcuts show as keys, the statuses and hashtags sit in tables with their chord on the left, and the button at the bottom reads *Save* when there is something to write and *Done* when there is not. On a narrow window it becomes a full-screen sheet with tabs.
- **The hashtag field knows every tag in your workspace.** Editing a timeblock now lists all your hashtags the moment the field gets focus and narrows the list as you type. It used to suggest only tags on lines already loaded, which could be almost none.
- **Pressing Enter under a group no longer moves your line.** Thymer now lets a heading own the lines after it, so Enter under a Done group made the new line part of that group, and Supertask lifted it out again with its indent reset. Grouping now only files a task with something on it: a plain line, an empty line or an empty task you are about to write is left where you put it. The groups also stay put while you type below them, and only move under a task once it has content and you have stopped typing.
- **Indent Grouped Tasks.** Thymer draws a heading's lines flush, so a group's tasks sat level with their roof. This new switch under Task Status, on by default, puts them one step in again, the way a Tab would. Switch it off if you prefer them flush.
- **`⌘0` clears a timeblock.** Whichever timeblock hashtag a line has, `⌘0` removes it, and on a page it empties the *Timeblock* property. The hashtags themselves run from `⌘1` to `⌘9`, and the section is called **Timeblocks**.
- **A status row added by mistake can be removed.** *Add Status* in Page Checkboxes now gives the new row an `×`.
- **For plugin authors:** Supertask publishes its repeat engine as `window.__rsRecur`, so another plugin can read a page's repeat rule, ask for its next occurrence, and take a rule away and give it back.

## v1.11.1 - 2026-09-20

- **Fixed: deleting your last configured collection hid the global rule.** With *On every Page* switched on, removing every per-collection entry in Page Checkboxes made the whole **Global Page Checkboxes** block vanish from Settings, property and status mappings and all. The settings list was returning its "no collections yet" state before the global row was built. Nothing was ever lost: the rule stayed in your configuration and kept drawing boxes the whole time, it was only this view that stopped showing it. The note about adding a collection now appears only when the global switch is off, since with it on there is no collection missing and no button to point at.

## v1.11.0 - 2026-09-20

The first public release since v1.6.0, so this is everything that arrived in between.

- **Pages get a checkbox, like todos have.** A page shown as a reference, as a row in a live query or inside a transclusion can now carry a real checkbox, driven by a property you already keep on that collection. Map the property's values onto the statuses you use and the row draws exactly as a todo of that status would, on any theme: Done, Not Done, In Progress, Important, Alert, Starred, Billable, Discuss, Blocked, Cancelled. A value you have not mapped, and an empty property, draw no box at all, so a page with no status set does not pretend to have one. Clicking the box writes the property, and it syncs like any other edit.
- **One rule can cover every collection.** Instead of wiring each collection separately, *On every Page* matches a single property **by name** across the whole workspace, which is enough when every collection calls its status the same thing. Per-collection configuration is kept while the global rule is on, and comes back untouched when you switch it off.
- **The `⌘`- and `⌃`-digit chords work on pages too, not only on lines.** `⌘`-digits write the collection's *Timeblock* property, `⌃`-digits write the mapped status, so any status is one chord away without opening the page. They resolve the same way the date commands do: the focused row in a collection view, a page row in a live query, or a line that is nothing but a reference to a page. The same chord again clears, and on a page "cleared" means the Not Done value, which is what unchecking the box gives you.
- **Ten chord slots instead of nine, holes allowed.** The chord is the position, so slot ten answers to `⌘0` and `⌃0`. An empty slot keeps its place rather than closing the gap, which is what makes `⌘0` reachable without filling the nine before it.
- **A sub-task says so when you meet it away from home.** A todo that lives under another todo reads fine on its own page, where the indentation tells you. In a live search result or in Thymer's Tasks view it arrives with no context at all, so those rows get a small glyph in front of the title, while the page itself is left alone. Like the progress bars it works on pages you have never opened: the parent is looked up in the background when the line's own page is closed.
- **Date ranges got their own mode.** `+ End date` now greys out the days before the start, previews the span as you hover, and draws one continuous band across the calendar instead of leaving two loose endpoints. An end on the same day is read as a duration: move the start and the end comes with it, so a two-hour block stays two hours.
- **Setting a date can be undone, repeats included.** The toast that confirms it carries an Undo: on a page it puts the property's previous value back, on a line it restores the segments it replaced. The one case it stands down on is a forward trail, which lays out copies that cannot be half-restored.
- **The date box has a touch shape.** On a touch device, or in a narrow window, it lays itself out for fingers instead of for a mouse.
- **A line with only a time now shows that time in the box.** It used to open with the clock hidden and *Set time* off although the row plainly read `11:00 - 12:00`.
- **Other plugins can open the date box.** Supertask publishes its picker, so a plugin rendering its own rows can open the real box on them instead of building a second one that drifts. A box opened that way knows the line it belongs to, so it shows that item's actual repeat rule rather than an empty one, and it can right-align itself under the row's own date slot.
- **The `⋯` menu on a line comes from [View Options](https://github.com/parham-shafti/thymer-view-options), a plugin of its own.** Install it and Supertask's two rows, *Order/Group Section* and *Progress Bar*, appear there. Keeping the menu separate is what buys you: **one** menu on a line that every plugin contributes to, instead of three plugins each growing a chip beside your text; everything on offer for that line in one place, with a row going accent when that feature is active, so the menu tells you what is on before you open anything; a menu that improves for everyone at once instead of version by version inside each plugin; and a filter of its own, which searches a block's whole subtree by text, hashtags and references, hides what does not match, and unfolds a match buried in a folded group.
- **Supertask is complete without it.** Every choice in the menu is also a command in the palette: `Supertask: Group by Status`, `Supertask: Group by Hashtags`, `Supertask: Group Done Tasks`, `Supertask: Order by Status` and `Supertask: Progress Bar`, plus the global switches in Settings. You simply get no `⋯` chip on the line.

## v1.6.0 — 2026-08-10

- **Progress bars follow the line everywhere it is rendered.** A bar switched on for a heading or a parent task now also shows on that line's **live search results**, on **transclusions** of it, and in Thymer's **Tasks view** — same bar, same count, no extra setup.
- **…and they survive a reload, and pages you have never opened.** A bar can only be counted from the line's sub-tasks, and those load with the page they live on — so on the surfaces above, where the line's home page is usually closed, there was nothing to count and no bar appeared. Counts are now remembered between sessions, and any line rendered somewhere without one has its page fetched in the background and counted there. This is what makes the two global switches mean what they say: every heading, and every todo with sub-tasks, wherever it shows up.
- **The `⋯` menu now appears on any line showing a bar**, however the bar got there. It used to require having switched that line on by hand, so anything lit by a global switch had no way back into the menu to turn it off, or to set grouping and ordering. A heading with no tasks under it still shows nothing.
- In the Tasks view the bar sits **tight under the line's location** instead of a row's height below it.
- Settings written on one device are no longer ignored by another when both were saved in the same moment, which could leave a switch reading as on while doing nothing.
- **Two switches instead of one**, in a new *Progress Bar Toggles* section at the top of Settings: **On every heading** and **On every todo with sub-tasks**. The old single switch only ever lit headings; parent todos can now have their own default. A section's `⋯` menu or **Supertask: Progress Bar** still overrides both.
- The Settings heading shows the **running version**.
- Switching theme no longer rescans the workspace on every keystroke. The watcher was listening to a class attribute Thymer rewrites constantly while you type and select; it now watches the theme itself, debounced.

## v1.5.2 — 2026-08-10

- Progress bars: the unfilled part of the bar is readable again on dark themes. v1.5.1 darkened both halves; only the filled half was meant to change.
- The global progress-bar switch has its own box at the top of Settings, named **Global Progress bar** — it was buried inside Task Status Settings.

## v1.5.1 — 2026-08-10

- Progress bars sit **darker in dark themes**, against an almost-black track. The fill now follows your accent colour directly; it used to be mixed with the text colour, which brightened it on dark themes and darkened it on light ones.
- **Progress bar** moved to the top of a section's `⋯` menu, above a divider, and is highlighted while it is on.
- The `⋯` button now also appears on a heading that only has a progress bar, so you can always get back in to switch it off. Turning ordering off leaves the button in place while the bar is still on.
- Switching theme re-measures the `⋯` button and the bars instead of leaving them at their old positions.

## v1.5.0 — 2026-08-10

- **Progress bars.** A heading can show a bar for the tasks beneath it, with the count beside it. Opt in per section from its `⋯` menu or with **Supertask: Progress Bar** on the caret's section, or switch it on for every heading in Settings.
- A heading counts its **direct** tasks. A sub-checklist stays its own business — unless that parent task has a bar of its own, in which case its numbers roll up into the heading too. Put the caret on a task with sub-tasks and run the same command to give it one.
- Canceled tasks count as resolved, so a section with nothing left to do reaches the end of the bar.

## v1.4.5 — 2026-08-10

- **Menus follow the theme.** The date box's dropdowns kept their dark surface after a switch to a light theme. The theme is now read from the app's own light/dark marker (the previous check sampled a background that is transparent, so it always answered "dark"), rechecked whenever the theme changes and again every time a menu opens.
- The **unit label** next to the interval ("day", "week") was nearly invisible on light themes; it now takes the box's own text colour.
- **Repeat rules clean up after themselves.** Trashing a repeating page retires its rule, and its laid-out copies with it.

## v1.4.4 — 2026-08-10

Everything below is new since v1.0.0.

### Repeating pages

- **Pages repeat, not just todos.** The date box on a page — from a collection view, a page reference or a live search — carries the full Repeat rule. Because every collection names its fields differently, the Custom panel asks which **date field** the rule drives, and optionally which **status field + value** means done and what that status should **reset to**. When that value lands on the page, the date advances and the status resets. Your last choices are remembered per collection.

### Leave a trail

- **Keep Done Copies** — ticking leaves the finished task exactly where it stood, with its date, backlinks and history intact, while a fresh copy carries the repeat to the next occurrence.
- **All Occurrences** — the whole series is laid out up front as real tasks or real pages, so a year of rent is visible and summable today. The series stays reconciled: shorten the end date and the surplus copies go, extend it and the missing ones appear; completed copies are history and are never touched. Editing the rule from any copy edits the whole series. Capped at 100.
- **Name Copies** — laid-out occurrences can name themselves from a template, so twelve identical "Rent" pages become *Rent – September*, *Rent – October*, … Tokens for the title, the occurrence number, and the copy's own month, date, day, week and year; everything else in the template is literal text, so the separator is yours. The original always keeps its own name, and renaming it later never ripples into the series.
- **End Repeat** now offers Never, After *n* times, or On Date with a compact month picker.

### Everywhere else

- **Windows and Linux key commands**, audited against Thymer's own keymap and Electron's accelerators: hashtags on `Ctrl+1`–`Ctrl+9`, statuses on `Alt+1`–`Alt+9`, nudges on `Alt++`/`Alt+-`, the date box on `Ctrl+Shift+S`. Settings and the shortcuts card show the chords for your platform.
- **Thymer's Tasks view is a first-class surface** — every shortcut and the date box work on the focused row there, not just in the editor.
- Typing in the plugin's own fields is no longer swallowed by the view behind them.
- Many refinements across the date box, its menus and Settings.

## v1.0.0 — 2026-08-08

First public release.

- **Keyboard hashtags** — `⌘1`–`⌘9` tag the caret's line with your own hashtags (timeblocks, priorities, contexts — configurable in Settings). Same key again clears. Tags are swapped in place, never shuffled to the end of the line.
- **Task status from the keyboard** — `⌃1`–`⌃9` set the caret line's status: In Progress, Important, Alert, Starred, Billable, Discuss, Blocked, Clear, Done. Same chord again clears.
- **Dates without the mouse** — `⌃+` / `⌃−` nudge a date one day; `⌘⇧S` opens a date box with a month calendar, Thymer's own date parser (`tomorrow`, `next monday`, `week 10`…), time toggle, end dates and a Clear button. Works on a todo's own date, on a page's Due Date from collection views, and inside live searches.
- **Repeating tasks** — a Repeat rule on any dated todo (daily/weekly/monthly/yearly plus a full custom grammar: weekday sets, month days, ordinals like "the last Friday", end dates). Ticking a repeating task un-ticks it and moves it to the next occurrence, either on the schedule or counted from completion.
- **Group and order sections** — per heading (the `⋯` menu) or globally (Settings): group tasks under status roofs (Starred … Done, with Done starting collapsed and canceled sinking below done), group by your own hashtags in `⌘`-digit order, or keep a flat list sorted by status. Untagged/unflagged tasks can gather under a Todo roof. Tasks arriving from anywhere — moved in, captured, typed — file themselves.
