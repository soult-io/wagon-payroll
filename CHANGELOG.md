# Changelog

All notable changes to this project will be documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.44.0] - 2027-01-02

**After you upgrade:** upgrading changes no amounts. The W-2 changes listed below
under Added and Changed are only for 2026 and later. If you've already marked
your 2026 W-2s as filed, the app's next daily check can send emails that it
didn't send before: one to employees whose W-2 online is different from the one
you filed, with a corrected W-2 online, and one to you about W-2s it didn't send.
The email to you about W-2s on hold can be new too: it covers more employees than
before. If the W-2s you filed were wrong, contact support before you upgrade. If
you haven't marked them as filed, only the email to you about W-2s on hold can be
new.

**Going back to an older version:** you can go back to 1.43.2 as long as you
haven't done any of these for a 2026 or later W-2 in this version: printed it
with "Print W-2 as filed", selected "Mark own copies as given", or saved
"Recompute worksheet" after you marked the year as filed. If you have, contact
support first. The older version doesn't know about these records. It could send
an employee a second W-2, or give out one that's different from the one you
filed. To go back further, read the same part under 1.43.0 too.

### Added

- **The app tells you whose W-2 it didn't send (PAY-316)** — this is for a year
  you've marked as filed, and for employees whose Delivery shows electronic. If
  an employee's W-2 in the app doesn't match the one you filed, or the app can't
  tell, it doesn't send it. Now a note on the W-2/W-3 page names them and says
  what to do. You also get an email, with reminders around the due date.
- **Print a W-2 as you filed it (PAY-317)** — if an employee wasn't given their
  W-2 and the one in the app is now different, select "Print W-2 as filed". You
  first compare the details with your own copy of what you filed. Give or mail
  the print, then select "Mark given on paper" and enter the date. The reminders
  about that employee then stop. If the app can't print it, it tells you why.
- **Record that you gave out your own copies (PAY-317)** — did you give an
  employee your own copies of the W-2 you filed, not a print from the app? Where
  the button shows, select "Mark own copies as given" and enter the date. The
  reminders about that employee then stop. Made a mistake? Select "Take back
  this record".
- **A wrong W-2 online is corrected after you file (PAY-303)** — if an employee
  got a W-2 online, you then fixed an amount, a state detail or your EIN, and you
  marked the year as filed before the corrected W-2 went out, they used to keep
  the wrong one. Now the app posts the W-2 you filed, marked CORRECTED, and
  emails them. It does this once, usually by the next morning, and only while the
  W-2 in the app still matches the one you filed. If it can't reach them online,
  they need it on paper instead. If they no longer work for you, they need it on
  paper too. The W-2/W-3 page tells you.

### Changed

- **No new W-2 that's different from the one you filed (PAY-317)** — once you've
  marked the year as filed, the app no longer prints a W-2 with changed amounts
  for an employee who was in your filing.
- **"Recompute worksheet" can stop an employee's W-2 (PAY-303)** — if you save it
  for a filed W-2/W-3 and it changes an employee's amounts, state boxes or EIN,
  or removes them, the app gives out no new W-2 of that year for them. It can't
  tell which W-2 Social Security (SSA) has. The window now warns you before you
  save. If it has happened, contact support.
- **The email about W-2s on hold covers more employees (PAY-316)** — it now also
  counts employees whose Delivery shows electronic if their W-2 was only printed
  or downloaded, but never sent by us or marked as given.

### Fixed

- **The app always uses light colors (PAY-195)** — on a device set to dark mode,
  some parts of the app turned dark while the pages stayed light.
- **"Today" on the W-2/W-3 page is your company's date (PAY-317)** — it follows
  the time zone set for the app (`APP_TZ`). Before, it was the date on your
  device. In "Mark as filed", the calendar now opens only when you select its
  button, so you can type the filing date without it in the way.

### Known limits

- The app doesn't make Forms W-2c (corrected W-2s for a year you've already
  filed). If a W-2 you filed was wrong, the employee usually needs one.
- When the app compares a W-2 with the one you filed, it doesn't compare the
  employee's name, address or Social Security number, or a state number that was
  blank when you filed. Check those yourself.
- While an employee's W-2 is on hold, or the app has none for them any more, they
  usually can't download the one that was online before. If they ask for it and
  you've marked the year as filed, give them your own copy of the W-2 you filed.
  If you haven't marked it as filed, the app can't print that W-2 while it's on
  hold. Fix the hold first, or contact support.
- Use "Recompute worksheet" on a filed W-2/W-3 only to make the app's record match
  what you really filed. Compare each employee's W-2 first, not only the totals.
  If an employee's details would change, contact support before you save. Saving
  the old details again doesn't undo it.

## [1.43.2] - 2026-12-30

**After you upgrade:** there's nothing to do. Upgrading changes no amounts. This
version changes only emails about W-2s for 2026 and later, and the record of who
got theirs online. The first of those emails can go out on January 1, 2027.

**Going back to an older version:** you can go back to 1.43.1 at any time. To go
back further, read the same part under 1.43.0 first.

### Fixed

- **The "your W-2 is ready" email also goes out when a W-2 is ready late
  (PAY-295)** — once the app had finished sending a year's W-2 emails, it
  usually didn't email an employee whose W-2 was ready only after that, for
  example because you issued their only pay run of that year late. Now an
  employee whose Delivery shows electronic gets the email within a day after
  their W-2 is ready, up to October 15 of the year after the tax year, or the
  next business day if that's on a weekend.
- **After you mark the year as filed, the app checks the W-2 first (PAY-295)** —
  if an employee's Delivery shows electronic, the app's daily check sends their
  first W-2 email only if the amounts, EIN and state details on the W-2 match
  what you marked as filed. It doesn't compare names, addresses, Social
  Security numbers, or a state number that was blank when you filed. If you
  printed the W-2 or they downloaded it earlier with other details, the email
  says that the W-2 was corrected.

### Changed

- **Clearer steps when a W-2 is on hold (PAY-295)** — once the app had finished
  sending a year's W-2 emails, the warning about W-2s on hold told you to tell
  the employee yourself. Now it says who gets our email and whose W-2 you need
  to print and hand out. If a hold clears only on the due date, print that W-2
  and give it to the employee that day.

### Known limits

- This is about employees whose Delivery shows electronic. If their W-2 fails
  the check described above, or the app doesn't know which EIN you filed with,
  the daily check sends them no email, and the app doesn't tell you so. After
  you mark the year as filed, look at the W-2/W-3 page:
  - If it says "Not yet given", or "Printed" but you never handed it out, give
    them a copy of the W-2 you sent to Social Security (SSA).
  - "Online since" can also mean that they downloaded the W-2 but got no email
    from us. If the W-2 in the app is different from the one you sent, give them
    a copy of the one you sent.
  - Use your own copy of what you sent. A W-2 you print from the app now may be
    different.
  - You must give or mail employees their 2026 W-2s by February 1, 2027. If
    that date has passed, give them the copy right away.
- If the W-2s you sent to SSA had a wrong EIN, or a wrong employee name, Social
  Security number or amount, employees also need a Form W-2c (a corrected W-2).
  The app doesn't make Forms W-2c.

## [1.43.1] - 2026-12-29

**After you upgrade:** there's nothing to do. Upgrading changes no amounts,
corrects no W-2s and sends no emails.

**Going back to an older version:** you can go back to 1.43.0 at any time. To go
back further, read the same part under 1.43.0 first.

### Fixed

- **The app finishes its work before it stops (PAY-312)** — when the app was
  restarted or upgraded, it was cut off after 10 seconds, even in the middle of
  something. An email that had just gone out could then be sent a second time.
  Now the app first finishes what it's doing, including the email it's sending.
  Emails still waiting go out after the restart. This upgrade itself still stops
  the older version the old way.

### Known limits

- Work that takes longer than about 7 seconds is still cut off when the app
  stops. If that is an email, it can go out twice. Other scheduled work runs
  again later.

## [1.43.0] - 2026-12-27

**After you upgrade:** before January 1, check that your business name and
address are right under Config → Company. From that day, the app can post 2026
W-2s online for employees who agreed to that. Upgrading changes no amounts,
corrects no W-2s and sends no emails.

**Going back to an older version:** you can go back to 1.42.0. If you told the
app that an old business name or address was wrong, first wait until the
corrected W-2s are online, and until you've handed out the paper ones and marked
them as given. Then don't change the name or address in the older version. Don't
go back to 1.42.0 if you told the app by mistake that the old one was wrong,
printed a corrected W-2, and then fixed your answer. Don't go back to 1.41.0 or
older if you changed your business name or address after you gave out a W-2 or
marked a year's W-2s as filed. Also don't go back that far if you changed one of
them and then recorded a W-2/W-3 filing dated before that change. The older
version could send employees a corrected W-2 they don't need, or tell you to
hand one out.

### Added

- **The app asks why your business name or address changed (PAY-304)** — if you
  change one of them after you gave out W-2s that show the old one, or may show
  it, the app asks before it saves: was the old one wrong on the W-2s, or was it
  right when you gave them out? It asks only about years you haven't marked as
  filed, and not if you change only capital letters or extra spaces. If both
  changed, it asks about each. If you're not sure, nothing is saved, and the app
  tells you how to find out. If those W-2s had no complete address, there's no
  question about the address: when you add the address and confirm, the app
  makes corrected W-2s.
- **Corrected W-2s after a mistake in your business name or address (PAY-304)**
  — if you say the old one was wrong, the app makes a corrected W-2, marked
  CORRECTED, for each employee it knows was given a W-2 with it, for years you
  haven't marked as filed. Employees who get their W-2s online usually get it by
  the next morning, with an email. For the others, print it, give it to them,
  and select "Mark given on paper". If the old one was right at the time, the
  W-2s you gave out keep it, also after you mark the year as filed.
- **What to do if the name or address changed after you filed (PAY-304)** — if
  the business name or address in the app is no longer the one from your filing
  date, the W-2/W-3 page now says so. It explains what to do if you moved or
  changed the name, and what to do if the W-2s you filed were wrong.

### Changed

- **Corrected W-2s you still owe after filing (PAY-304)** — this is for a name
  or address that you told the app was wrong, on or before your filing date. If
  an employee still has a W-2 with the wrong one when you mark the year as
  filed, they can still get a corrected W-2. It shows the name and address the
  app had on your filing date. The app posts it online, lists the employee as
  needing a paper copy, or both. If the W-2s you filed had the wrong name or
  address too, contact support right away, before the corrected ones go out. If
  other details on that W-2 may no longer match what you filed, the app makes no
  new copy and tells you to contact support.
- **Your address can't be left incomplete (PAY-304)** — once you've given out a
  W-2 for a year you haven't marked as filed, the company page doesn't save
  without a complete business address. It needs address line 1, city, state, ZIP
  and country.

### Known limits

- Your answer counts for every W-2 with the old name or address. If it was right
  for some employees and wrong for others, contact support before you save.
- If the app can't tell which name or address a W-2 shows, it doesn't correct
  that W-2 only because the name or address was wrong. The W-2 is marked "Check
  business name and address", and the W-2/W-3 page tells you what to do. This
  includes W-2s you gave out before a name or address change that you made in an
  older version.
- The app doesn't make Forms W-2c (corrected W-2s for a year you've already
  filed). If the W-2s you filed had a wrong business name or address, employees
  need a Form W-2c.

## [1.42.0] - 2026-12-27

**After you upgrade:** before January 1, check that your business name and
address are right under Config → Company. From that day, the app can post 2026
W-2s online for employees who agreed to that. If you change your business name
or address after a W-2 has gone out, the app doesn't ask you why and doesn't
make a corrected W-2 for that change. Upgrading changes no amounts and sends no
emails.

**Going back to an older version:** you can go back to 1.41.0, with one
exception. Don't go back if you changed your business name or address, then
recorded a W-2/W-3 filing dated before that change, and then gave out a W-2 for
that year. The older version could mark that W-2 as corrected, or tell you to
hand out a corrected copy, when the employee doesn't need one.

### Added

- **The app tells you which W-2s may show an old business name or address
  (PAY-304)** — if your business name or address changed after you gave out a
  W-2, and before you marked that year as filed, the W-2 is marked "Check
  business name and address". Changing only capital letters or extra spaces
  doesn't count. A note explains what to do if the old one was right when you
  gave out the W-2, and what to do if it was wrong. Employees who can download a
  marked W-2 in the app see a short line under it. It says the employer's name
  or address may be different from an earlier copy.

### Changed

- **A filed year keeps your business name and address (PAY-304)** — once you've
  marked your W-2s as filed, the W-3 and the W-2s for that year show the business
  name and address that were in the app on your filing date. Before, they always
  showed the ones on file today. One exception: you changed them after the filing
  date and gave out a W-2 before you recorded the filing. That employee's W-2
  keeps the name and address it was given with, unless you changed them again
  before you recorded the filing. If the app can't tell which ones were there on
  the filing date, it shows the ones on file now. Under the W-3, it tells you so.
- **"Mark as filed" explains a changed name or address (PAY-304)** — you can
  record the filing if only your business name or address is different from what
  you sent. The window now says so, and which ones the app records.
- **Clearer advice about a paper Copy A with old figures (PAY-304)** — check the
  VOID box at the top of the form and don't send it, unless a correct W-2 is on
  the same page. Then send the whole page. Before, the app told you to write
  VOID on it.

### Known limits

- The app can't tell whether an old business name or address was a mistake or
  was right at the time. If a W-2 is marked and the old one was a mistake, follow
  the note on the W-2/W-3 page.
- If you change your business name or address after you've marked a year as filed,
  the app doesn't mark that year's W-2s or show the note. If the W-2s you filed
  had a mistake in the name or address, employees need a Form W-2c.
- The app doesn't make Forms W-2c (corrected W-2s for a year you've already
  filed).

## [1.41.0] - 2026-12-25

**After you upgrade:** there's nothing to do. This version changes no amounts.
If someone had the "Mark as filed" window open during the upgrade, they may need
to reload the page.

**Going back to an older version:** once you've answered the new questions about
the W-2s you sent, don't go back to an older version. It could put your EIN in
box 15 where you told the app there was no number, or a different one, or put
W-2s on hold.

### Added

- **The app asks what was on the W-2s you sent (PAY-304)** — if the app had no
  EIN for your company on the day you filed your W-2s, and you added one later
  in version 1.39.0 or newer, "Mark as filed" now asks what box b showed: the
  EIN on file now, no EIN (or "Applied For"), or a different one. For New York
  and Illinois, from tax year 2026 on, it also asks about the state number in
  box 15, unless you entered a number for that state that applies to that year.
  You see your answers once more before anything is recorded. If you're not
  sure, nothing is recorded, and the app tells you where to look. After you
  record the filing, a message says what was recorded and what to do if
  something was wrong.

### Changed

- **You can now record more New York and Illinois filings yourself (PAY-304)** —
  before, if you filed before your EIN was in the app, a W-2/W-3 filing with New
  York or Illinois tax could be refused. If box 15 showed only your EIN, or no
  number, you had to contact support. Now you can record it in the app in most
  cases.
- **A state number that was blank when you filed stays blank (PAY-304)** — if
  you tell the app that box 15 had no New York or Illinois number, that year's
  W-3 and Copy D keep it blank, even though your EIN is on file now. An employee
  who already has a W-2 from the app with that number on it keeps that W-2, as
  long as nothing else on it changed. A New York or Illinois number left blank
  when you filed also no longer puts that year's W-2s on hold if the state tax
  on them changes later.
- **Clearer advice about a missing New York or Illinois number (PAY-304)** — for
  a year you marked as filed, the app now says the number is usually your EIN,
  plus any extra digits the state gave you, and when employees need a Form W-2c
  (a corrected W-2). The app doesn't make Forms W-2c.
- **More care when the app doesn't know which EIN you filed with (PAY-304)** —
  in most cases, W-2s you already gave out are no longer marked as changed only
  because the EIN is different. If one is marked as changed, for example because
  an amount changed, the app tells you to contact support instead of offering a
  corrected copy.
- **If someone else already recorded the filing (PAY-304)** — the "Mark as filed"
  window now closes, and the page shows the filing as filed.

### Known limits

- The app records what you tell it. It doesn't check with Social Security (SSA)
  what you sent.
- If you say box b showed a different EIN, the app doesn't save that EIN. If you
  say box b showed no EIN or a different one, and box 15 showed a number for New
  York or Illinois, the app doesn't save that number either, even if it's the
  EIN on file now. Keep your own copy of what you sent.
- You can't change your answers in the app after you record the filing. If one
  was wrong, contact support.

## [1.40.0] - 2026-12-24

**After you upgrade:** there's nothing to do. This version changes no amounts,
and you can go back to 1.39.0.

### Added

- **The app tells you when the EIN it recorded with your W-2 filing isn't the one
  on file now (PAY-304)** — when you mark your W-2s and W-3 as filed, the app
  records the company EIN it had on your filing date. If you changed or added
  your EIN after that date, a message now opens right after you record the
  filing. It says what to do if you sent Social Security (SSA) a wrong EIN or
  none. If you changed your EIN, it also says when there's nothing to fix. You
  also get a message if the app records the EIN as not known. The message stays
  open until you close it, and it isn't shown again.

### Changed

- **Fuller advice after you change or add your EIN (PAY-304)** — for a year you
  already marked as filed, the message now also covers payroll tax returns and
  unemployment reports you sent to a state. If you changed an EIN that was
  wrong, it covers your Forms 941 too.
- **The "Mark as filed" window stays open while it saves (PAY-304)** — you can't
  close it by accident while the app records the filing and uploads your
  confirmation PDF.

### Known limits

- The app compares dates, not times. If you file, change your EIN later the same
  day, and only then mark the W-2s as filed, the app records the new EIN and
  shows no message.
- If you leave the page right after you record the filing, you may not see the
  message. The filing is still recorded.
- You can't change the EIN recorded with a filing in the app. If it doesn't match
  what you sent, contact support.

## [1.39.0] - 2026-12-24

**After you upgrade:** you can fix a mistyped company EIN in the app again, or
add one that was missing. For those two cases, the warning in 1.38.0 no longer
applies. If your business got a new EIN, talk to a tax professional before you
change it in the app.

**Going back to an older version:** once you've changed your EIN in this version,
or entered your first one, don't go back to an older version. It could send
employees a corrected W-2 with nothing new on it.

### Added

- **Fixing a mistyped EIN now corrects the W-2s you already gave out (PAY-299)**
  — if you change your company EIN before you mark the year as filed, the app
  makes a corrected W-2 for everyone whose W-2 shows a different EIN. Employees
  who get their W-2 online usually have it by the next morning, and the app
  emails them. You print and hand out the paper copies. It works the same way if
  you gave out W-2s with no EIN and add it later. If you left your New York or
  Illinois account number blank, the corrected W-2 shows the new EIN there too.
  If you already sent the W-2s to Social Security (SSA), mark the year as filed
  before you change your EIN. If you haven't, wait until everyone has their
  corrected W-2 before you mark it as filed.
- **The app asks why your EIN is changing (PAY-299)** — if you already gave out
  W-2s for a year you haven't marked as filed, it saves a different EIN only to
  fix a number that was typed wrong. If your business got a new EIN, it tells
  you not to change it yet, because W-2s for wages paid under the old EIN
  usually keep it. If you gave out W-2s for such a year and the app has no EIN
  for you, or can't read the one it has, it asks you to confirm instead. If it
  couldn't read the old one, employees may get a corrected W-2 even if you type
  the same number. If you gave out no W-2s for such a year, the app saves the EIN
  without asking.

### Changed

- **A filing you record later keeps the EIN you had on the filing date
  (PAY-299)** — if you change your EIN after you filed your W-2s with SSA, and
  only then mark the year as filed, enter the date you really filed. The app
  records the EIN it had on that date. If it can't tell which one that was, it
  may refuse the filing or record the EIN as not known.
- **Your W-2s for a filed year aren't corrected when you change your EIN
  (PAY-299)** — the app tells you what to do if you filed them with a wrong EIN.
  It doesn't make Forms W-2c or W-3c.

### Known limits

- If you changed your EIN in an older version after you gave out W-2s for a year
  you hadn't marked as filed, the app doesn't know that those W-2s show the old
  number. It doesn't correct them for that change, and they show the newer
  number when they are opened again. The same goes for W-2s of a year you marked
  as filed before version 1.35.0.
- Forms 941, 940 and 1099-NEC always print the EIN the app has now, also when
  you print them again for an earlier period.

## [1.38.0] - 2026-12-23

**Before you upgrade:** until part two of PAY-299 is released, don't change your
company EIN in the app once you've given out a W-2, and don't add one if it was
missing when you gave out W-2s. The app can't fully correct W-2s for that yet,
and copies you already gave out can show the new number when they are opened
again. If the app says it can't read your EIN, you can type the same number in
again.

### Added

- **Groundwork for correcting the EIN on W-2s (PAY-299)** — this is the first of
  two parts. Part two will record EIN changes and make corrected W-2s when you
  fix an EIN that was typed wrong. This release corrects no W-2 on its own. It
  adds one database table.

### Changed

- **A year you marked as filed keeps the EIN you filed with (PAY-299)** — its
  W-2s and W-3 no longer switch to a new EIN if you change it later. This works
  for years where the app saved the EIN when you marked them as filed (version
  1.35.0 or later).

### Fixed

- **Typing the same state account number again no longer corrects W-2s in most
  cases (PAY-294)** — if you type the number that an employee's latest W-2
  already shows, they keep that W-2 as long as nothing else on it changed.
  Before, removing a number and typing it again, for example, made a corrected
  W-2 that looked the same. This also covers the same number saved under another
  "Use from tax year", and your EIN typed in for New York or Illinois when the
  app already uses it there. Some employees can still get a corrected W-2 if the
  same number was saved more than once in an earlier version, or if some W-2s
  show your EIN as a number you typed and others show it because the app filled
  it in. A different number still makes corrected W-2s for the years it applies
  to. You can't change the number for a year you marked as filed.

## [1.37.0] - 2026-12-22

### Added

- **Send W-2s without a state account number you don't have yet (PAY-222)** — a
  W-2 on hold only because a state's account number is missing or can't be
  printed no longer has to stay on hold. For tax year 2026 and later, you can
  choose to send that year's W-2s with the state's number left blank in box 15.
  The state's wages and tax still show, and you can then download the W-3 and
  mark the W-2/W-3 as filed. W-2s you already gave out with the number on them
  stay as they are. If you add the number before you file with SSA, the app
  makes corrected W-2s. The app can't add the number after you mark the year as
  filed. The W-2 reminder emails, which stop 30 days after the due date, also
  tell admins when a number is still missing.

### Changed

- **One W-2 on hold no longer holds everyone's W-2 email (PAY-222)** — for tax
  year 2026 and later, employees with a login whose W-2 is ready get their W-2
  email even while another W-2 is on hold. The email says the W-2 is ready to
  download or, for employees who get theirs on paper, that you will give them a
  paper copy. An employee whose W-2 is on hold gets the email after the hold is
  fixed, if they have a login. A problem that affects the whole year still holds
  the email for everyone. The reminder email and the W-2 page now say which
  employees need a printed copy from you.

### Fixed

- **An employee keeps a W-2 that shows your state account number if you remove
  that number (PAY-222)** — if the W-2 showed no tax withheld for that state,
  the app made a corrected W-2 with the number left blank. It no longer does
  that when nothing else on the W-2 changed. If you type the number in again
  before you mark the year as filed, the app still makes a corrected W-2, even
  if the number is the same.

### Security

- **Stricter check of where a change comes from (PAY-297)** — the app refuses
  changes requested by other websites, and some requests could get past that
  check. If you run the app yourself, we recommend this update.

## [1.36.0] - 2026-12-20

### Added

- **An email when a W-2 is on hold and the due date is coming (PAY-222)** — if
  the app can't make a W-2 yet and someone still has to get theirs, admins get a
  reminder in early January, again at 14, 7, 3 and 1 days before the due date
  and on the day, then weekly for up to 30 days. It names each W-2 on hold, says
  how to fix it, and gives an earlier date to aim for because a few states word
  their deadline earlier. The app counts a W-2 as given once you print it, so
  hand over the ones you print. You can turn the email off in your notification
  settings.

### Fixed

- **The W-2 page no longer tells you to keep back every W-2 when only some are
  on hold (PAY-222)** — W-2s that aren't on hold are still due to employees on
  time, so the page now says you can print and hand them out. If the app can't
  confirm the other W-2s are right, it says to contact support first.

## [1.35.0] - 2026-12-19

### Added

- **Each employee's W-2 amounts are kept when you mark your W-2/W-3 as filed
  (PAY-236)** — the app now saves the W-2 amounts it has for every employee at
  that moment. If payroll or a setting changes later and you need to send a
  corrected W-2 (Form W-2c), the earlier amounts are still on record. Before
  you mark it as filed, check that the app's figures match what you sent to
  Social Security. W-2s you already marked as filed are covered only for 2025
  and earlier, and only if you had one employee that year. The app doesn't fill
  in Form W-2c or show these saved amounts yet, so keep a copy of the W-2s and
  W-3 you filed for at least 4 years.
- **The name, Social Security number and EIN are kept as filed too (PAY-291)**
  — when you mark your W-2/W-3 as filed, the app also saves each employee's
  name and Social Security number and your company's EIN. The forms for
  correcting a W-2 (Forms W-2c and W-3c) can ask for the ones you reported
  before. Changes you make after that don't affect the saved copy. Before
  you mark it as filed, check that they match what you sent to Social Security,
  and enter the date you actually filed. If a name or number was changed in the
  app after that date but before you marked it as filed, the app saves it as not
  known instead of guessing. For W-2s you marked as filed before this version,
  all three are not known, so use your own copy. Social Security numbers and
  the EIN are stored encrypted.

### Fixed

- **A filing date in the future is refused (PAY-291)** when you mark a tax form
  as filed.
- **Marking a W-2/W-3 as filed now tells you what to fix (PAY-291)** if the app
  can't read a saved Social Security number or your EIN.

## [1.34.0] - 2026-12-18

### Added

- **2026 Form 940 (PAY-209)** — you can now download your 2026 federal
  unemployment (FUTA) return as a filled-in copy of the official 2026 Form
  940. The 2026 return is due February 1, 2027.

### Fixed

- **The Form 940 page now matches the form (PAY-287)** — the page lists the
  same numbered lines as the official form, with the same amounts as the
  filled PDF, and says which lines the app doesn't fill in for you. Before,
  if you didn't get the full state unemployment credit, line 8 showed more
  than the form's line 8 (with no credit at all, your whole FUTA tax). The
  filled PDF already had the right amounts, and the help now points you to
  it.
- **Lines with nothing to report are left blank on the Form 940 PDF
  (PAY-287)** — the IRS asks for blank lines, not 0.00. No amounts change. If
  you download a return you already filed, those lines now show blank
  instead of 0.00.
- **The tax settings page** no longer calls the net FUTA rate "Form 940 line
  8".

## [1.33.0] - 2026-12-04

After upgrading, run the seed step once (`node dist/cli/seed.js`, see
docs/deployment.md) to install the 2027 tables. It is safe to re-run.

### Added

- **2027 federal tax tables (PAY-183)** — payrolls paid in 2027 use the 2027
  federal income tax brackets and standard deduction, and Social Security
  stops at the new 2027 wage base of $192,300. Medicare, the extra Medicare
  tax over $200,000, and FUTA are unchanged. Payrolls paid in 2026 keep the
  2026 tables.
- **2027 tax tables for 18 states (PAY-187)** — California, Colorado, Iowa,
  Missouri, Nebraska, New York, Pennsylvania, South Carolina and Virginia,
  plus the states with no income tax on wages (Alaska, Florida, Nevada, New
  Hampshire, South Dakota, Tennessee, Texas, Washington and Wyoming). Other
  states will be added as each one publishes its 2027 tables. Until then, a
  2027 payroll for an employee who works in one of those states waits, and
  the app tells you which state is missing.
- **2027 1099-NEC threshold** — contractors paid $2,100 or more in 2027 get a
  1099-NEC (it was $2,000 for 2026). If you already set a 2027 amount
  yourself, yours is kept.

### Fixed

- **Deposit and filing due dates in the morning check** now always use the
  day the check runs for. Nothing changes for you: the check already runs
  each morning on the right day.

## [1.32.0] - 2026-12-03

### Added

- **Reminder when a payroll is approved but not issued (PAY-275)** — if a
  payroll's pay date has come or passed and it's still not issued, admins get
  a daily email listing those payrolls, and the dashboard shows a warning
  with a link to each one. Until a payroll is issued, the employee has no
  payslip for it and it isn't counted in your tax deposits or filings. You
  can turn the email off under My settings.
- **Payrolls issue themselves on the pay date (PAY-275)** — approve a payroll
  before its pay date and it's issued automatically on the morning of the
  pay date, at about 7:40 a.m. Admins get one email listing what was issued,
  as a reminder that each employee must have the money on that date. If a
  payroll can't be issued, it stays approved and you get an email saying why
  and what to do. A payroll from an earlier month, or one whose tax period
  has ended, is never issued automatically: it stays in the daily reminder
  for you to issue. An "Issue now" button is there if you pay early.

### Changed

- **Approving on or after the pay date also issues the payroll (PAY-275)** —
  the button reads "Approve and issue" and asks you to type ISSUE to confirm,
  because the payslip becomes final and the employee can see it. The dialog
  reminds you that approving records the employee as paid on the pay date;
  if they were paid on a different day, void the payroll and generate it
  again with the real date.
- **Issuing after the pay date** now says the same thing: issuing records the
  employee as paid on the pay date shown.

## [1.31.0] - 2026-11-11

### Added

- **Sign in with a passkey (PAY-259)** — use your fingerprint, face, or
  device PIN instead of typing a password and code. Add, rename, or remove
  passkeys under My settings → Sign-in and security. Your password and
  authenticator app still work as before, and an admin reset removes a
  user's passkeys. Passkeys need a secure (https) address; see
  [docs/passkeys.md](docs/passkeys.md).
- **Passkey offer and sign-in column (PAY-267)** — right after signing in with
  a password and code, the dashboard offers to add a passkey. "Not now" hides
  it for 30 days and "Don't ask again" hides it for good. Admins can see who
  has passkeys in a new Sign-in column under Settings → Users.
- **Emails when a passkey changes (PAY-259)** — you get an email when a
  passkey is added to your account or removed in My settings, showing the
  device, network address, and time. If it wasn't you, the email says what to
  do.
  These emails can't be turned off.
- **My settings link for admins (PAY-269)** — an admin who isn't on payroll
  now has a My settings link in the menu, for email notifications, passkeys,
  password, and sessions. The page is now titled "My settings" for everyone,
  so it's easy to tell apart from the admin Settings page.

### Changed

- **Recompute worksheet dialog (PAY-251)** — the dialog now names the form and
  quarter you're about to change, and lists each changed figure by its form
  line, such as "Line 5c — Taxable Medicare wages", in dollars.

### Fixed

- **Form 941 line 1 (PAY-254)** — the number of employees now comes from the
  pay period that includes the 12th of the quarter's last month (March 12,
  June 12, September 12, or December 12), as the form asks. It used to look at
  the quarter's first month.
- **Form 941 line 5d (PAY-98)** — Additional Medicare Tax now appears on line
  5d. It was always withheld correctly, but the form showed it on line 7
  instead. This only affects employees paid more than $200,000 in a year.
- **The My payroll menu (PAY-269)** — clicking My payroll now opens the menu.
  Before, it did nothing.

Form 941 fixes apply to returns not yet marked as filed. Returns you've
already marked as filed stay exactly as they are.

### Security

- **Sign-in checks (PAY-259, PAY-261)** — every session must now have come
  through a full sign-in with a code or a passkey. "Remember this device"
  requests can no longer skip the authenticator code. If you're signed in
  during the update, you may need to sign in once more.
- **Sign-in library update (PAY-258)** — updated to a version with a security
  fix. Wagon Payroll doesn't use the affected feature.

## [1.30.2] - 2026-10-15

### Fixed

- **Form 941 Social Security and Medicare wages (PAY-247)** — lines 5a and
  5c now show the wages you actually paid, and the tax on them is figured at
  the form's rates. The cent or two that comes from rounding each paycheck now
  shows on line 7 (fractions of cents), where the IRS expects it. Before, the
  rounding was hidden by nudging the wages up, so line 5c could show a dollar
  or so more in wages than you paid.
- **Correcting a filed return's record (PAY-248)** — "Recompute worksheet" on
  a filed form now saves exactly the figures you checked in the preview. If
  anything changed in between, nothing is saved and the preview shows the new
  figures. The dialog also reminds you that this changes the app's record
  only: a return you filed with a mistake is corrected with the IRS (for
  Form 941, that is Form 941-X).

## [1.30.1] - 2026-10-09

### Security

- **Two-step sign-in is always required (PAY-240)** — every account now
  needs its authenticator-app code to use Wagon Payroll, and it can no longer
  be switched off from inside the app. If an account ever ends up without
  its code set up, it can't open anything until an admin resets it, and the
  person sets it up again.

### Changed

- **README (PAY-244)** — the repo's front page now says plainly that Wagon
  Payroll isn't ready yet for other companies to run, and lists its current
  limits.

## [1.30.0] - 2026-10-08

### Added

- **Missing tax tables notice (PAY-103)** — payroll needs a set of tax tables
  for each year (the yearly rates used to work out paycheck taxes): one for
  federal and one for each state your employees work in. If a year's tables
  aren't installed, admins now see a notice at the top of the Dashboard and
  Payroll pages and get an email: from December 1 for the coming year, and
  right away for the current year. You get one email per missing table per
  year. Until the federal tables are installed, no payroll drafts are made
  for pay dates in that year. If only some states are missing, only employees
  who work in those states are held, and everyone else is paid as usual.
  Payrolls already issued aren't affected. The notice stays up until the
  tables are installed. Each admin can turn the email off under
  My payroll → Settings ("Tax tables not installed").
- **A record of every W-2 you give out (PAY-223)** — each time a W-2 is
  posted online, printed or handed over on paper, the app now keeps a
  permanent copy of its figures that can't be changed or deleted. This
  includes W-2s you gave out before this update, as long as their figures
  haven't changed since. If a W-2 is corrected, the original is kept, and
  each version an employee was given online stays available to them until
  their access ends. Picking a version on the Payslips and W-2/W-3 pages
  comes in a later update.

### Changed

- **Payroll drafts use your company's time zone (PAY-103)** — the monthly
  draft now follows the date in your company's time zone, not the server's
  clock, so drafts at the turn of a month or year land in the right period.

## [1.29.0] - 2026-10-05

### Added

- **W-2 delivery consent, updated terms (PAY-208)** — the W-2 section of the employee's Payslips page now spells out the terms for getting W-2s online: paper is the default, what the agreement covers, how to withdraw
  and that a paper copy can be asked for at any time, who to contact, what
  you need to open a W-2, and when it's posted and how long it stays. To
  agree, the employee opens a test PDF and types the code shown in it.
  Employees who agreed to the earlier terms get W-2s for 2026 and later on
  paper until they agree again, and get one email asking them to review the new terms (sent once the W-2 contact is filled in). A new "W-2 contact" on Config → Company (name, phone, email and a mailing address, or the company address) must be filled in before anyone can agree. Saving a change to it, or to the company address it uses, emails the new details to everyone who gets W-2s online. The yearly W-2 email can no longer be turned off. Employees who get W-2s online get it with the subject "IMPORTANT TAX RETURN DOCUMENT AVAILABLE"; everyone else gets a notice that their W-2 will be given to them on paper. Withdrawals are confirmed by email (or by you in writing if the employee has no sign-in), and the W-2/W-3 page lists employees whose "W-2 is ready" email couldn't be sent, until you record a paper copy. The employee page shows how each employee gets their W-2, and you can record a withdrawal they asked for in writing.
- **Change an employee's sign-in email (PAY-208)** — admins can change it
  from the employee page; old invite and reset links stop working, the
  employee is signed out everywhere, and both addresses get a notice.
- **Former employees keep their online W-2s (PAY-217)** — when you end an
  employee's job, they can still sign in to download the W-2s you gave them
  online, until October 15 of the year after that W-2's tax year (the next business day if that's a weekend), or 90 days after a corrected W-2 is posted if that's later. That
  is all they can see: no payslips, profile or requests. Once the last of
  those dates passes, their sign-in turns off by itself. If a W-2 they got
  online is corrected after they leave, the corrected copy is posted for them
  online with the usual email, and you also give them a paper copy. The W-2/W-3
  page lists the former employees who can still get that year's W-2 online,
  whether they can sign in, and lets you mark a paper copy handed. Employees disabled before this update stay signed out; give them their W-2s on paper.

### Changed

- **Re-enabling an employee (PAY-217)** — turning a former employee back to
  active no longer clears a lockout or an unfinished sign-in setup; it only undoes the sign-in block that ending the job added. Ending a job now also cancels any unused invite or reset link, and Reset and Unlock in Settings → Users are refused once a former employee's online W-2 access has ended.

### Fixed

- **Federal deposits count across the quarter (PAY-226)** — a federal
  deposit that was more than its month's taxes now covers a short month in
  the same quarter, the way the IRS applies deposits (most recent month
  first). An extra "overdue" deposit is no longer shown when the quarter is
  already paid in full. Deposits still to pay that the quarter already covers are marked Replaced and leave the Tax deposits list, and admins who were emailed about an extra deposit get a short "no payment needed" email. Only deposits you record as made count as paid, so an overdue deposit is no longer treated as paid; an overdue amount now goes up or down when payroll for its month changes.

## [1.28.0] - 2026-10-04

### Added

- **2026 Forms W-2 and W-3 (PAY-116)** — the official 2026 IRS forms are
  bundled, so 2026 W-2s and the W-3 can be downloaded from January 2027.
  Boxes 15–17 show each state's wages and tax, two states per W-2. An
  employee who worked in more than two states gets an extra W-2 with only
  the extra state lines (federal amounts stay on the first). The W-3 shows
  the number of W-2 forms and the state totals. A W-2 whose state account
  number or EIN can't be read, or doesn't fit on the form, is put on hold
  instead of failing.
- **Corrected W-2 copies (PAY-206)** — if a W-2 changes after your employee
  already has it, and before you mark your W-2s as filed, the app marks their
  new Copies B, C and 2 "CORRECTED". Employees who get their W-2 online get an
  email that the corrected copy is ready. For employees on paper, the app
  tells you who needs a corrected copy so you can print it, hand it over, and
  mark it given. If they have a login, they also get an email that it's on
  the way. If an employee switches from online to paper, W-2s already posted
  online stay downloadable until October 15 of the next year (the next Monday
  if that's a weekend).
- **Late payroll (PAY-193)** — if you issue a payroll after its pay date's
  quarter has ended (or after its month has ended, in states that have a
  monthly return), the app first asks you to confirm the amount that reached
  your employee's bank and that the state returns for that period aren't
  filed yet. It explains what happens next: your totals and any returns you
  haven't filed are updated, any extra tax deposit is added, and your
  employee gets a corrected W-2 if needed. If you've marked that quarter's
  Form 941, or that year's Form 940 or W-2s, as filed, or you say a state
  return for that period is filed, the payroll isn't issued, and the app
  explains how to correct the filing outside Wagon Payroll.
- **Year-end warning (PAY-193)** — from December 1, your dashboard and each
  unissued payroll remind you to issue this year's payrolls by December 31 so
  they count in this year. After the new year, the reminder stays until your
  first year-end tax return is due and shows that date.
- **Deposit shortfalls (PAY-193)** — if a payroll adds tax to a period whose
  deposit you already made, or whose due date already passed, the app adds a
  separate deposit for the difference instead of changing the earlier one.
  Every admin gets an email, and Tax deposits shows the amount and due date.
- **W-2 state lines on the W-2/W-3 page (PAY-116)** — each W-2 shows its state
  wages and state tax (boxes 15–17), and where its state number comes from.
  A new "State tax check" compares the state tax on your W-2s with your
  issued pay runs, and shows what you marked as deposited. The W-3 table
  shows the number of W-2 forms and boxes 15–17. "How to file" lists what
  each state on your W-2s expects, and explains W-2s for employees who
  worked in more than two states.
- **More W-2 holds (PAY-116)** — a W-2 whose saved Social Security number or
  address can't be read is put on hold with a clear next step, instead of
  failing to download.
- **Safer state number changes (PAY-116)** — before you change a state
  account number that is already on W-2s you gave out, the app tells you how
  many employees get a corrected W-2. Saving the same number again changes
  nothing and sends no corrected W-2s.
- **Tax deposits and filings in the export API (PAY-197)** — two new
  read-only endpoints for your accountant's tools:
  `GET /api/export/tax-deposits` lists each payroll tax deposit with its
  amount in cents, due date, status, deposit date and EFTPS acknowledgment
  number; `GET /api/export/tax-filings` lists each 941, 940 and W-2/W-3
  filing with its saved worksheet and any IRS notice adjustments. Same
  export token as the payroll-runs export; every call is logged. See
  `docs/export-api.md`.

### Changed

- **The W-3 is a records copy (PAY-116)** — the page now says the W-3 is for
  your records: Business Services Online makes the W-3 you file from the
  W-2s you enter. Hold messages point to the real settings (Config →
  Company), and employees see help for two-up W-2 pages.

## [1.27.0] - 2026-10-02

### Changed

- **Payroll follows the pay date (PAY-173)** — a run's tax tables, tax year
  and year-to-date totals now come from its pay date, not its period start.
  W-4 and state withholding choices are read as of the pay date (or the
  period end, if earlier). A federal W-4 exemption ends on February 16 of the
  next year unless a new W-4 is filed. Deposits, the 941 quarter and the W-2
  year already followed the pay date; now the paycheck math does too.
- **W-2 and W-3 figures are exact to the cent (PAY-162)** — boxes 1–6 and the
  W-3 totals are added up in whole cents instead of decimal numbers. Printed
  figures for past years do not change.

### Added

- **Safer approve and issue (PAY-173)** — a draft that is out of date
  (something it depends on changed after it was made) can't be approved or
  issued until it is generated again. Payrolls must be issued in the order
  they are paid. A payroll whose pay date is in a year that has already ended
  can't be issued yet; the message explains what to do and never asks you to
  change the date.
- **W-4 dates checked (PAY-173)** — a W-4's start date must fall in the range
  the IRS allows from the date it was filed. When a requested date is outside
  it, the app suggests a date and fills it in; nothing is moved without you
  seeing it. A filed date in the future is refused.
- **W-2 checks (PAY-162)** — a W-2 whose Social Security or Medicare tax
  doesn't fit its wages, or that has a negative amount, is held: it can't be
  printed or downloaded, the W-3 waits, and employees aren't told their W-2
  is ready until it is fixed. Missing federal tax settings for a year block
  that year's W-2s with a clear message.
- **Where employees live and work (PAY-163, PAY-120)** — record each
  employee's home state and locality (New York City, Yonkers, Maryland
  counties). A read-only check lists who would be affected by local taxes the
  app doesn't handle yet. Nothing is blocked yet.
- **State tax account numbers (PAY-116)** — enter each state's employer
  account number on Config → Company. Numbers are stored encrypted and shown
  masked. They will print in W-2 box 15.

### Fixed

- Approving, issuing and voiding the same employee's payroll at the same
  moment can no longer overwrite an issued payroll (PAY-173).
- An invalid `APP_TZ` setting now stops the server at startup with a clear
  message instead of failing every issue later (PAY-173).
- Impossible dates such as 2026-02-30 are refused instead of returning a
  server error (PAY-163).

## [1.26.0] - 2026-09-26

### Fixed

- **State tax deposits no longer count months twice when a state's schedule
  changes (PAY-91, spec 23)** — when a state moved between monthly and
  quarterly deposits (for example after loading the 2026 schedules for CA,
  NC, NY or MD), months 2 and 3 of the quarter stayed open next to the
  quarter row, and if month 1 was already paid the quarter amount was never
  updated. The deposit sync now rebuilds each state's quarter from what was
  withheld and what was already paid: unpaid months merge into one quarter
  row, the quarter row shows only what is left to pay, and a move back to
  monthly splits the quarter into months. Deposits already marked as paid
  are never changed. Rows that were replaced get the new status "Replaced"
  and drop out of lists, totals, reminders, the calendar and the overdue
  check. Federal deposits and 941 line 13 are unchanged.

### Added

- **Clearer state deposit screens (PAY-91)** — a replaced row shows
  "Replaced · nothing to pay here" and links to the row to pay; open rows
  show "Already paid · Left to pay"; one "Overpaid" chip marks a
  state-quarter where more was paid than owed; "Check with {State}" notes
  appear where the state's crediting of earlier payments is unclear.
  Prose uses state names, and the jurisdiction column shows
  "California (CA)".
- **New admin email (PAY-91)** — "{State} tax deposits for {Q} need
  checking" is sent at most once a day per state and quarter when the
  deposit sync cannot settle that state's rows. It carries no amounts. The
  other states and federal rows still update.

### Changed

- **Calendar labels for state deposits (PAY-91)** — state rows read
  "California deposit due — Q3 2026" (monthly states "Illinois deposit due
  — July 2026") instead of the "941" label, under one "Tax deposits" legend
  entry. Federal rows keep "941 deposit due — August 2026".
- **Only the new image names are published (PAY-68 step 3)** — images are
  published only as `ghcr.io/soult-io/wagon-payroll` and
  `ghcr.io/soult-io/wagon-payroll-verify`. The old names (`payroll-app`,
  `payroll-app-verify`) got their last release tag at v1.25.0; existing
  tags remain pullable. Operators still on the old name must switch their
  `image:` lines.
- **Developer tooling (PAY-92, PAY-93)** — a money-path test-gap audit
  (`plan/test-gap-audit-2026-09.md`, docs only); StrykerJS mutation testing
  for the engine and the server's deposits and filings code, run weekly by
  `.github/workflows/mutation.yml` with a baseline in
  `plan/mutation-baseline-2026-09.md`; a pnpm patch for Stryker's vitest
  runner, and the Dockerfile now copies `patches/` into the build stage so
  the image install applies it. No change to the app.

### Upgrade notes

- **One migration:** `packages/db/drizzle/0022_gorgeous_omega_sentinel.sql`
  adds `period_kind` (month | quarter, default month), the status
  `superseded` with `superseded_at`, a partial unique index on
  (jurisdiction, period_start, period_kind) over rows that are not
  superseded, and CHECK constraints including `amount >= 0`. Existing rows
  become `period_kind = 'month'` with no value change. Checked against
  previous-release data by test T16 in
  `apps/server/test/state-deposit-transitions.test.ts`: v1.24-shape rows
  migrated from 0021 are byte-identical after 0022. **Preflight before
  deploy:** `SELECT count(*) FROM tax_deposits WHERE amount < 0` must
  return 0 (QA: 0, checked 2026-09-26). Apply it only through
  `drizzle-kit migrate` (the `app-migrate` one-shot), which runs it in one
  transaction.
- **The deposit sync now rewrites existing state rows:** it recomputes the
  amount, due date and status of pending and overdue STATE rows (spec 23
  D4). Deposited rows and federal rows are unchanged. Checked against
  previous-release data by T17 (v1.24 rows + 0022 + seed + sync give the
  correct Q3 rows; federal rows identical) and T28 (941 Q3 line 13 is
  unchanged at 1,721.28 with replaced rows present).
- **Loading the 2026 state schedules (`seed.js`)** no longer causes the
  double count. But state deposit rows still tell owners to pay on
  eftps.gov (PAY-105). **Do not run `seed.js` on prod until PAY-105
  ships.**
- **Image names:** from this release, images are published only as
  `ghcr.io/soult-io/wagon-payroll` and `ghcr.io/soult-io/wagon-payroll-verify`.
- **Authenticator apps:** enrollments made before v1.25.0 keep the label
  "Payroll". No action needed.

## [1.25.0] - 2026-09-26

### Added

- **Projected filing dates on the calendar (PAY-51, PAY-52)** — the admin
  calendar now shows upcoming filings before their `tax_filings` row exists:
  the quarterly 941 (generation date and due date) and the annual W-2/W-3
  and 940 (due date; W-2/W-3 also its Jan 1 generation date), for any
  period with at least one issued run. They use a dashed purple style and
  disappear once the real filing row exists.
- **Per-state deposit due-date schedules (PAY-48)** — state `tax_deposits`
  due dates now come from a per-state schedule in a new
  `state_deposit_schedules` table, seeded for 2026 from verified official
  sources: CA, NC, NY quarterly (last day of the month after the quarter),
  MD quarterly (15th of the month after the quarter), IL monthly (15th of
  the next month). Quarterly states get one deposit row per quarter, shown
  as `Q3 2026` in the list, detail view, and reminder emails. States without
  a schedule keep the federal convention (15th of the next month). Weekend
  dates roll forward; holidays do not.
- **Deposit detail view improvements (PAY-37)** — record a payment
  ("Mark as deposited") from the deposit detail page; the EFTPS reference
  card shows the tax year and quarter to pick on eftps.gov; the breakdown
  shows Social Security and Medicare as combined employee + employer rows,
  as EFTPS asks for them. The total is unchanged.
- **Manual workflow to copy old image tags to the new name (PAY-69)** —
  `.github/workflows/ghcr-copy-legacy-tag.yml` copies a tag published
  before the rename from `ghcr.io/soult-io/payroll-app(-verify)` to
  `ghcr.io/soult-io/wagon-payroll(-verify)` by digest, refuses to overwrite
  a tag that points elsewhere, and checks the digest after the copy.
  See `docs/deployment.md`.

### Changed

- **Tax deposits table is easier to read (PAY-38)** — the period shows as
  `Oct 2025` (quarters as `Q3 2025`), due dates stay on one line, the
  Deposited column shows only the date with the EFTPS confirmation behind
  a **View confirmation** action, and Period, Jurisdiction, Amount, Due
  date, Status, and Deposited sort both ways.
- **The app is now called Wagon Payroll (PAY-66, spec 22)** — the tab title,
  header, login page, new authenticator enrollments, and emails use the
  product name from one setting, `BRAND_NAME` (default "Wagon Payroll"),
  served to the web app by `GET /api/runtime-config` (now
  `{ appEnv, brandName }`). `TOTP_ISSUER` stays as an optional override and
  otherwise follows `BRAND_NAME`. Emails lead with the employer's name
  (subject `<company> — <topic>`) and name the product only as the sender:
  "Sent by Wagon Payroll on behalf of <company>". Security emails now say
  "contact <company>" instead of "contact your administrator". The pay-verify
  page is titled "Wagon Payroll QA verification". Payslip and invoice PDFs
  are unchanged.
- **Authenticator apps:** accounts enrolled before this release keep the
  label "Payroll" in the authenticator app. Their codes keep working; no
  action or re-enrollment is needed.
- **Container images have new names (PAY-68)** — the repository is now
  `soult-io/wagon-payroll`, and images are published as
  `ghcr.io/soult-io/wagon-payroll` (app) and
  `ghcr.io/soult-io/wagon-payroll-verify` (pay-verify site). The old names,
  `ghcr.io/soult-io/payroll-app` and `ghcr.io/soult-io/payroll-app-verify`,
  get the same tags in parallel for one release and then stop receiving new
  tags (existing tags stay pullable). **Operators:** switch your `image:`
  lines to the new names. The container name `payroll-app` is unchanged.
- **QA seed gives the sample employee a work state (PAY-49)** — the QA
  fixture now assigns Ada an Illinois work-state election, so seeded QA runs
  show state withholding and IL deposit rows. QA data only; production is
  not affected.
- **QA tooling (PAY-54, PAY-78, PAY-79)** — the pay-verify QA dashboard
  marks flaky, never-run, and not-run results, shows CI and nightly results
  separately, is bound to the tested commit, and shows per-step screens and
  a walkthrough video for each journey; five live-QA journeys run in
  ordinary CI; the verify image build is sturdier and backfills dropped
  runs. No change to the app.

### Upgrade notes

- **One additive migration:** `packages/db/drizzle/0021_puzzling_bishop.sql`
  creates the table `state_deposit_schedules`. The `app-migrate` one-shot
  applies it automatically. The table starts empty, and while it is empty
  every state keeps the federal convention (monthly, due the 15th of the next
  month).
- **Do not load the state deposit schedules yet (known issue PAY-91).** Running
  `seed.js` fills the table. For a quarterly state (CA, NC, NY, MD) that
  already has monthly deposit rows in the current quarter, the deposit sync
  then counts months 2 and 3 of that quarter twice, and the quarter row keeps
  the earlier monthly due date. Wait for the fix before running `seed.js` on
  an existing installation.
- **Existing state deposit rows keep their due dates.** The deposit sync sets
  a due date only when it creates a row.
- **Authenticator apps:** existing enrollments keep the label "Payroll".
- **Image names:** new images are `ghcr.io/soult-io/wagon-payroll` and
  `ghcr.io/soult-io/wagon-payroll-verify`. The old names
  (`ghcr.io/soult-io/payroll-app`, `-verify`) also get this release, then
  stop receiving new tags.

## [1.24.0] - 2026-09-22

### Added

- **pay-verify static QA dashboard (PAY-44/PAY-45, spec 17)** — a PII-free
  static site rebuilt nightly from the emitted QA result summary: latest
  overall pass/fail with timestamp/commit, run-history trend, per-suite
  breakdown (e2e, unit/integration, tax fixtures), rich per-journey e2e
  cards, and tax-worksheet correctness cards (940/941, FUTA, state
  withholding) shown as expected-vs-actual, plus a deep link to the full
  HTML report. Published as `ghcr.io/soult-io/payroll-app-verify`; the
  dashboard defaults to dark mode.

### Fixed

- **Filter dropdowns show their default "All …" label (PAY-42)** — the
  status/form/jurisdiction filters on the Payroll runs, Tax filings, and
  Tax deposits admin lists rendered blank on load. PrimeVue wipes null and
  empty-string Select models at mount (`$formDefaultValue` watcher +
  `findNonEmpty`), so `value: null`/`""` "All …" options never matched.
  The query-backed filters now bind through a `useSelectAll` adapter with a
  non-empty `SELECT_ALL` sentinel; URL/bookmarkable-filter semantics
  (PAY-17) are unchanged.
- **pay-verify site build is resilient to a missing summary artifact** —
  the dashboard build no longer fails when a nightly hasn't emitted a
  summary yet.

## [1.23.0] - 2026-09-21

### Added

- **Per-state tax deposit rows (PAY-47)** — completes the deferred PAY-9 D2
  half. The daily deposit sync now derives per-state monthly `tax_deposits`
  rows from issued runs' frozen snapshots (`inputs.state.workState`),
  summing `state_withholding` per state per month alongside the existing
  federal 941 rows. Same idempotency rules: pending rows recompute on
  late-issued runs, deposited/overdue rows are never rewritten, and months
  with zero/no state withholding produce no row.
- **Jurisdiction filtering on the deposits admin API** —
  `GET /api/admin/tax-deposits?jurisdiction=` accepts `federal` or a
  2-letter uppercase state code. The deposit detail endpoint returns a
  single `state_withholding` breakdown entry for state rows with runs
  scoped to that state; federal detail is unchanged.
- **Jurisdiction filter in the Tax Deposits UI** — dropdown backed by the
  route query (like the other PAY-17 filters, options derived from loaded
  data), plus friendly jurisdiction labels (`Federal` vs state code) in the
  list and the deposit detail header.

State deposit due dates currently follow the same 15th-of-following-month
convention as federal deposits; per-state due-date schedules are a
documented follow-up.

## [1.22.0] - 2026-09-21

### Added

- **Per-state income-tax withholding, phase 2 (PAY-13)** — full state coverage
  and the employee self-service flow:
  - **2026 seed data for all 50 states + DC**: 48 new
    `state-taxes/<ST>-2026.json` seed files — 39 income-tax states + DC with
    official-source citations (incl. mid-2026 legislative updates: AR HB 1001,
    GA HB 463, IN 2.95%, KY 3.5%, NC 4.09%, WV SB 392, HI lump-sum allowance),
    plus explicit `kind='none'` rows for the 8 no-income-tax states. Rules
    that don't fit the engine's config shape are encoded as the closest
    documented fit (exceptions tracked on the Plane issue; MD county tax is
    the loudest omission).
  - **80 golden fixture tests** (`payroll-state-all.test.ts`) cross-checked by
    an independent Python implementation of the documented engine semantics
    (`scripts/gen-state-golden.py`).
  - **Employee state-election change requests**, mirroring the PAY-8 W-4
    flow: shared `stateElectionPayload` schema (exempt ⇒ no allowances/extra,
    same rule as the admin route), `state_election` request type end to end —
    DB check constraint migration, append-only INSERT into
    `state_withholding_elections` on admin approval, effective-date guard,
    audit + outbox notifications, wizard type card + form, payload rendering,
    and the admin current-vs-proposed diff.
  - **Export API per-jurisdiction breakdown**: each exported run carries
    `stateJurisdiction` (the work state frozen in the run snapshot; `null`
    for legacy flat-rate runs), the JSON response totals
    `stateWithholding.byJurisdiction` for state quarterly filings, and the CSV
    gains a trailing `state_jurisdiction` column (existing column positions
    unchanged).
  - **QA E2E employee journey** (ephemeral): wizard submit → admin approve →
    election on the State tax tab → generate/approve/issue → payslip shows
    the computed state withholding (golden $195.93 for the IL scenario).

### Fixed

- The change-request wizard now merges `effectiveFrom` into the submit
  payload for `w4`/`state_election` — the server validates the key inside the
  payload before the top-level value overrides it, so W-4 web submits were
  failing with `invalid_payload`.

## [1.21.0] - 2026-09-21

### Added

- **Per-state income-tax withholding, phase 1 (PAY-13)**: effective-dated
  state withholding computed from the employee's work state, beside the
  legacy flat-rate path (bit-identical for runs without a work-state row).
  New tables `state_tax_configs` / `state_tax_brackets` (jurisdiction
  `<state>` or `<state>:<filing_status>` with fallback, mirroring
  `federal:<status>`; `kind='none'` is the explicit zero-tax row so an
  unconfigured work state fails run generation loudly with
  `no_state_tax_config`), `employee_work_states` (effective-dated work
  location), and `state_withholding_elections` (generic IL-W-4 / DE 4 union:
  regular + estimated-deduction allowances, per-period extra withholding,
  state-only exempt). The engine's new `computeStateWithholding` implements
  the annualized EDD Method B / IL-700-T formula method (wage-base allowance
  deductions, bracket walk, per-allowance credits, low-income exemption, CA
  alt values at 2+ allowances); ENGINE_VERSION 0.3.0, snapshot template 1.2.0
  freezes `inputs.state`. Seeded: IL 2025/2026 (IDOR IL-700-T, 4.95%,
  $2,850/$2,925 allowances), CA 2026 (EDD 26methb.pdf Method B with per-status
  Tables 5/6/7 brackets, SD $5,706/$11,412, LLX $18,896/$37,791, credit
  $168.30, AWAID $1,000), TX 2025/2026 (explicit none) — validated against
  EDD worked Examples E/F and IDOR's IL-700-T example. Admin routes manage
  state config (+ atomic bracket replace), work-state assignment (closing the
  previous window), and elections, all with audit_events; the config page
  gains a "State taxes" tab and the employee detail page a "State tax" tab
  (work-state history + elections). Employee-initiated state change requests
  and further states are phase 2.

## [1.20.0] - 2026-09-20

### Added

- **Admin calendar (PAY-40)**: a month-grid view at /admin/calendar
  aggregating every company date obligation into read-only, colour-coded
  events that link to the matching detail view. The admin-only
  `GET /api/admin/calendar?year=&month=` endpoint aggregates, date-sorted:
  projected paydays from the current pay schedules (company default +
  per-employee overrides), actual payroll-run pay dates (void excluded),
  contractor recurring-invoice generation days (`last_day` / fixed) and the
  following-month payment-due days (template `starts_on`/`ends_on` window
  mirrored from the daily sweep), tax deposit due + deposited dates
  (linking to the PAY-36 deposit detail), filing deadlines + filed dates
  (941 quarterly / 940 / W-2/W-3), and W-8BEN/W-8BEN-E form expiries. All
  date handling is date-only — no timezone math. The grid is Sunday-first
  with adjacent-month days muted, today highlighted, prev/next/today
  navigation via the bookmarkable `?year=&month=` route query, and a colour
  legend; Calendar joins the admin nav.

## [1.19.0] - 2026-09-19

### Added

- **Tax deposit detail view (PAY-36)**: each row on the Tax deposits page
  now opens a detail view at `/admin/deposits/:id` — an EFTPS reference
  card with the exact values to enter on eftps.gov (tax period, amount,
  due date, jurisdiction; deposited rows also show the deposited date and
  EFTPS confirmation number), a per-category breakdown table whose total
  equals the deposit amount, the contributing issued payroll runs (row
  click opens the run), and a read-only list of confirmation attachments.
  Backed by a new `GET /api/admin/tax-deposits/:id` endpoint.
- **Contractors list: search, filters, sorting (PAY-29)**: the
  Contractors page gains a toolbar with search, status/type filters, and
  column sorting; contractors no longer appear on the Employees page.

### Fixed

- **Admin dashboard redirect (PAY-31)**: admins visiting `/my/dashboard`
  are now redirected to `/admin/dashboard`.
- **Navigation dead after idle (PAY-30)**: navigation now recovers from
  stale JS chunks after the app idles through a deploy — a chunk-load
  failure triggers a hard reload, and hashed `/assets/*` files are served
  with immutable caching so old tabs never poison the cache.

## [1.18.0] - 2026-09-18

### Added

- **Filled official Form 940 PDF (PAY-33)**: the 940 filing detail now
  offers a "Filled 940 PDF" download — the official IRS AcroForm (bundled
  2025 revision, SHA-256-pinned) filled from the filing's frozen annual
  FUTA worksheet: entity area (EIN, name, address), the Part 1 state
  questions, Part 2 lines 3–8, the Part 3 credit-adjustment branch
  (zero credit → line 9 = line 7 × 0.054; full 0.054 credit → Part 3
  blank; partial credit → line 10 carries the delta to the worksheet's
  line 12), Part 4 totals with line 13 derived from the balance due, and
  the Form 940-V payment voucher filled when line 14 shows a balance due.
  Form line 8 is always line 7 × 0.006 per the form's own definition; the
  SUTA-credit delta lands in Part 3 instead of being folded into line 8.
  Part 5 stays blank (only required when line 12 exceeds $500 and the
  worksheet carries no per-quarter liability). Rendered on demand and
  flattened (never stored); metadata is pinned to the template revision
  so identical worksheets render byte-identical PDFs. The form ships
  unsigned — signature/date stay blank for wet signature (or e-sign
  after download) before the Letterstream mail upload, same as the 941.

## [1.17.0] - 2026-09-12

### Added

- **Filled official Form 941 PDF (PAY-16)**: the 941 filing detail now
  offers a "Filled 941 PDF" download — the official IRS AcroForm (bundled
  Rev. March 2025 + Rev. March 2026 templates, SHA-256-pinned) filled from
  the filing's frozen quarterly worksheet: entity area (EIN split across
  the two boxes, name, address), Part 1 lines 1–15 in the IRS split
  dollars/cents boxes, the report-for-quarter checkbox on both pages, the
  line-16 deposit-schedule branch (de minimis vs monthly), and the Form
  941-V payment voucher filled when line 14 shows a balance due. Rendered
  on demand and flattened (never stored); metadata is pinned to the
  template revision so identical worksheets render byte-identical PDFs.
  The form ships unsigned — signature/date stay blank for wet signature
  (or e-sign after download) before the Letterstream mail upload.

## [1.16.0] - 2026-09-12

### Added

- **Recompute worksheet for filed filings (PAY-25)**: a filed filing whose
  frozen worksheet never matched the actual filing (precedent: the 2025
  Form 940 corrected out-of-band on 2026-09-03) now has a supported admin
  correction path. The filing detail page offers "Recompute worksheet" with
  a line-by-line current-vs-recomputed diff preview and a mandatory
  free-text reason; committing rewrites the worksheet + canonical hash from
  frozen issued-run entries and current config, writes a
  `tax_filing.correct_worksheet` audit event (before/after hashes + reason
  + actor) in the same transaction, and leaves filing metadata (status,
  filed date, method, reference) untouched. Past corrections are listed on
  the detail page.

## [1.15.1] - 2026-09-12

### Fixed

- **Mobile login view**: the login card had no horizontal padding, so at
  phone widths (≤380px) every control rendered glued to the screen edges.
  Added the same 1rem gutter the invite/reset auth views already used, plus
  a Playwright regression spec pinning the 375px layout (no horizontal
  overflow, controls inside the gutter).

## [1.15.0] - 2026-09-12

### Added

- **EFTPS confirmation attachments on tax deposits** (PAY-27): attach the
  eftps.gov acknowledgment PDF / receipt to a deposit row — the documentary
  evidence behind the row's EFTPS confirmation number. Same doctrine as
  PAY-24 filing attachments: new `deposit_attachments` table (migration
  0018, cascade with the deposit), bytes stored AES-256-GCM encrypted at
  rest (confirmations can carry the EIN), raw-body `application/pdf` upload
  with 5 MB cap and `%PDF` magic check, filename sanitization, admin-only
  read + write, upload and download audit-logged
  (`tax_deposit.attach` / `tax_deposit.download_attachment`). The Tax
  Deposits page gains an Attachments dialog per row (list + upload + view).

## [1.14.0] - 2026-09-12

### Added

- **FUTA annual-cap write guard** (PAY-26): per-employee annual
  `employer_futa` can never exceed `futa_wage_cap × futa_rate` for the run's
  tax year (e.g. $7,000 × 0.06 = $420.00). Two layers: `generateDraft`
  rejects an over-cap draft with `futa_cap_exceeded` (reported in the
  generate route's `skipped` list; the transaction rolls back, nothing is
  written), and migration 0017 adds a `BEFORE INSERT` trigger on
  `payroll_entries` enforcing the same invariant against issued-run YTD for
  direct writes — defense in depth behind immutable issued runs. Both layers
  allow a half-cent-per-period rounding tolerance (the per-paycheck cent
  rounding the 940 worksheet already reconciles as `roundingDelta`). Origin:
  the PAY-18/22 rate misconfiguration silently wrote $21.00 instead of
  $210.00 entries on four issued runs; this guard catches that class of
  error at write time.

## [1.13.0] - 2026-09-04

### Added

- **Filing attachments** (PAY-24): upload the filing authority's
  confirmation/evidence PDF (SSA BSO receipt, IRS e-file acknowledgment,
  Letterstream proof) to a tax filing — optionally right in the
  mark-as-filed dialog, or anytime from the filing detail's new Attachments
  card — and view/download it afterwards. Files are stored in the new
  `filing_attachments` table (migration 0016) with AES-256-GCM encrypted
  bytes (confirmations can carry the EIN); upload and download are
  audit-logged; admin-only. Multiple files per filing are supported.

## [1.12.1] - 2026-09-03

### Fixed

- **W-2/W-3 filing detail polish** (PAY-23): the Employee W-2s table uses
  full column titles ("Wages, tips, other compensation", "Federal income tax
  withheld", "Social Security tax", "Medicare tax") with nowrap headers — the
  card scrolls horizontally instead of abbreviating or double-wrapping. The
  Delivery column now carries only the status tag (electronic/paper); the
  per-employee actions moved to a dedicated Documents column, and "Copy D"
  reads as the action it is ("Download Copy D"). "Download W-3 PDF" moved
  from the Employee W-2s header row into the W-3 transmittal totals section
  header. UI-only; covered by a live-QA e2e spec.

## [1.12.0] - 2026-09-03

### Added

- **Field-level encryption for employee address data** (PAY-21): the
  residential and mailing addresses added in PAY-20 (migration 0014) —
  `employees.address` / `mailing_address`, the effective-dated history in
  `change_requests.payload`, and the pre-change snapshots in `audit_events`
  before/after — are now AES-256-GCM ciphertext at rest (`enc:v1:`),
  following the tax_id/bank_details pattern. Decryption stays server-side
  only at the existing read points (W-2/W-3 rendering, admin directory,
  employee profile, change-request views); API shapes are unchanged and
  reads tolerate legacy plaintext rows. Includes a one-off, idempotent,
  transactional data migration for existing rows — run
  `pnpm --filter @payroll/server encrypt-addresses` once after deploy.

## [1.11.1] - 2026-09-01

### Fixed

- Create the **in-progress-year 940 filing row** with a live worksheet
  (PAY-22): `syncAnnualFilings` skipped every year whose Dec 31 hadn't
  passed, so no 940 row existed until January — losing the FUTA
  deposit-liability monitor in-year. The current-year 940 is now created as
  `not_started` with a live worksheet (issued runs YTD at the year's
  configured `suta_credit_rate`), promotes to `ready` on Jan 1 of the
  following year (the W-2 availability gate), and its deposit-rule section
  reflects the running YTD liability. The w2_w3 row intentionally stays
  year-close-only (W-2s are never furnished before year-end); reminder
  cadence is unchanged and cannot fire before the January window.

## [1.11.0] - 2026-09-01

### Added

- Configurable per-year **FUTA SUTA credit rate** for the 940 worksheet
  (PAY-18): `tax_config.suta_credit_rate` (NUMERIC(6,5), default 0.054 = the
  full credit → 0.6% net) drives the Form 940 worksheet, so employers that
  paid no SUTA can set 0 and accrue the full statutory 6.0% ($420/employee on
  the $7,000 cap). Admins edit it under Configuration → Tax tables (audited
  `PUT /api/admin/tax-config`); the net rate is mirrored into `futa_rate` so
  payroll-run accrual, snapshots, and W-2s keep the existing code path, and
  the 940 filing detail now shows the rate assumption (6.0% − credit = net).
  Existing rows backfill to 0.054 — identical to current behavior.

## [1.10.0] - 2026-09-01

### Added

- Effective-dated employee **mailing address** on W-2 box f (PAY-20):
  employees gain an optional mailing address (`employees.mailing_address`),
  and W-2 box f now renders the address effective as of **Dec 31 of the tax
  year** — the mailing address first, falling back to the residential address
  effective at the same date. History resolves through approved
  change_requests (latest change with `effective_from <= as-of`, with the
  pre-first-change value recovered from the approve audit event).
- The mailing address joins the **change-request flow** (new
  `mailing_address` request type, one-pending-per-employee enforced) and
  **admin direct edit** (`PATCH /api/admin/employees/:id` with an optional
  effective-from date, recorded as an already-approved change request so both
  flows share one effective-dated history). Employee profile + request wizard
  and the admin employee detail screen expose the new field. Payslips are
  unchanged; exports stay PII-free.

### Fixed

- Change-request approvals with an effective-date **override** now persist
  the applied date onto the request row (the originally requested date is
  preserved in the audit event), so effective-dated resolution sees the date
  the change actually took effect.

## [1.9.0] - 2026-08-31

### Added

- Official IRS-form W-2/W-3 PDFs (PAY-19): the PAY-11 lookalike documents
  are replaced by the **official IRS AcroForm templates** (2025 revisions,
  bundled under `packages/documents/assets/forms/2025/` and SHA-256-pinned
  in a year registry), filled via a rect-verified field map and **flattened
  on render** so downloads are finished documents. The employee packet is
  one PDF — Copies B/C/2 plus the IRS Notice/Instructions pages (Pub 1141
  §3.1.05); the admin gets Copy D per employee for records, a print-ready
  employee packet, and the filled official W-3. Box d carries the employee
  ID; SSA filing stays manual via BSO (Copy A/1 are never emitted).
- Electronic-delivery consent flow (PAY-19, Pub 1141 §2.4): employees must
  affirmatively consent before their W-2 PDF is served — the consent
  endpoint furnishes the required disclosures (paper-copy right, withdrawal
  and consequences, PDF-reader requirement, Jan 31 → Oct 15 posting
  window), withdrawal re-gates the download immediately, and both actions
  are audited. The admin W-2 list shows per-employee delivery status and a
  consent-independent **print packet** route for paper furnishing.

## [1.8.0] - 2026-08-30

### Added

- Annual forms package (PAY-11): when a calendar year with issued payroll
  runs ends, the app computes a deterministic **Form 940 (FUTA) worksheet**
  from frozen issued-run entries — lines 3/7/8/12 with the per-employee
  $7,000 FUTA wage cap from the year's tax config, the frozen-entry
  accrued-liability truth reconciled to the cent via a documented rounding
  delta (941 line-7 doctrine), and the $500 quarterly deposit rule with the
  crossing quarter and due date. **W-2/W-3 generation**: per-employee W-2
  box figures (contractors excluded) and the W-3 transmittal aggregate, with
  on-demand PDFs rendered server-side — SSN/address/EIN decrypted at render
  time only, never persisted or exposed over JSON. W-2s become available to
  employees in **January of the following year** via self-service download on
  the payslips page, announced by a once-per-year `w2_available` email (year
  + log-in only, no amounts). Annual filings reuse the PAY-10 tax_filings
  infrastructure (no migration): refresh-unfiled-on-read, freeze-when-filed,
  due-date reminder emails, and mark-as-filed with per-form e-file help
  (IRS-authorized e-file for 940, SSA Business Services Online for W-2/W-3).

[1.8.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.8.0

## [1.7.0] - 2026-08-30

### Added

- Back navigation preserving list filter state (PAY-17): every detail page
  (filing, payroll run review, employee, contractor, request review/thread,
  payslip) now has a back arrow button in the header. List filters are
  encoded in the route query (`?year=`, `?status=`, `?form=`, `?tab=`) via a
  new `useQueryFilters` composable, so filtered lists are bookmarkable and
  browser-back restores them; lists pass their query onto detail URLs and
  the back button returns to the list with the same filters applied. Covers
  the admin filings / deposits / payroll runs / employees / contractors
  (incl. year-end tab) / requests lists and the employee payslips (year
  selector), invoices, and requests lists. The admin requests "All" filter
  is an explicit `?status=all` sentinel so it doesn't collide with the
  "pending" default.

[1.7.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.7.0

## [1.6.0] - 2026-08-29

### Added

- Quarterly Form 941 package (PAY-10): when a quarter with issued payroll
  runs ends, the app computes a deterministic line-by-line 941 worksheet
  from frozen issued-run entry snapshots (SHA-256 hashed; lines 1–16 incl.
  line 13 deposit reconciliation and the line 16 monthly liability
  breakdown with de minimis evaluation) and tracks the filing through
  ready → filed on a new admin "Tax filings" page. Mark-as-filed records
  date + method + reference (e.g. the Letterstream Job ID) with a "How to
  file" help dialog; filed worksheets freeze forever. Line 7 fractions of
  cents defaults to the computed rounding delta and is admin-editable while
  unfiled. First-class adjustment/notice records per filing (CP220-style
  notices, abatements, payments) feed line 13. Due-date reminder emails
  (`tax_filing_due`) on an admin-configurable offset schedule (default
  14/7/0 days). Record-only: filing still happens by mail or e-file.

[1.6.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.6.0

## [1.5.0] - 2026-08-28

### Added

- Tax deposits year paging + status filter (PAY-15): the admin Tax
  Deposits page now pages by year (options derived from the data, current
  year included even with no rows) and filters by status
  (pending/deposited/overdue), matching the payroll-runs list. The list
  endpoint accepts optional `year` and `status` query params.

[1.5.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.5.0

## [1.4.0] - 2026-08-26

### Added

- Current-month tax deposit rows (PAY-14): the Tax Deposits page now shows
  the current month's deposit as soon as a payroll run issues in it,
  instead of waiting for the month to close. Due dates, overdue marking,
  and reminder emails stay relative to the 15th of the following month, so
  a current-month row is never overdue and never reminds, and a deposit
  recorded early (e.g. paid the day payroll runs) is never rewritten by
  later recomputation.

[1.4.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.4.0

## [1.3.0] - 2026-08-25

### Added

- Monthly federal tax deposits (PAY-9): the app now computes each month's
  941 deposit (employee federal withholding + both sides of Social Security
  and Medicare, from issued-run snapshots — deterministic to the cent),
  schedules it for the 15th of the following month with weekend roll, and
  tracks it through pending → deposited/overdue on a new admin "Tax
  deposits" page with a mark-as-deposited action (date + EFTPS confirmation
  number). A daily scheduler tick syncs the computed schedule and emails
  due-date reminders on an admin-configurable offset schedule (default: 5
  days before + on the due date) via the new admin-only `tax_deposit_due`
  notification event. The schema is jurisdiction-ready for state deposits
  (PAY-13). Record-only: payments still happen on eftps.gov.

[1.3.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.3.0

## [1.2.0] - 2026-08-21

### Added

- Session-expiry redirect (PAY-6): an expired or revoked session now
  redirects straight to the login page (preserving the attempted path for
  post-login return) instead of surfacing error toasts from in-flight API
  calls. Both API clients report unexpected 401s through a single
  session-expired hook; onboarding and pre-auth flows are unaffected.

[1.2.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.2.0

## [1.1.0] - 2026-08-21

### Added

- Role- and worker-type-scoped UI (PAY-8): the nav shows Payslips only to
  W-2 employees and Invoices only to contractors, with matching route guards
  (a wrong-type direct URL redirects to the dashboard). Notification settings
  are scoped by a new per-event audience declaration (`EVENT_AUDIENCE`):
  non-admins no longer see or set admin-only events, and worker-type events
  only surface for the matching type. `PUT /api/my/notification-settings`
  rejects out-of-audience events with `not_applicable`.

### Fixed

- Live-QA e2e: `loginAs` waits out the credential rate-limit window (429
  rendered as "Invalid email or password") and retries, fixing the flaky
  `#totp` login failures in the nightly suite.

[1.1.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.1.0

## [1.0.3] - 2026-08-21

### Fixed

- Reverted primevue 5.0 → 4.5.x and @primeuix/themes 3.0 → 2.0.x: PrimeVue 5
  left MIT for the commercial PrimeUI license and bundles
  `@primeui/license-manager`, which showed an "invalid PrimeUI license"
  notice to end users. dependabot now ignores primevue and `@primeuix/*`
  semver-major updates so this cannot regress.

[1.0.3]: https://github.com/soult-io/payroll-app/releases/tag/v1.0.3

## [1.0.2] - 2026-08-21

### Added

- Contractor self-service **My Invoices** (PAY-7): contractors see their own
  invoices like W-2 employees see payslips — a year-grouped `/my/invoices`
  page (approved + paid invoices only, per D1), with status chips, per-year
  paid/pending totals, and an on-demand invoice PDF per row (never stored).
  New endpoints: `GET /api/my/invoices` (with the 1:1 payment join) and
  `GET /api/my/invoices/:id/pdf` (404 on foreign or hidden invoices).
- The contractor-facing invoice lifecycle emails (invoice reviewed / invoice
  paid) are now user-toggleable in notification settings (D3).
- QA seed: the Dave Placeholder contractor persona has a portal login for
  self-service e2e (documented in docs/qa.md).

### Fixed

- `create-contractor-template` CLI accepts the documented kebab-case flags
  (`--pay-day`, `--starts-on`, …) in addition to camelCase.

[1.0.2]: https://github.com/soult-io/payroll-app/releases/tag/v1.0.2

## [1.0.1] - 2026-08-20

Maintenance release: dependency updates across the board. No functional
changes.

### Changed

- Production dependencies: primevue 4.5 → 5.0 (with strictly typed form
  fields for the new InputNumber API), @primeuix/themes 3.0, pinia 4.0,
  vue-router 5.2, pino 10, drizzle-orm 0.45, fastify 5.12, better-auth
  1.6.29, zod 4.4.3, pg 8.23, nodemailer 9.0.5, pg-boss 12.27, and others.
- Dev dependencies: vite 8.2, vitest 4.1, @playwright/test 1.62.1,
  @types/node 26 (with explicit `types: ["node"]` in the affected packages),
  tsx 4.23, vue-tsc 3.3.
- GitHub Actions: pnpm/action-setup 6, upload-artifact 7,
  build-push-action 7, login-action 4, github-script 9.
- TypeScript intentionally held at 5.9.x (5.9.3); dependabot is configured
  to ignore TypeScript semver-major bumps until the toolchain is ready.

[1.0.1]: https://github.com/soult-io/payroll-app/releases/tag/v1.0.1

## [1.0.0] - 2026-08-19

First public release.

### Payroll core

- Monthly payroll lifecycle: scheduled draft generation (configurable pay
  schedule, default monthly on the 15th), admin approval, issue and void.
- Deterministic calculation engine (`@payroll/engine`): federal withholding
  from yearly bracket tables, Social Security, Medicare, employer-side taxes;
  every issued run carries an immutable, hash-verified input snapshot.
- Payslips: generated on demand as PDF (the database is the source of truth —
  no stored files), grouped per year, with per-category YTD totals (gross,
  federal withholding, Social Security, Medicare, net).
- Effective-dated compensation and W-4 elections, including exempt status.

### Contractors (1099 / non-US)

- Domestic 1099-NEC contractors and nonresident contractors (W-8BEN on file,
  expiry tracking, no US-source withholding), with entity types.
- Contractor payments: record, void, per-year totals against the reporting
  threshold; 1042 review flag for edge cases.
- Recurring contractor payment scheduler — the contractor analogue of the
  W-2 payroll scheduler (draft → approve → record).

### Self-service & admin

- Auth with invite-only registration, TOTP second factor, role-based access
  (admin / employee).
- Employee self-service: payslip history + PDF download, profile view, change
  requests (address, legal name, bank details, W-4 elections, TIN) with
  effective dating and threaded admin review (approve / deny).
- Admin configuration: employees, compensation, W-4 elections, tax brackets
  per year, pay schedule, company details (incl. EIN, encrypted at rest),
  users and invites, audit views.
- Notification outbox with per-event SMTP email settings (new payslip,
  change-request events, payroll lifecycle events).

### Integrations & operations

- Read-only export API (`/api/export/…`) for issued payroll runs and
  contractor payments, gated by a scoped service token — built for unattended
  downstream consumers (tax deposit and filing workflows); exports contain no
  surplus PII.
- One-time legacy migration CLI: imports payroll history from a legacy
  accounting schema with snapshot reconstruction validated to the cent before
  any write; dry-run by default, idempotent `--write`.
- Single self-contained container image (`ghcr.io/soult-io/payroll-app`);
  secrets read as files from `SECRETS_DIR`; Postgres 16 via Drizzle
  migrations; reference deployment in `compose.example.yml`.

### Quality gates

- CI: lint/format (Biome), build, typecheck, engine unit tests (regression
  oracle) and server integration tests (PGlite), end-to-end Playwright suite
  gating every image push; Trivy CRITICAL gate on the published image;
  CodeQL.
- Nightly e2e against a live QA deployment (self-hosted runner inside the QA
  network), with failures filed as deduplicated GitHub issues.

[1.0.0]: https://github.com/soult-io/payroll-app/releases/tag/v1.0.0
