// English and Spanish text, the current language, and the functions that read it (t, tn, displayLocale).
// Moved unchanged from app.js; the language is changed only through setLocale().

// ── Shared date-name sources (Brief #44a) ───────────────────────────────────
// Single source of truth for weekday/month names. Sunday-indexed (index 0 = Sun)
// to match JS Date.getDay(). English values for now; Phase-2 i18n makes these
// locale-aware. Do NOT re-inline these arrays elsewhere — reference these consts.
export const WEEKDAY_NAMES      = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];         // 2-letter (min)
export const WEEKDAY_NAMES_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];  // 3-letter
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

// ── Spanish date-name arrays + preset display names (Brief #44f, Clusters A/B) ─
// DORMANT: nothing reads these yet — #44g wires activeLocale into the date/label
// and type-picker plumbing. Display-only; storage/computation locale stays en-CA
// (todayStr) and tasks.name storage stays English (only the preset type-picker
// label is localized). Each *_BY_LOCALE map mirrors the TRANSLATIONS[activeLocale]
// shape, with `en` aliasing the English const above as the single source.
export const WEEKDAY_NAMES_ES      = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'];          // 2-letter (min)
export const WEEKDAY_NAMES_ABBR_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];   // 3-letter
export const MONTH_NAMES_ES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
// Short months (fills taskSheet.recSummary.yearlyOn {month}); init-caps first-3
// per the doc's stated convention (Feb/Mar explicitly approved, rest derived).
export const YEARLY_MONTH_SHORT_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const WEEKDAY_NAMES_BY_LOCALE      = { en: WEEKDAY_NAMES,      es: WEEKDAY_NAMES_ES };
export const WEEKDAY_NAMES_ABBR_BY_LOCALE = { en: WEEKDAY_NAMES_ABBR, es: WEEKDAY_NAMES_ABBR_ES };
export const MONTH_NAMES_BY_LOCALE        = { en: MONTH_NAMES,        es: MONTH_NAMES_ES };
// #44g: locale-aware accessors for the date-name arrays. Resolved at call time
// against activeLocale so a language switch flips weekday/month labels on the
// next render; en falls through to the English source arrays. (Consuming the
// dormant maps #44f staged.) YEARLY_MONTH_SHORT_BY_LOCALE is defined alongside
// YEARLY_MONTH_SHORT further down — referenced here only at call time.
export function localeWeekdayNames()     { return WEEKDAY_NAMES_BY_LOCALE[activeLocale]      ?? WEEKDAY_NAMES; }
export function localeWeekdayNamesAbbr() { return WEEKDAY_NAMES_ABBR_BY_LOCALE[activeLocale] ?? WEEKDAY_NAMES_ABBR; }
export function localeMonthNames()       { return MONTH_NAMES_BY_LOCALE[activeLocale]        ?? MONTH_NAMES; }
export function localeMonthShort()       { return YEARLY_MONTH_SHORT_BY_LOCALE[activeLocale] ?? YEARLY_MONTH_SHORT; }

// ── i18n foundation (Brief #44a) ────────────────────────────────────────────
// Minimal translation shell. `t(key, vars)` looks up `key` in the active-locale
// dictionary and substitutes {var} placeholders from `vars`. A missing key
// returns the key itself (a visible fallback that never throws), so gaps surface
// obviously in the UI instead of blanking out.
//
// CONVENTION: every NEW user-facing UI string added in future briefs MUST route
// through t() with a dot-namespaced key (e.g. t('task.overdue', { n })) rather
// than being hardcoded inline. Existing strings are migrated separately in a
// later phase — this brief only builds the mechanism; do not retrofit here.
export const TRANSLATIONS = {
  en: {
    // ── Onboarding flow (Brief #44b-1) ──────────────────────────────────────
    'onboarding.nameCapture.title':       "What should we call you?",
    'onboarding.nameCapture.subtitle':    "This is how you'll appear to your household.",
    'onboarding.nameCapture.placeholder': "Your first name",
    'onboarding.nameCapture.cta':         "Let's go",

    'onboarding.step.counter': "Step {step} of 3",

    'onboarding.banner.label':    "Get started",
    'onboarding.banner.step1':    "Add a plant to get started.",
    'onboarding.banner.step1Cta': "+ Add Plant",
    'onboarding.banner.step2':    "Create a task to water your plant every 3 days.",
    'onboarding.banner.step2Cta': "Create a task →",
    'onboarding.banner.step3':    "Tap ✓ Done below to complete your setup ↓",

    'onboarding.inlineTask.markDone': "Mark as Done",

    'onboarding.reminders.noteText':          "You can enable notifications any time from the menu.",
    'onboarding.reminders.blockedTitle':      "Notifications are turned off",
    'onboarding.reminders.blockedBody':       "To turn them on: <strong>{path}</strong>.",
    'onboarding.reminders.blockedPathIos':    "iPhone Settings &rarr; Plant Care &rarr; Notifications",
    'onboarding.reminders.blockedPathAndroid':"Android Settings &rarr; Apps &rarr; Plant Care &rarr; Notifications",
    'onboarding.reminders.title':             "Stay in sync with your household",
    'onboarding.reminders.subtitle':          "Get a heads-up when someone completes a care task.",
    'onboarding.reminders.enable':            "Enable notifications",

    'onboarding.card.maybeLater': "Maybe later",

    'onboarding.calendarCard.noteText':  "You can sync your tasks to your Calendar app anytime from the menu.",
    'onboarding.calendarCard.title':     "See your tasks in your calendar",
    'onboarding.calendarCard.subtitle':  "Your plant care tasks will appear automatically as calendar events (a single event per day).",
    'onboarding.calendarCard.subscribe': "Set up Calendar Sync",

    'onboarding.coachmark.demoRow':   "{name} watered {plant} · just now",
    'onboarding.coachmark.feedTitle': "This is your household's activity feed",
    'onboarding.coachmark.feedBody':  "Every care action appears here in real time. No more guessing who did what — your whole household stays in sync automatically.",
    'onboarding.coachmark.gotIt':     "Got it",
    // Coach-mark render fallbacks (renderCoachMark) — Brief #44-extract-final
    'onboarding.coachmark.youFallback':   "You",
    'onboarding.coachmark.plantFallback': "your plant",

    'onboarding.caringCoachmark.title': "Your daily tasks live here",
    'onboarding.caringCoachmark.body':  "See what needs attention today and what's coming up this week.",

    'onboarding.tasksBanner.step3': "Tap ✓ Done below to complete your setup",

    'onboarding.addTask.label':       "Your care task",
    'onboarding.addTask.instruction': "We've pre-filled a watering task for you. Adjust it or tap Add task to continue.",

    // ── Task create/edit sheets (Brief #44b-2) ──────────────────────────────
    'taskSheet.step1.title':               "Add Task",
    'taskSheet.step2.addButton':           "Add Task", // same text as step1.title, distinct UI role (title vs primary action)
    'taskSheet.type.added':                "Added",
    'taskSheet.type.custom':               "Custom",
    'taskSheet.customTask.header':         "Custom Task",
    'taskSheet.field.taskName':            "Task name",
    'taskSheet.field.taskNamePlaceholder': "e.g. Mist leaves",
    'taskSheet.field.owner':               "Owner",
    'taskSheet.field.dueDate':             "Due date",
    'taskSheet.field.startFrom':           "Start from",
    'taskSheet.field.firstDueDate':        "First due date",
    'taskSheet.field.nextDueDate':         "Next due date", // #440: state (c) label
    'taskSheet.field.howOften':            "How often", // #451: label above the four-option chooser
    'taskSheet.icon.tapToChange':          "tap icon to change",
    'taskSheet.recurrence.oneOff':         "One-off", // #451: first chooser option
    'taskSheet.recurrence.interval':       "Every X days",
    'taskSheet.recurrence.weekdays':       "Days of week",
    'taskSheet.recurrence.yearly':         "Yearly",
    'taskSheet.recurrence.daysBetween':    "days between tasks",
    'taskSheet.instructions.label':        "Instructions", // #456-1: disclosure row under Task name
    'taskSheet.instructions.subtitle':     "How to perform this task",
    'taskSheet.instructions.placeholder':  "e.g. Water slowly until it drains from the bottom",
    'taskSheet.instructions.counter':      "{n} / {max}",
    'taskSheet.instructions.viewerTitle':  "Instructions", // #456-2: read-only viewer
    'taskSheet.instructions.updatedBy':    "Last edited by {name} · {date}",
    'taskSheet.instructions.close':        "Close",
    'taskSheet.instructions.viewAria':     "View instructions",
    'taskSheet.pause.label':               "Pause task",
    'taskSheet.pause.subtitle':            "Skip until resumed",
    'taskSheet.delete':                    "Delete task",
    'taskSheet.cancel':                    "Cancel",
    'taskSheet.back':                      "Back",
    'taskSheet.saveChanges':               "Save Changes",
    // Live recurrence-summary preview (updateRecurrenceSummary) — Brief #44-extract-final
    'taskSheet.recSummary.yearlyLeap':     "Recurs every year on Feb 29 (Mar 1 in non-leap years)",
    'taskSheet.recSummary.yearlyOn':       "Recurs every year on {month} {day}",
    'taskSheet.recSummary.everyDays.one':   "recurs every {n} day",
    'taskSheet.recSummary.everyDays.other': "recurs every {n} days",
    'taskSheet.recSummary.everyWeekdays':  "recurs every {days}",
    'taskSheet.recSummary.started':        "Started",
    'taskSheet.recSummary.starts':         "Starts",
    'taskSheet.recSummary.firstOccurrence':"First occurrence:",
    // #440: state-aware honest schedule summary (interval/weekday Edit sheet)
    'taskSheet.recSummary.firstDueWasLate.one':   "First due was {date} — {n} day late.",
    'taskSheet.recSummary.firstDueWasLate.other': "First due was {date} — {n} days late.",
    'taskSheet.recSummary.lastDoneNextDue':       "Last done {lastDone} · next due {nextDue}",
    'taskSheet.recSummary.lateKeepHint':          "Leaving the date untouched keeps this schedule. Changing it restarts from the new date.",
    'taskSheet.recSummary.lastDoneLate.one':      "Last done {date} — {n} day late.",
    'taskSheet.recSummary.lastDoneLate.other':    "Last done {date} — {n} days late.",
    // Overdue-task action sheet (openOverdueActionSheet) — reuses home.aria.markDone + taskSheet.cancel
    'taskSheet.overdueSheet.skip':         "Skip this time",
    'taskSheet.overdueSheet.editTask':     "Edit task",

    // ── Add-plant wizard (Brief #44b-3) ─────────────────────────────────────
    // Reuses taskSheet.cancel ("Cancel") and taskSheet.back ("Back") for the
    // shared button labels rather than duplicating — see flag in brief notes.
    'addPlant.step1.title':           "Pick an icon",
    'addPlant.step1.subtitle':        "Choose something that looks like yours",
    'addPlant.tab.all':               "All (35)",
    'addPlant.tab.foliage':           "🌿 Foliage",
    'addPlant.tab.flowers':           "🌸 Flowers",
    'addPlant.tab.edibles':           "🍋 Edibles",
    'addPlant.photo.divider':         "none of these look like yours?",
    'addPlant.photo.added':           "Photo added",
    'addPlant.photo.usedAsIcon':      "This will be used as your plant icon",
    'addPlant.photo.remove':          "Remove",
    'addPlant.photo.addInstead':      "Add a photo instead",
    'addPlant.photo.later':           "You can also do this later from the plant page",
    'addPlant.done':                  "Done",
    'addPlant.next':                  "Next →",
    'addPlant.step2.heading':         "Give it a name",
    'addPlant.step2.subtext':         "You can always change this later",
    'addPlant.step2.nameLabel':       "Name",
    'addPlant.step2.namePlaceholder': "e.g. Monstera",
    'addPlant.step2.nameHint':        "My green one, The big one…",
    'addPlant.step3.heading':         "When did {name} arrive home?",
    'addPlant.step3.subtext':         "We'll show you how long you've cared for it.",
    'addPlant.arrivalDate.label':     "Arrival date",
    'addPlant.arrivalDate.optional':  "Optional — you can skip this",
    'addPlant.step3.addButton':       "Add {name}",
    // Duplicate-name nudge (attachAddPlantNameListener) — Brief #44-extract-final
    'addPlant.duplicate.title':          "You already have a {name}",
    'addPlant.duplicate.body':           "Give this one a different name so you can tell them apart — or skip and we'll call it '{name} 2'.",
    'addPlant.duplicate.altPlaceholder': "Alternative name…",

    // ── Auth / login / password reset (Brief #44b-4) ────────────────────────
    // Note: the app-brand "Plant Care" <h2> on the login screen is intentionally
    // left un-extracted (product name, consistent with #44b-1's name-capture h1).
    // auth.error.noHousehold / notMember are rendered by renderAuthErrorScreen but
    // passed in from call sites in loadFromSupabase — see brief notes.
    'auth.error.title':                      "Can't load household",
    'auth.error.signOut':                    "Sign out",
    'auth.error.noHousehold':                "Your account isn't associated with a household. Contact your household admin.",
    'auth.error.notMember':                  "You aren't listed as a member of this household.",
    'load.error.title':                      "Can't connect",
    'load.error.body':                       "Check your internet connection and try again.",
    'load.error.retry':                      "Retry",
    'menu.toast.couldNotLoadPleaseRetry':    "Could not load — please try again",
    'auth.login.emailPlaceholder':           "Email",
    'auth.login.passwordPlaceholder':        "Password",
    'auth.login.showPassword':               "Show password", // #450: toggle aria-label, hidden state
    'auth.login.hidePassword':               "Hide password", // #450: toggle aria-label, visible state
    'auth.login.signIn':                     "Sign In",
    // Forgot password (login screen → recovery email; the link returns to auth.reset.*)
    'auth.forgot.link':                      "Forgot password?",
    'auth.forgot.title':                     "Reset Password",
    'auth.forgot.body':                      "Enter your email and we'll send you a link to set a new password.",
    'auth.forgot.send':                      "Send reset link",
    'auth.forgot.sending':                   "Sending…",
    'auth.forgot.back':                      "Back to sign in",
    'auth.forgot.sentTitle':                 "Check Your Email",
    'auth.forgot.sentBody':                  "If an account exists for that email, we sent a reset link.",
    'auth.forgot.errorInvalidEmail':         "Enter a valid email address.",
    'auth.forgot.errorRateLimit':            "Too many reset requests. Please wait a few minutes and try again.",
    'auth.forgot.errorGeneric':              "Couldn't send the link. Check your connection and try again.",
    // OAuth consent (/oauth/consent): another app, e.g. Claude, asks to act as this user.
    'oauth.consent.title':                   "Connect {client} to Plant Care?",
    'oauth.consent.body':                    "{client} will be able to see and update the plants, care tasks and notes in your households, as you. It can mark tasks done and add notes in your name.",
    'oauth.consent.signedInAs':              "Signed in as {email}",
    'oauth.consent.otherAccount':            "Use a different account",
    'oauth.consent.allow':                   "Allow",
    'oauth.consent.deny':                    "Deny",
    'oauth.consent.loading':                 "Checking the request…",
    'oauth.consent.redirecting':             "Returning to {client}…",
    'oauth.consent.error':                   "This connection request is no longer valid. Start connecting again from {client}.",
    'oauth.consent.errorNoClient':           "This connection request is no longer valid. Start connecting again from the app you were using.",
    'oauth.consent.openApp':                 "Open Plant Care",
    'auth.reset.title':                      "Set New Password",
    'auth.reset.newPasswordPlaceholder':     "New password",
    'auth.reset.confirmPasswordPlaceholder': "Confirm new password",
    'auth.reset.save':                       "Save",
    'auth.reset.errorTooShort':              "Password must be at least 8 characters.",
    'auth.reset.errorMismatch':              "Passwords do not match.",
    'auth.reset.successTitle':               "Password Updated",
    'auth.reset.successBody':                "Your password has been updated. Redirecting to sign in…",

    // ── iOS PWA install takeover (Brief #44b-5) ─────────────────────────────
    // Inline HTML (pill spans, SVG share icon, <img>, <br>) is injected via
    // {placeholder} substitution — never embedded in a value — so HTML/SVG
    // structure stays untouched. Pill labels are their own keys (iOS UI names).
    'install.takeover.title':           "Install Plant Care",
    'install.takeover.lead':            "Add it to your Home Screen to get started.",
    'install.steps.tapShare':           "Tap the {share} button in the bottom toolbar. If you don't see it, tap {more} first. If you see neither, look under {menu} in the address bar.",
    'install.steps.shareLabel':         "Share",
    'install.steps.menuLabel':          "Page menu",
    'install.steps.viewMore':           "Tap {label}",
    'install.steps.viewMoreLabel':      "View More",
    'install.steps.addToHome':          "Scroll down to {label}",
    'install.steps.addToHomeLabel':     "Add to Home Screen ➕",
    'install.steps.tapAdd':             "Tap {label}",
    'install.steps.addLabel':           "Add",
    'install.steps.openApp':            "Close Safari and open {icon} Plant Care from your Home Screen like a normal app",
    'install.openInSafari.title':       "Open in Safari",
    'install.openInSafari.lead':        "Plant Care can only be installed from Safari. To continue:",
    'install.openInSafari.copyLink':    "Copy this link:",
    'install.openInSafari.openSafari':  "Open the {label} app",
    'install.openInSafari.safariLabel': "Safari",
    'install.openInSafari.paste':       "Paste the link, then follow the install steps",
    'install.openInSafari.footer':      "This screen stays until the app is installed.",

    // ── Menu panel, notifications sheet, change-password, toasts (Brief #44b-6) ─
    // Reuses across namespaces (see brief notes): taskSheet.cancel ("Cancel"),
    // auth.reset.save ("Save"), auth.reset.errorMismatch ("Passwords do not
    // match."), and onboarding.reminders.blockedBody/blockedPath* for the shared
    // "notifications blocked" instruction. All toasts live under menu.toast.*.
    'menu.section.profile':                 "Profile",
    'menu.section.reminders':               "Reminders & Notifications",
    'menu.section.account':                 "Account",
    'menu.item.syncCalendar':               "Sync to Calendar",
    'menu.item.changePassword':             "Change Password",
    'menu.item.signOut':                    "Sign Out",
    'profile.editTitle':                    "Edit Profile",
    'profile.displayNameLabel':             "Display name",
    'profile.avatarInitialLabel':           "Avatar initial",
    'profile.avatarInitialHint':            "Shown in your avatar circle. One character.",
    'profile.nameRequired':                 "Please enter a display name.",
    'menu.language':                        "Language", // #44g: option values are untranslated endonyms (English / Español)

    'menu.notifications.label':             "Notifications",
    'menu.notifications.blocked':           "Blocked",
    'menu.notifications.on':                "On",
    'menu.notifications.off':               "Off",
    'menu.notifications.body':              "Get a heads-up on your phone whenever someone in your household completes a care task.",
    'menu.notifications.enable':            "Enable",

    'menu.changePassword.newLabel':         "New password",
    'menu.changePassword.newPlaceholder':   "At least 8 characters",
    'menu.changePassword.confirmLabel':     "Confirm password",
    'menu.changePassword.confirmPlaceholder':"Repeat new password",
    'menu.changePassword.errorTooShort':    "Password must be at least 8 characters.",

    'menu.toast.undo':                      "Undo",
    'caring.toast.skipped':                 "Skipped {task} · {plant}",
    // BL-016: the Undo toast after the Keep / Change choice.
    'caring.toast.doneNextDue':             "{task} · {plant} · next due {date}",
    'caring.toast.doneChanged':             "{task} · {plant} · schedule changed · next due {date}",
    'caring.swipe.cantSkip':                "One-off tasks can't be skipped",
    'caring.swipe.onlyNext':                "Only the next date can be skipped",
    'menu.toast.noteAdded':                 "Note added",
    'menu.toast.couldNotSaveTapRetry':      "Could not save — tap Save to retry",
    'menu.toast.couldNotSavePleaseRetry':   "Could not save — please try again",
    'menu.toast.householdNameUpdated':      "&#10003; Household name updated",
    'menu.toast.passwordUpdated':           "&#128274; Password updated!",
    'menu.toast.couldNotLoadImage':         "Could not load that image",
    'menu.toast.photoLimitReached':         "Photo limit reached — manage photos first",
    'menu.toast.couldNotSavePhoto':         "Could not save photo",
    'menu.toast.couldNotFindPhoto':         "Could not find photo",
    'menu.toast.plantSaved':                "✅ Plant saved!",
    'menu.toast.plantAdded':                "🌱 Plant added!",
    'menu.toast.taskAdded':                 "✅ Task added!",
    'menu.toast.taskSaved':                 "✅ Task saved!",
    'menu.toast.taskDeleted':               "🗑️ Task deleted!",
    'menu.toast.plantDeleted':              "{name} deleted",
    'menu.toast.notificationsEnabled':      "Notifications enabled",
    'menu.toast.notificationsEnabledBang':  "🔔 Notifications enabled!",
    'menu.toast.notificationsNotEnabled':   "Notifications weren't enabled",
    'menu.toast.notificationsOffThisDevice': "Notifications turned off on this device",
    'savedData.updating':                   "Updating…",
    'savedData.offline':                    "Offline · showing saved data",
    'savedData.waitToast':                  "One moment — updating first",
    'savedData.offlineToast':               "You're offline — changes need a connection",

    // ── Calendar sync sheet (Brief #44e) ────────────────────────────────────
    // The sheet header title reuses menu.item.syncCalendar ("Sync to Calendar").
    // removeFeed.* keep inline <strong>/&rarr; in-value (multiple static bold
    // segments). handoffNotice/{app} and schedule/{time} slots are runtime vars.
    'calendarSync.intro':                 "Tasks appear as daily events in your calendar app.",
    'calendarSync.scope.my':              "My tasks",
    'calendarSync.scope.all':             "All household tasks",
    'calendarSync.scope.myBlurb':         "Only tasks assigned to you.",
    'calendarSync.scope.allBlurb':        "Every task across your household.",
    'calendarSync.app.google':            "Google Calendar",
    'calendarSync.app.apple':             "Apple Calendar",
    'calendarSync.schedule.daily':        "Daily at {time}",
    'calendarSync.schedule.split':        "Weekdays {weekday} · Weekends {weekend}",
    'calendarSync.action.subscribe':      "Subscribe",
    'calendarSync.action.modify':         "Modify",
    'calendarSync.action.switchApp':      "Switch App",
    'calendarSync.action.unsubscribe':    "Unsubscribe",
    'calendarSync.handoffNotice':         "Tapping Subscribe will open {app}. Tap Allow when prompted to add the feed.",
    'calendarSync.state1.chooseFeed':     "Choose a feed",
    'calendarSync.state1.calendarAppLabel':"Calendar app",
    'calendarSync.state1.yourCalendarApp':"your Calendar app",
    'calendarSync.state1.scheduleTime':   "Schedule time",
    'calendarSync.state1.weekdaysLabel':  "Mon &ndash; Fri",
    'calendarSync.state1.allDaysLabel':   "All days",
    'calendarSync.state1.weekendToggle':  "Different time on weekends",
    'calendarSync.state1.weekendLabel':   "Sat &amp; Sun",
    'calendarSync.options.activeSyncs':   "ACTIVE SYNCS",
    'calendarSync.options.noSyncs':       "No calendar syncs yet — add one below.",
    'calendarSync.options.getHelp':       "Get Help",
    'calendarSync.options.getHelpSub':    "Troubleshooting &amp; tips",
    'calendarSync.getHelp.title':         "Troubleshooting",
    'calendarSync.getHelp.item1':         "Wait a minute — Calendar can take a moment to sync after adding a new feed.",
    'calendarSync.getHelp.item2':         "Open the Calendar app directly and pull down to refresh.",
    'calendarSync.getHelp.item3':         "Make sure the Plant Care calendar is visible — tap Calendars at the bottom and check it's enabled.",
    'calendarSync.getHelp.item4':         "If you don't see events after subscribing, check that the calendar is checked/visible in your calendar app's list.",
    'calendarSync.confirm.title':         "Did it work?",
    'calendarSync.confirm.body':          "Check your calendar app for your plant care events, then let us know.",
    'calendarSync.confirm.yes':           "Yes, I see my tasks",
    'calendarSync.confirm.noHelp':        "I don't see them &mdash; Get Help",
    'calendarSync.confirm.confirmed':     "Confirmed working",
    'calendarSync.confirm.close':         "Close",
    'calendarSync.confirm.needHelp':      "Need help?",
    'calendarSync.switch.title':          "Switch calendar app",
    'calendarSync.switch.intro':          "First remove the current {scope} feed from {app}, then pick the new app and subscribe again.",
    'calendarSync.unsubscribe.body':      "To stop these events, remove the feed from your calendar app:",
    'calendarSync.unsubscribe.confirm':   "I've removed it",
    'calendarSync.removeFeed.google':     "In Google Calendar, open <strong>Settings &rarr; the Plant Care calendar</strong> and choose <strong>Unsubscribe</strong>. This only removes the calendar feed, not your Plant Care account.",
    'calendarSync.removeFeed.apple':      "Go to <strong>Settings &rarr; Calendar &rarr; Accounts</strong>, find the Plant Care feed, and tap <strong>Delete Account</strong> — this only removes the calendar feed, not your Plant Care account.",
    'calendarSync.toast.loading':         "Loading household data… please try again in a moment.",
    'calendarSync.aria.back':             "Back",
    'calendarSync.aria.close':            "Close",

    // ── Home & Caring shell (Brief #44c-1a) ─────────────────────────────────
    // The "Undo" aria-label reuses menu.toast.undo. Status-count pills
    // ("{n} overdue" / "{n} due today") and the "{plant} · {n} days late" /
    // "due today" subtitles are intentionally left for #44c-2 (status/plural).
    'home.householdFallback': "My Household",
    'home.yourHouseholds':    "Your households",
    'home.manageHouseholds':  "Manage households",
    'home.tabPlants':         "My Plants",
    'home.tabCaring':         "Caring",
    'home.emptyTitle':        "Your plants live here",
    'home.emptySub':          "Add a plant to start tracking its care.",
    'home.myPlants':          "My plants",
    'home.allGood':           "All good",
    'home.moreTasksAria':     "{n} more",
    'home.addPlant':          "Add Plant",
    'home.needsAttention':    "Needs Attention Today",
    'home.allDoneToday':      "All done for today!",
    'home.recentActivity':    "Recent activity",
    'home.viewMore':          "View more",
    'home.activityEmpty':     "Care actions will appear here",
    'home.aria.reportBug':    "Report a bug",
    'home.aria.markDone':     "Mark done",
    'home.aria.addNote':      "Add note",
    'home.aria.resume':       "Resume",
    'home.aria.dismiss':      "Dismiss",
    // Last-care line (lastCareLabel) + rendered fallbacks — Brief #44-extract-final
    'home.lastCare':          "Last care:",
    'home.unnamedHousehold':  "Household",
    'home.unknownAuthor':     "Unknown",
    'home.authorFallback':    "Someone",
    'home.taskFallback':      "task",
    'home.careFallback':      "care",

    'caring.doneToday':       "Done today",
    'caring.emptyTitle':      "Where care happens",
    'caring.emptySub':        "Overdue and upcoming tasks will appear here.",
    'caring.upcoming':        "Upcoming",
    'caring.allClear':        "All clear",
    'caring.noTasksToday':    "No tasks today",

    // ── Plant detail & task cards (Brief #44c-1b) ───────────────────────────
    // Reuses (see brief notes): home.aria.reportBug/addNote/markDone,
    // home.recentActivity/viewMore/allDoneToday, caring.allClear/noTasksToday/
    // upcoming, addPlant.step3.heading, menu.toast.undo/noteAdded. Status/
    // recurrence/relative labels and the verb-map assembly are left untouched.
    'plantDetail.aria.editPlant':       "Edit plant",
    'plantDetail.tabSummary':           "Summary",
    'plantDetail.tabTasks':             "Tasks",
    'plantDetail.tabNotes':             "Notes",
    'plantDetail.tabCareLog':           "Care Log",
    'plantDetail.addTask':              "Add task",
    'plantDetail.aria.addFab':          "Add",
    'plantDetail.summary.homeTitle':    "Your {name} is home",
    'plantDetail.summary.emptySub':     "Add a task to start tracking its care. Your progress will show up here.",
    'plantDetail.summary.daysOfCare':   "days of care",
    'plantDetail.summary.homeSince':    "Home since {date}",
    'plantDetail.summary.arrivalPromptSub': "Set an arrival date to start tracking days of care.",
    'plantDetail.summary.photoTimeline':"Photo timeline",
    'plantDetail.summary.photoCount':   "{n} photos · tap to view",
    'plantDetail.summary.needsAttention':"Needs attention today",
    'plantDetail.summary.noUpcoming':   "No upcoming tasks",
    'plantDetail.summary.noActivity':   "No activity yet",
    'plantDetail.tasks.emptyTitle':     "No tasks yet",
    'plantDetail.tasks.emptySub':       "Add a care task to start tracking what your {name} needs.",
    'plantDetail.tasks.noneForFilter':  "No tasks for selected users",
    'plantDetail.tasks.listHeader':     "Task list",
    'plantDetail.notes.emptyTitle':     "No notes yet",
    'plantDetail.notes.emptySub':       "Jot down observations about your {name} — growth, health, anything worth remembering. Tap the button below to add one.",
    'plantDetail.notes.noneForFilter':  "No notes for selected users",
    'plantDetail.careLog.emptyTitle':   "Your plant's care history",
    'plantDetail.careLog.emptySub':     "Your completed tasks and notes will appear here.",
    'plantDetail.careLog.skipped':      "Skipped",

    'taskCard.paused':   "Paused",
    'taskCard.done':     "Done",

    // ── Manage households & household activity (Brief #44c-1c) ───────────────
    // Reuses (see brief notes): home.householdFallback, taskSheet.cancel/back,
    // auth.reset.save, plantDetail.careLog.skipped, menu.toast.noteAdded.
    // The "{n} member(s)" count keeps its plural ternary — reserved for #44c-2.
    'manageHouseholds.title':              "Manage Households",
    'manageHouseholds.yourHousehold':      "Your household",
    'manageHouseholds.editName':           "Edit Name",
    'manageHouseholds.membersLabel':       "Members",
    'manageHouseholds.unknownMember':      "Unknown",
    'manageHouseholds.role':               "Member",
    'manageHouseholds.youBadge':           "YOU",
    'manageHouseholds.activityTitle':      "Household activity",
    'manageHouseholds.noActivity':         "No activity yet.",
    'manageHouseholds.noActivityFiltered': "No activity yet for selected users.",
    'manageHouseholds.careFallback':       "Care",

    // ── Note & photo sheets (Brief #44c-1d) ─────────────────────────────────
    // Reuses (see brief notes): addPlant.photo.added/remove, taskSheet.cancel/
    // back/saveChanges, auth.reset.save. The photo-count "{n} photo(s)" plural
    // ternary is left for #44c-2.
    'notes.addPhoto':         "Add photo",
    'notes.addNote.title':    "Add Note",
    'notes.takePhoto':        "Add a Photo",
    'notes.useDefaultPhoto':  "Use default photo",
    'notes.captionPlaceholder':"Add a caption&hellip; (optional)",
    'notes.retake':           "Change",
    'notes.aria.removePhoto': "Remove photo",
    'notes.defaultPhotoLabel':"Default photo",
    'notes.coach.title':      "Match your last photo",
    'notes.coach.body':       "Use the same angle/distance. Helps to see progress!",
    'notes.coach.bodyAlt':    "Same angle helps track progress!",
    'notes.editNote.subtitle':"Edit note",
    'notes.deleteNote':       "Delete note",
    // Note card / note-edit + Add-Note save state — Brief #44-extract-final
    // (Cancel reuses taskSheet.cancel; Save reuses auth.reset.save; Delete tooltip reuses photos.delete)
    'notes.saving':           "Saving…",

    'photos.lastPhoto':       "Last photo",
    'photos.aria.close':      "Close",
    'photos.aria.previous':   "Previous",
    'photos.aria.next':       "Next",
    'photos.slideshow.noteLabel': "NOTE",
    'photos.slideshow.count': "{current} of {total}",
    'photos.noNote':          "No note added.",
    'photos.cap.title':       "Photo limit reached",
    'photos.cap.body':        "Each plant can have up to {cap} photos. To add a new one, you'll need to remove an existing photo first.",
    'photos.cap.deleteOldest':"Delete oldest photo",
    'photos.managePhotos':    "Manage photos",
    'photos.loading':         "Loading…",
    'photos.noPhotos':        "No photos yet.",
    'photos.delete':          "Delete",

    // ── Edit plant & emoji picker (Brief #44c-1e) ───────────────────────────
    // Reuses: plantDetail.aria.editPlant ("Edit plant" sheet title), taskSheet.
    // cancel. The edit-plant "change icon" screen reuses renderAddPlantStep1Html
    // (addPlant.tab.*/done, taskSheet.cancel — already migrated in #44b-3).
    // The inline delete-confirm body is a custom sheet element, not a native
    // confirm() dialog, so it is in scope here.
    'editPlant.setDate':           "Set date",
    'editPlant.sublabelPhoto':     "Tap Change to retake, pick a new one, or use an icon",
    'editPlant.sublabelEmoji':     "Tap Change to pick a new icon or add a photo",
    'editPlant.iconLabel':         "PLANT ICON",
    'editPlant.plantIcon':         "Plant icon",
    'editPlant.change':            "Change",
    'editPlant.nameLabel':         "NAME",
    'editPlant.namePlaceholder':   "Plant name",
    'editPlant.arrivalDateLabel':  "ARRIVAL DATE",
    'editPlant.whenArrive':        "When did it arrive home?",
    'editPlant.deletePlant':       "Delete plant",
    'editPlant.deleteConfirmBody': "This will permanently delete the plant and all its tasks, notes, and care history. This cannot be undone.",
    'editPlant.deleteConfirmYes':  "Yes, delete forever",
    'editPlant.saveChanges':       "Save changes",


    // ── Status / recurrence / lastDone (Brief #44c-2a) ──────────────────────
    // Plural pairs use tn() (.one/.other). Reuses: caring.doneToday ("Done
    // today"), taskCard.paused ("Paused"). The summary due-status reuses
    // status.badge.daysOverdue/dueToday with {manual:''} (subset case).
    'status.recurrence.oneOff':        "One-off",
    'status.recurrence.noDaysSet':     "No days set",
    'status.recurrence.daysOfWeek':    "Days of week",
    'status.recurrence.everyWeekdays': "Every {days}",
    'status.recurrence.everyYearOn':   "Every year on {month} {day}",
    'status.recurrence.everyYear':     "Every year",
    'status.recurrence.everyDays.one':   "Every {n} day",
    'status.recurrence.everyDays.other': "Every {n} days",

    'status.badge.done':               "Done",
    'status.badge.inDaysOneOff.one':   "In {n} day — one-off",
    'status.badge.inDaysOneOff.other': "In {n} days — one-off",
    'status.badge.dueTodayOneOff':     "Due today — one-off",
    'status.badge.overdueOneOff':      "Overdue — one-off",
    'status.badge.dueTodayNeverDone':  "Due today — never done",
    'status.badge.daysOverdue.one':    "{n} day overdue{manual}",
    'status.badge.daysOverdue.other':  "{n} days overdue{manual}",
    'status.badge.dueToday':           "Due today{manual}",
    'status.badge.dueTomorrow':        "Due tomorrow{manual}",
    'status.badge.inDays':             "In {n} days{manual}",
    'status.badge.manualSuffix':       " (manual)",

    'status.lastDone.never':     "Never done",
    'status.lastDone.yesterday': "Done yesterday",
    'status.lastDone.daysAgo':   "Done {n} days ago",

    'status.home.daysLate.one':   "{n} day late",
    'status.home.daysLate.other': "{n} days late",
    'status.home.dueToday':       "due today",

    'status.pill.overdue':  "{n} overdue",
    'status.pill.dueToday': "{n} due today",

    'status.row.doneToday':   "✓ done today",
    'status.row.done':        "✓ done",
    'status.row.dueDate':     "due {date}",
    'status.row.dueTomorrow': "due tomorrow",
    'status.row.dueToday':    "due today",
    'status.row.overdue':     "overdue",
    'status.row.dueInDays':   "due in {n} days",

    'manageHouseholds.memberCount.one':   "{n} member",
    'manageHouseholds.memberCount.other': "{n} members",

    // ── Relative time (Brief #44c-2b) ───────────────────────────────────────
    // relativeDaysLabel() (lastCareLabel + Summary) and formatActivityTime()
    // are distinct formats — day-granularity vs minute/hour. daysAgo.one is
    // reachable only via a hypothetical caller; the day-granularity path maps
    // diff===1 to "Yesterday", so "1 day ago" is never displayed today.
    'relativeTime.today':              "Today",
    'relativeTime.yesterday':          "Yesterday",
    'relativeTime.someTimeAgo':        "some time ago",
    'relativeTime.daysAgo.one':        "{n} day ago",
    'relativeTime.daysAgo.other':      "{n} days ago",
    'relativeTime.activity.justNow':   "Just now",
    'relativeTime.activity.minutesAgo':"{n}m ago",
    'relativeTime.activity.hoursAgo':  "{n}h ago",
    // reserved for a future arrival-age label (former relativeArrivalLabel, removed #44-followup-2b)
    // Reuses relativeTime.today/.yesterday/.daysAgo for the day-granularity
    // branches; week/month/year branches below. The "{n}" plural branches are
    // only ever reached with n >= 2 (e.g. weeks = round(days/7) for 14..29 days),
    // so .one is a never-displayed safety form kept for tn() symmetry.

    // ── Reschedule / occurrence prompt (Brief #44c-2c) ──────────────────────
    // Reuses relativeTime.today for the "Today" legend chips. NOTE: pre-existing
    // pluralization inconsistency preserved verbatim — the yearly headline and
    // the delta pill are plural-aware (tn), while the interval/weekday headline
    // and interval recurrence summary are always "days" (fixed, byte-identical).
    'reschedule.markedDone':              "Marked done",
    'reschedule.notDoneUndo':             "Not done yet? Undo",
    'reschedule.keepOriginal.title':      "Keep Original Schedule",
    'reschedule.acceptModified.title':    "Accept Modified Schedule",
    'reschedule.todayIs':                 "Today is {date}",
    'reschedule.nextDue':                 "Next due: {date}",
    'reschedule.summaryDue':              "due {date}",
    'reschedule.recurrenceEveryDays.one':   "Every {n} day",
    'reschedule.recurrenceEveryDays.other': "Every {n} days",
    'reschedule.runningLate.one':           "Running {n} day late",
    'reschedule.runningLate.other':         "Running {n} days late",
    'reschedule.daysEarly.one':             "{n} day early",
    'reschedule.daysEarly.other':           "{n} days early",
    'reschedule.deltaLater.one':          "→ {n} day later",
    'reschedule.deltaLater.other':        "→ {n} days later",
    'reschedule.deltaEarlier.one':        "← {n} day earlier",
    'reschedule.deltaEarlier.other':      "← {n} days earlier",
    'reschedule.nextDueLabel':            "Next due",
    'reschedule.inDays.one':              "in {n} day",
    'reschedule.inDays.other':            "in {n} days",
    'reschedule.then':                    "Then {a} · {b}",
    'reschedule.keep.sameDates':          "Same dates as before.",
    'reschedule.modify.fromToday.one':    "Every {n} day, counted from today.",
    'reschedule.modify.fromToday.other':  "Every {n} days, counted from today.",
    'reschedule.yearly.everyYearOn':      "Every year on {anchor}",
    'reschedule.yearly.runningLate.one':  "Running {n} day late",
    'reschedule.yearly.runningLate.other':"Running {n} days late",
    'reschedule.yearly.runningEarly.one': "Running {n} day early",
    'reschedule.yearly.runningEarly.other':"Running {n} days early",
    'reschedule.yearly.moveAnchor':       "Move anchor to {date} every year",

    // ── Native confirm()/alert() dialogs (Brief #44-dialogs) ────────────────
    // Plain text only (native dialogs don't render HTML). No interpolation.
    'dialog.confirmDeleteTask':       "Permanently delete this task? This cannot be undone.",
    'dialog.confirmDeleteNote':       "Delete this note?",
    'dialog.confirmDeletePhoto':      "Delete this photo?",
    'dialog.confirmRemoveRecurrence': "This will remove the recurrence schedule. The task will become a one-off. Continue?",
    'dialog.confirmClearInstructions': "This will delete the instructions. Continue?", // #456-1
    'dialog.alertNoteOrPhoto':        "Please add a note or photo.",
    'dialog.alertPlantNameRequired':  "Please enter a plant name.",
    'dialog.alertTaskNameRequired':   "Please enter a task name.",
    'dialog.alertFrequencyInvalid':   "Please enter a valid frequency (minimum 1 day).",
    'dialog.alertWeekdayRequired':    "Please select at least one day of the week.",
    'dialog.alertMonthDayRequired':   "Please select a month and day.",
    'plantDetail.summary.yearN.one':  "{n} year",
    'plantDetail.summary.yearN.other':"{n} years",
    'photos.count.one':               "{n} photo",
    'photos.count.other':             "{n} photos",
    'confirm.cancel':                 "Cancel",
    'confirm.delete':                 "Delete",
    'confirm.remove':                 "Remove",
    'confirm.clear':                  "Clear",

    // ── Activity-feed verb map & sentence frames (Brief #44-verbmap) ─────────
    // careVerb.* is keyed by task type and resolved via careVerb() so #44f can
    // supply conjugated Spanish verbs (regó/abonó/…). These are 3rd-person
    // singular past-tense, actor-subject — no gender agreement needed.
    // #44f notes: (a) "checked pests on" bakes its preposition into the verb,
    // like Spanish "revisó plagas en" can; (b) activityFeed.noteOn's "{actor} on
    // {plant}" frame may read awkwardly in Spanish and could need reordering.
    // Built-in task names (BL-005). Saved in English; shown through these.
    // Keyed by TASK_CONFIG key; `example` is the first-time-setup sample task.
    'taskPreset.normal-water': "Watering",
    'taskPreset.refill-pot':   "Refill Self-Watering Pot",
    'taskPreset.fertilize':    "Fertilize",
    'taskPreset.check':        "Check",
    'taskPreset.repot':        "Repot",
    'taskPreset.prune':        "Prune",
    'taskPreset.check-pests':  "Check Pests",
    'taskPreset.rotate':       "Rotate",
    'taskPreset.example':      "Watering (Example)",
    'careVerb.water':     "watered",
    'careVerb.refill':    "refilled",
    'careVerb.fertilize': "fertilized",
    'careVerb.check':     "checked",
    'careVerb.repot':     "repotted",
    'careVerb.prune':     "pruned",
    'careVerb.pest':      "checked pests on",
    'careVerb.rotate':    "rotated",
    // Sentence frames — shared by the Home and Summary-tab activity feeds.
    'activityFeed.care':      "{actor} {verb} {plant}",
    'activityFeed.skipped':   "{actor} skipped {task}",
    'activityFeed.careOther': "{actor} · {task} — {plant}",
    'activityFeed.careCustom': "{actor} completed {task} for {plant}",
    'activityFeed.noteOn':    "{actor} on {plant}",
    'activityFeed.noteAdded': "{actor} added a note",
    // #435: confirmation before completing a task assigned to another member.
    // Cancel reuses the shared taskSheet.cancel key.
    'confirmComplete.title':   "This task is assigned to {name}",
    'confirmComplete.body':    "Complete it anyway? It will be recorded as done by you.",
    'confirmComplete.confirm': "Complete",
  },
  es: {
    // onboarding
    'onboarding.nameCapture.title': "¿Cómo quieres que te llamemos?",
    'onboarding.nameCapture.subtitle': "Así te verán los miembros de tu hogar.",
    'onboarding.nameCapture.placeholder': "Tu nombre",
    'onboarding.nameCapture.cta': "Empecemos",
    'onboarding.step.counter': "Paso {step} de 3",
    'onboarding.banner.label': "Empieza aquí",
    'onboarding.banner.step1': "Agrega una planta para empezar.",
    'onboarding.banner.step1Cta': "+ Agregar Planta",
    'onboarding.banner.step2': "Crea una tarea para regar tu planta cada 3 días.",
    'onboarding.banner.step2Cta': "Crea una tarea →",
    'onboarding.banner.step3': "Presiona ✓ Listo abajo para terminar la configuración ↓",
    'onboarding.inlineTask.markDone': "Marcar realizada",
    'onboarding.reminders.noteText': "Puedes activar las notificaciones cuando quieras desde el menú.",
    'onboarding.reminders.blockedTitle': "Las notificaciones están desactivadas",
    'onboarding.reminders.blockedBody': "Para activarlas: <strong>{path}</strong>.",
    'onboarding.reminders.blockedPathIos': "Ajustes del iPhone &rarr; Plant Care &rarr; Notificaciones",
    'onboarding.reminders.blockedPathAndroid': "Ajustes de Android &rarr; Apps &rarr; Plant Care &rarr; Notificaciones",
    'onboarding.reminders.title': "Mantente en sincronía con tu hogar",
    'onboarding.reminders.subtitle': "Recibe un aviso cuando alguien complete una tarea de cuidado.",
    'onboarding.reminders.enable': "Activar notificaciones",
    'onboarding.card.maybeLater': "Quizás después",
    'onboarding.calendarCard.noteText': "Puedes sincronizar tus tareas con tu app de Calendario cuando quieras desde el menú.",
    'onboarding.calendarCard.title': "Ve tus tareas en tu calendario",
    'onboarding.calendarCard.subtitle': "Tus tareas de cuidado aparecerán automáticamente como eventos del calendario (un solo evento por día).",
    'onboarding.calendarCard.subscribe': "Configurar sincronización a tu calendario",
    'onboarding.coachmark.demoRow': "{name} regó {plant} · recién",
    'onboarding.coachmark.feedTitle': "Este es el feed de actividad de tu hogar",
    'onboarding.coachmark.feedBody': "Cada acción de cuidado aparece aquí en tiempo real. Olvídate de adivinar \"quién hizo qué\": todo tu hogar en sincronía.",
    'onboarding.coachmark.gotIt': "Entendido",
    'onboarding.coachmark.youFallback': "Tú",
    'onboarding.coachmark.plantFallback': "tu planta",
    'onboarding.caringCoachmark.title': "Tus tareas diarias viven aquí",
    'onboarding.caringCoachmark.body': "Ve qué necesita atención hoy y qué viene esta semana.",
    'onboarding.tasksBanner.step3': "Presiona ✓ Listo abajo para terminar la configuración",
    'onboarding.addTask.label': "Tu tarea de cuidado",
    'onboarding.addTask.instruction': "Preparamos una tarea de riego por ti. Ajústala o presiona Agregar tarea para continuar.",

    // taskSheet
    'taskSheet.step1.title': "Agregar Tarea",
    'taskSheet.step2.addButton': "Agregar Tarea",
    'taskSheet.type.added': "Agregada",
    'taskSheet.type.custom': "Personalizada",
    'taskSheet.customTask.header': "Tarea Personalizada",
    'taskSheet.field.taskName': "Nombre de la tarea",
    'taskSheet.field.taskNamePlaceholder': "ej. Rociar hojas",
    'taskSheet.field.owner': "Responsable",
    'taskSheet.field.dueDate': "Fecha de vencimiento",
    'taskSheet.field.startFrom': "Comenzar desde",
    'taskSheet.field.firstDueDate': "Primera fecha de vencimiento",
    'taskSheet.field.nextDueDate': "Próxima fecha de vencimiento",
    'taskSheet.field.howOften': "Con qué frecuencia",
    'taskSheet.icon.tapToChange': "presiona el ícono para cambiarlo",
    'taskSheet.recurrence.oneOff': "Una vez",
    'taskSheet.recurrence.interval': "Cada X días",
    'taskSheet.recurrence.weekdays': "Días fijos", // #452: shortened from "Días de la semana" — it wrapped at 390pt and, in the equal-height chooser grid, doubled all four pills
    'taskSheet.recurrence.yearly': "Anual",
    'taskSheet.recurrence.daysBetween': "días entre tareas",
    'taskSheet.instructions.label': "Instrucciones",
    'taskSheet.instructions.subtitle': "Cómo hacer esta tarea",
    'taskSheet.instructions.placeholder': "ej. Regar despacio hasta que drene por abajo",
    'taskSheet.instructions.counter': "{n} / {max}",
    'taskSheet.instructions.viewerTitle': "Instrucciones",
    'taskSheet.instructions.updatedBy': "Última edición por {name} · {date}",
    'taskSheet.instructions.close': "Cerrar",
    'taskSheet.instructions.viewAria': "Ver instrucciones",
    'taskSheet.pause.label': "Pausar tarea",
    'taskSheet.pause.subtitle': "Omitir hasta reanudar",
    'taskSheet.delete': "Eliminar tarea",
    'taskSheet.cancel': "Cancelar",
    'taskSheet.back': "Atrás",
    'taskSheet.saveChanges': "Guardar Cambios",
    'taskSheet.recSummary.yearlyLeap': "Se repite cada año el 29 de Feb (1 de Mar en años no bisiestos)",
    'taskSheet.recSummary.yearlyOn': "Se repite cada año el {day} de {month}",
    'taskSheet.recSummary.everyDays.one': "se repite cada {n} día",
    'taskSheet.recSummary.everyDays.other': "se repite cada {n} días",
    'taskSheet.recSummary.everyWeekdays': "se repite los {days}",
    'taskSheet.recSummary.started': "Comenzó",
    'taskSheet.recSummary.starts': "Comienza",
    'taskSheet.recSummary.firstOccurrence': "Primera vez:",
    'taskSheet.recSummary.firstDueWasLate.one': "La primera fecha de vencimiento era el {date} — {n} día de retraso.",
    'taskSheet.recSummary.firstDueWasLate.other': "La primera fecha de vencimiento era el {date} — {n} días de retraso.",
    'taskSheet.recSummary.lastDoneNextDue': "Realizada por última vez el {lastDone} · vence {nextDue}",
    'taskSheet.recSummary.lateKeepHint': "Si no cambias la fecha, se mantiene este programa. Si la cambias, se reinicia desde la nueva fecha.",
    'taskSheet.recSummary.lastDoneLate.one': "Realizada por última vez el {date} — {n} día de retraso.",
    'taskSheet.recSummary.lastDoneLate.other': "Realizada por última vez el {date} — {n} días de retraso.",
    'taskSheet.overdueSheet.skip': "Omitir esta vez",
    'taskSheet.overdueSheet.editTask': "Editar tarea",

    // addPlant
    'addPlant.step1.title': "Elige un ícono",
    'addPlant.step1.subtitle': "Elige uno que se parezca a la tuya",
    'addPlant.tab.all': "Todos (35)",
    'addPlant.tab.foliage': "🌿 Follaje",
    'addPlant.tab.flowers': "🌸 Flores",
    'addPlant.tab.edibles': "🍋 Comestibles",
    'addPlant.photo.divider': "¿ninguno se parece a la tuya?",
    'addPlant.photo.added': "Foto agregada",
    'addPlant.photo.usedAsIcon': "Se usará como el ícono de tu planta",
    'addPlant.photo.remove': "Quitar",
    'addPlant.photo.addInstead': "Mejor agrega una foto",
    'addPlant.photo.later': "También puedes hacer esto después desde la página de la planta",
    'addPlant.done': "Listo",
    'addPlant.next': "Siguiente →",
    'addPlant.step2.heading': "Ponle un nombre",
    'addPlant.step2.subtext': "Siempre puedes cambiarlo después",
    'addPlant.step2.nameLabel': "Nombre",
    'addPlant.step2.namePlaceholder': "ej. Monstera",
    'addPlant.step2.nameHint': "La verde, La grande…",
    'addPlant.step3.heading': "¿Cuándo llegó {name} a casa?",
    'addPlant.step3.subtext': "Te mostraremos cuánto tiempo llevas cuidándola.",
    'addPlant.arrivalDate.label': "Fecha de llegada",
    'addPlant.arrivalDate.optional': "Opcional — puedes omitir esto",
    'addPlant.step3.addButton': "Agregar {name}",
    'addPlant.duplicate.title': "Ya tienes una {name}",
    'addPlant.duplicate.body': "Ponle un nombre distinto para diferenciarlas — o omite y la llamaremos '{name} 2'.",
    'addPlant.duplicate.altPlaceholder': "Nombre alternativo…",

    // auth
    'auth.error.title': "No se pudo cargar el hogar",
    'auth.error.signOut': "Cerrar sesión",
    'auth.error.noHousehold': "Tu cuenta no está asociada a ningún hogar. Contacta al administrador de tu hogar.",
    'auth.error.notMember': "No apareces como miembro de este hogar.",
    'load.error.title': "Sin conexión",
    'load.error.body': "Revisa tu conexión a internet e inténtalo de nuevo.",
    'load.error.retry': "Reintentar",
    'menu.toast.couldNotLoadPleaseRetry': "No se pudo cargar — inténtalo de nuevo",
    'auth.login.emailPlaceholder': "Correo electrónico",
    'auth.login.passwordPlaceholder': "Contraseña",
    'auth.login.showPassword': "Mostrar contraseña",
    'auth.login.hidePassword': "Ocultar contraseña",
    'auth.login.signIn': "Iniciar Sesión",
    'auth.forgot.link': "¿Olvidaste tu contraseña?",
    'auth.forgot.title': "Restablecer Contraseña",
    'auth.forgot.body': "Ingresa tu email y te enviaremos un enlace para establecer una nueva contraseña.",
    'auth.forgot.send': "Enviar enlace",
    'auth.forgot.sending': "Enviando…",
    'auth.forgot.back': "Volver a iniciar sesión",
    'auth.forgot.sentTitle': "Revisa tu Email",
    'auth.forgot.sentBody': "Si existe una cuenta con ese email, te enviamos un enlace para restablecerla.",
    'auth.forgot.errorInvalidEmail': "Ingresa un email válido.",
    'auth.forgot.errorRateLimit': "Demasiadas solicitudes. Espera unos minutos e inténtalo de nuevo.",
    'auth.forgot.errorGeneric': "No se pudo enviar el enlace. Revisa tu conexión e inténtalo de nuevo.",
    'oauth.consent.title': "¿Conectar {client} con Plant Care?",
    'oauth.consent.body': "{client} podrá ver y actualizar las plantas, tareas de cuidado y notas de tus hogares, en tu nombre. Podrá marcar tareas como hechas y agregar notas como si fueras tú.",
    'oauth.consent.signedInAs': "Sesión iniciada como {email}",
    'oauth.consent.otherAccount': "Usar otra cuenta",
    'oauth.consent.allow': "Permitir",
    'oauth.consent.deny': "Rechazar",
    'oauth.consent.loading': "Revisando la solicitud…",
    'oauth.consent.redirecting': "Volviendo a {client}…",
    'oauth.consent.error': "Esta solicitud de conexión ya no es válida. Vuelve a conectar desde {client}.",
    'oauth.consent.errorNoClient': "Esta solicitud de conexión ya no es válida. Vuelve a conectar desde la app que estabas usando.",
    'oauth.consent.openApp': "Abrir Plant Care",
    'auth.reset.title': "Establecer Nueva Contraseña",
    'auth.reset.newPasswordPlaceholder': "Nueva contraseña",
    'auth.reset.confirmPasswordPlaceholder': "Confirma la nueva contraseña",
    'auth.reset.save': "Guardar",
    'auth.reset.errorTooShort': "La contraseña debe tener al menos 8 caracteres.",
    'auth.reset.errorMismatch': "Las contraseñas no coinciden.",
    'auth.reset.successTitle': "Contraseña Actualizada",
    'auth.reset.successBody': "Tu contraseña se ha actualizado. Redirigiendo al inicio de sesión…",

    // install
    'install.takeover.title': "Instala Plant Care",
    'install.takeover.lead': "Agrégala a tu pantalla de inicio para empezar.",
    'install.steps.tapShare': "Presiona el botón {share} en la barra inferior. Si no lo ves, presiona {more} primero. Si no ves ninguno, búscalo en {menu} en la barra de direcciones.",
    'install.steps.shareLabel': "Compartir",
    'install.steps.menuLabel': "Menú de la página",
    'install.steps.viewMore': "Presiona {label}",
    'install.steps.viewMoreLabel': "Ver Más",
    'install.steps.addToHome': "Desplázate hasta {label}",
    'install.steps.addToHomeLabel': "Agregar a pantalla de inicio ➕",
    'install.steps.tapAdd': "Presiona {label}",
    'install.steps.addLabel': "Agregar",
    'install.steps.openApp': "Cierra Safari y abre {icon} Plant Care desde tu pantalla de inicio como una app normal",
    'install.openInSafari.title': "Abre en Safari",
    'install.openInSafari.lead': "Plant Care solo se puede instalar desde Safari. Para continuar:",
    'install.openInSafari.copyLink': "Copia este link:",
    'install.openInSafari.openSafari': "Abre la app {label}",
    'install.openInSafari.safariLabel': "Safari",
    'install.openInSafari.paste': "Pega el link y sigue los pasos de instalación",
    'install.openInSafari.footer': "Esta pantalla permanece hasta que instales la app.",

    // menu
    'menu.section.profile': "Perfil",
    'menu.section.reminders': "Recordatorios y Notificaciones",
    'menu.section.account': "Cuenta",
    'menu.item.syncCalendar': "Sincronizar con el Calendario",
    'menu.item.changePassword': "Cambiar Contraseña",
    'menu.item.signOut': "Cerrar Sesión",
    'profile.editTitle': "Editar Perfil",
    'profile.displayNameLabel': "Nombre",
    'profile.avatarInitialLabel': "Inicial del avatar",
    'profile.avatarInitialHint': "Se muestra en tu círculo de avatar. Un carácter.",
    'profile.nameRequired': "Ingresa un nombre.",
    'menu.language': "Idioma",
    'menu.notifications.label': "Notificaciones",
    'menu.notifications.blocked': "Bloqueadas",
    'menu.notifications.on': "Activadas",
    'menu.notifications.off': "Desactivadas",
    'menu.notifications.body': "Recibe un aviso en tu teléfono cuando alguien de tu hogar complete una tarea de cuidado.",
    'menu.notifications.enable': "Activar",
    'menu.changePassword.newLabel': "Nueva contraseña",
    'menu.changePassword.newPlaceholder': "Al menos 8 caracteres",
    'menu.changePassword.confirmLabel': "Confirma la contraseña",
    'menu.changePassword.confirmPlaceholder': "Repite la nueva contraseña",
    'menu.changePassword.errorTooShort': "La contraseña debe tener al menos 8 caracteres.",
    'menu.toast.undo': "Deshacer",
    'caring.toast.skipped': "Omitida: {task} · {plant}",
    'caring.toast.doneNextDue': "{task} · {plant} · vence {date}",
    'caring.toast.doneChanged': "{task} · {plant} · programa cambiado · vence {date}",
    'caring.swipe.cantSkip': "Las tareas de única vez no se pueden omitir",
    'caring.swipe.onlyNext': "Solo se puede omitir la próxima fecha",
    'menu.toast.noteAdded': "Nota agregada",
    'menu.toast.couldNotSaveTapRetry': "No se pudo guardar — presiona Guardar para reintentar",
    'menu.toast.couldNotSavePleaseRetry': "No se pudo guardar — inténtalo de nuevo",
    'menu.toast.householdNameUpdated': "&#10003; Nombre de tu hogar actualizado",
    'menu.toast.passwordUpdated': "&#128274; ¡Contraseña actualizada!",
    'menu.toast.couldNotLoadImage': "No se pudo cargar la imagen",
    'menu.toast.photoLimitReached': "Límite de fotos alcanzado — administra las fotos primero",
    'menu.toast.couldNotSavePhoto': "No se pudo guardar la foto",
    'menu.toast.couldNotFindPhoto': "No se pudo encontrar la foto",
    'menu.toast.plantSaved': "✅ ¡Planta guardada!",
    'menu.toast.plantAdded': "🌱 ¡Planta agregada!",
    'menu.toast.taskAdded': "✅ ¡Tarea agregada!",
    'menu.toast.taskSaved': "✅ ¡Tarea guardada!",
    'menu.toast.taskDeleted': "🗑️ ¡Tarea eliminada!",
    'menu.toast.plantDeleted': "{name} eliminada",
    'menu.toast.notificationsEnabled': "Notificaciones activadas",
    'menu.toast.notificationsEnabledBang': "🔔 ¡Notificaciones activadas!",
    'menu.toast.notificationsNotEnabled': "No se activaron las notificaciones",
    'menu.toast.notificationsOffThisDevice': "Notificaciones desactivadas en este dispositivo",
    'savedData.updating': "Actualizando…",
    'savedData.offline': "Sin conexión · datos guardados",
    'savedData.waitToast': "Un momento, actualizando primero",
    'savedData.offlineToast': "Sin conexión: los cambios necesitan internet",

    // calendarSync
    'calendarSync.intro': "Las tareas aparecen como un evento en tu app de calendario.",
    'calendarSync.scope.my': "Mis tareas",
    'calendarSync.scope.all': "Todas las tareas",
    'calendarSync.scope.myBlurb': "Solo las tareas asignadas a ti.",
    'calendarSync.scope.allBlurb': "Todas las tareas de tu hogar.",
    'calendarSync.app.google': "Google Calendar",
    'calendarSync.app.apple': "Calendario de Apple",
    'calendarSync.schedule.daily': "Todos los días a las {time}",
    'calendarSync.schedule.split': "Semana (Lun-Vie) {weekday} · Fin de semana {weekend}",
    'calendarSync.action.subscribe': "Suscribirse",
    'calendarSync.action.modify': "Modificar",
    'calendarSync.action.switchApp': "Cambiar de App",
    'calendarSync.action.unsubscribe': "Cancelar suscripción",
    'calendarSync.handoffNotice': "Al presionar Suscribirse se abrirá {app}. Presiona Permitir cuando se te pida agregar el feed.",
    'calendarSync.state1.chooseFeed': "Elige un feed",
    'calendarSync.state1.calendarAppLabel': "App de calendario",
    'calendarSync.state1.yourCalendarApp': "tu app de calendario",
    'calendarSync.state1.scheduleTime': "Hora programada",
    'calendarSync.state1.weekdaysLabel': "Lun &ndash; Vie",
    'calendarSync.state1.allDaysLabel': "Todos los días",
    'calendarSync.state1.weekendToggle': "Horario distinto los fines de semana",
    'calendarSync.state1.weekendLabel': "Sáb &amp; Dom",
    'calendarSync.options.activeSyncs': "SINCRONIZACIONES ACTIVAS",
    'calendarSync.options.noSyncs': "Aún no hay sincronizaciones — agrega una abajo.",
    'calendarSync.options.getHelp': "Obtener Ayuda",
    'calendarSync.options.getHelpSub': "Solución de problemas y consejos",
    'calendarSync.getHelp.title': "Solución de problemas",
    'calendarSync.getHelp.item1': "Espera un momento — el calendario puede tardar un poco en sincronizar después de agregar un feed nuevo.",
    'calendarSync.getHelp.item2': "Abre la app de calendario directamente y desliza hacia abajo para actualizar.",
    'calendarSync.getHelp.item3': "Asegúrate de que el calendario de Plant Care esté visible — presiona Calendarios abajo y verifica que esté activado.",
    'calendarSync.getHelp.item4': "Si no ves eventos después de suscribirte, verifica que el calendario esté marcado/visible en la lista de tu app de calendario.",
    'calendarSync.confirm.title': "¿Funcionó?",
    'calendarSync.confirm.body': "Revisa tu app de calendario para ver tus eventos de cuidado de plantas y luego cuéntanos.",
    'calendarSync.confirm.yes': "Sí, veo mis tareas",
    'calendarSync.confirm.noHelp': "No las veo &mdash; Obtener Ayuda",
    'calendarSync.confirm.confirmed': "Confirmado y funcionando",
    'calendarSync.confirm.close': "Cerrar",
    'calendarSync.confirm.needHelp': "¿Necesitas ayuda?",
    'calendarSync.switch.title': "Cambiar de app de calendario",
    'calendarSync.switch.intro': "Primero elimina el feed {scope} actual de {app}, luego elige la nueva app y suscríbete de nuevo.",
    'calendarSync.unsubscribe.body': "Para detener estos eventos, elimina el feed de tu app de calendario:",
    'calendarSync.unsubscribe.confirm': "Ya lo eliminé",
    'calendarSync.removeFeed.google': "En Google Calendar, abre <strong>Configuración &rarr; el calendario de Plant Care</strong> y elige <strong>Cancelar suscripción</strong>. Esto solo elimina el feed del calendario, no tu cuenta de Plant Care.",
    'calendarSync.removeFeed.apple': "Ve a <strong>Ajustes &rarr; Calendario &rarr; Cuentas</strong>, busca el feed de Plant Care y presiona <strong>Eliminar cuenta</strong> — esto solo elimina el feed del calendario, no tu cuenta de Plant Care.",
    'calendarSync.toast.loading': "Cargando datos de tu hogar… inténtalo de nuevo en un momento.",
    'calendarSync.aria.back': "Atrás",
    'calendarSync.aria.close': "Cerrar",

    // home
    'home.householdFallback': "Mi hogar",
    'home.yourHouseholds': "Tus hogares",
    'home.manageHouseholds': "Administrar hogares",
    'home.tabPlants': "Mis plantas",
    'home.tabCaring': "Cuidar",
    'home.emptyTitle': "Tus plantas viven aquí",
    'home.emptySub': "Agrega una planta para empezar a registrar su cuidado.",
    'home.myPlants': "Mis plantas",
    'home.allGood': "Todo bien",
    'home.moreTasksAria': "{n} más",
    'home.addPlant': "Agregar Planta",
    'home.needsAttention': "Necesita Atención Hoy",
    'home.allDoneToday': "¡Todo Listo por Hoy!",
    'home.recentActivity': "Actividad Reciente",
    'home.viewMore': "Ver Más",
    'home.activityEmpty': "Las acciones de cuidado aparecerán aquí",
    'home.aria.reportBug': "Reportar un error",
    'home.aria.markDone': "Marcar realizada",
    'home.aria.addNote': "Agregar nota",
    'home.aria.resume': "Reanudar",
    'home.aria.dismiss': "Descartar",
    'home.lastCare': "Último cuidado:",
    'home.unnamedHousehold': "Hogar",
    'home.unknownAuthor': "Desconocido",
    'home.authorFallback': "Alguien",
    'home.taskFallback': "tarea",
    'home.careFallback': "cuidado",

    // caring
    'caring.doneToday': "Realizadas hoy",
    'caring.emptyTitle': "Aquí cuidas tus plantas",
    'caring.emptySub': "Las tareas pendientes aparecerán aquí",
    'caring.upcoming': "Próximamente",
    'caring.allClear': "Todo al día",
    'caring.noTasksToday': "Sin tareas hoy",

    // plantDetail
    'plantDetail.aria.editPlant': "Editar planta",
    'plantDetail.tabSummary': "Resumen",
    'plantDetail.tabTasks': "Tareas",
    'plantDetail.tabNotes': "Notas",
    'plantDetail.tabCareLog': "Historial",
    'plantDetail.addTask': "Agregar tarea",
    'plantDetail.aria.addFab': "Agregar",
    'plantDetail.summary.homeTitle': "Tu {name} está en casa",
    'plantDetail.summary.emptySub': "Agrega una tarea para empezar a registrar su cuidado. Tu progreso aparecerá aquí.",
    'plantDetail.summary.daysOfCare': "días de cuidado",
    'plantDetail.summary.homeSince': "En casa desde {date}",
    'plantDetail.summary.arrivalPromptSub': "Establece una fecha de llegada para empezar a registrar los días de cuidado.",
    'plantDetail.summary.photoTimeline': "Galería de fotos",
    'plantDetail.summary.photoCount': "{n} fotos · presiona para ver",
    'plantDetail.summary.needsAttention': "Necesita atención hoy",
    'plantDetail.summary.noUpcoming': "Sin tareas próximas",
    'plantDetail.summary.noActivity': "Aún no hay actividad",
    'plantDetail.tasks.emptyTitle': "Aún no hay tareas",
    'plantDetail.tasks.emptySub': "Agrega una tarea de cuidado para empezar a registrar lo que tu {name} necesita.",
    'plantDetail.tasks.noneForFilter': "Sin tareas para los usuarios seleccionados",
    'plantDetail.tasks.listHeader': "Lista de tareas",
    'plantDetail.notes.emptyTitle': "Aún no hay notas",
    'plantDetail.notes.emptySub': "Anota observaciones sobre tu {name} — crecimiento, salud, cualquier cosa que valga la pena recordar. Presiona el botón de abajo para agregar una.",
    'plantDetail.notes.noneForFilter': "Sin notas para los usuarios seleccionados",
    'plantDetail.careLog.emptyTitle': "Aún no hay cuidados registrados",
    'plantDetail.careLog.emptySub': "Tus tareas realizadas y notas aparecerán aquí.",
    'plantDetail.careLog.skipped': "Omitida",

    // taskCard
    'taskCard.paused': "Pausada",
    'taskCard.done': "Realizada",

    // manageHouseholds
    'manageHouseholds.title': "Administrar Hogares",
    'manageHouseholds.yourHousehold': "Tu hogar",
    'manageHouseholds.editName': "Editar Nombre",
    'manageHouseholds.membersLabel': "Miembros",
    'manageHouseholds.unknownMember': "Desconocido",
    'manageHouseholds.role': "Miembro",
    'manageHouseholds.youBadge': "TÚ",
    'manageHouseholds.activityTitle': "Actividad del hogar",
    'manageHouseholds.noActivity': "Aún no hay actividad.",
    'manageHouseholds.noActivityFiltered': "Aún no hay actividad para los usuarios seleccionados.",
    'manageHouseholds.careFallback': "Cuidado",

    // notes
    'notes.addPhoto': "Agregar foto",
    'notes.addNote.title': "Agregar Nota",
    'notes.takePhoto': "Agregar una foto",
    'notes.useDefaultPhoto': "Usar foto predeterminada",
    'notes.captionPlaceholder': "Agrega un comentario&hellip; (opcional)",
    'notes.retake': "Cambiar",
    'notes.aria.removePhoto': "Quitar foto",
    'notes.defaultPhotoLabel': "Foto predeterminada",
    'notes.coach.title': "Replica tu última foto",
    'notes.coach.body': "Usa el mismo ángulo/distancia. ¡Ayuda a ver el progreso!",
    'notes.coach.bodyAlt': "¡El mismo ángulo ayuda a registrar el progreso!",
    'notes.editNote.subtitle': "Editar nota",
    'notes.deleteNote': "Eliminar nota",
    'notes.saving': "Guardando…",

    // photos
    'photos.lastPhoto': "Última foto",
    'photos.aria.close': "Cerrar",
    'photos.aria.previous': "Anterior",
    'photos.aria.next': "Siguiente",
    'photos.slideshow.noteLabel': "NOTA",
    'photos.slideshow.count': "{current} de {total}",
    'photos.noNote': "Sin nota.",
    'photos.cap.title': "Límite de fotos alcanzado",
    'photos.cap.body': "Cada planta puede tener hasta {cap} fotos. Para agregar una nueva, primero debes eliminar una foto existente.",
    'photos.cap.deleteOldest': "Eliminar la foto más antigua",
    'photos.managePhotos': "Administrar fotos",
    'photos.loading': "Cargando…",
    'photos.noPhotos': "Aún no hay fotos.",
    'photos.delete': "Eliminar",

    // editPlant
    'editPlant.setDate': "Establecer fecha",
    'editPlant.sublabelPhoto': "Presiona Cambiar para volver a sacarla, elegir una nueva o usar un ícono",
    'editPlant.sublabelEmoji': "Presiona Cambiar para elegir un nuevo ícono o agregar una foto",
    'editPlant.iconLabel': "ÍCONO DE LA PLANTA",
    'editPlant.plantIcon': "Ícono de la planta",
    'editPlant.change': "Cambiar",
    'editPlant.nameLabel': "NOMBRE",
    'editPlant.namePlaceholder': "Nombre de la planta",
    'editPlant.arrivalDateLabel': "FECHA DE LLEGADA",
    'editPlant.whenArrive': "¿Cuándo llegó a casa?",
    'editPlant.deletePlant': "Eliminar planta",
    'editPlant.deleteConfirmBody': "Esto eliminará permanentemente la planta y todas sus tareas, notas e historial de cuidados. Esta acción es irreversible.",
    'editPlant.deleteConfirmYes': "Sí, eliminar para siempre",
    'editPlant.saveChanges': "Guardar cambios",

    // emojiPicker

    // status
    'status.recurrence.oneOff': "Única vez",
    'status.recurrence.noDaysSet': "Sin días seleccionados",
    'status.recurrence.daysOfWeek': "Días de la semana",
    'status.recurrence.everyWeekdays': "Los {days}",
    'status.recurrence.everyYearOn': "Cada año el {day} de {month}",
    'status.recurrence.everyYear': "Cada año",
    'status.recurrence.everyDays.one': "Cada {n} día",
    'status.recurrence.everyDays.other': "Cada {n} días",
    'status.badge.done': "Realizada",
    'status.badge.inDaysOneOff.one': "En {n} día — única vez",
    'status.badge.inDaysOneOff.other': "En {n} días — única vez",
    'status.badge.dueTodayOneOff': "Vence hoy — única vez",
    'status.badge.overdueOneOff': "Vencida — única vez",
    'status.badge.dueTodayNeverDone': "Vence hoy — nunca realizada",
    'status.badge.daysOverdue.one': "{n} día de retraso{manual}",
    'status.badge.daysOverdue.other': "{n} días de retraso{manual}",
    'status.badge.dueToday': "Vence hoy{manual}",
    'status.badge.dueTomorrow': "Vence mañana{manual}",
    'status.badge.inDays': "En {n} días{manual}",
    'status.badge.manualSuffix': " (manual)",
    'status.lastDone.never': "Nunca realizada",
    'status.lastDone.yesterday': "Realizada ayer",
    'status.lastDone.daysAgo': "Realizada hace {n} días",
    'status.home.daysLate.one': "{n} día de retraso",
    'status.home.daysLate.other': "{n} días de retraso",
    'status.home.dueToday': "vence hoy",
    'status.pill.overdue': "{n} vencidas",
    'status.pill.dueToday': "{n} vencen hoy",
    'status.row.doneToday': "✓ realizada hoy",
    'status.row.done': "✓ realizada",
    'status.row.dueDate': "vence {date}",
    'status.row.dueTomorrow': "vence mañana",
    'status.row.dueToday': "vence hoy",
    'status.row.overdue': "vencida",
    'status.row.dueInDays': "vence en {n} días",

    // manageHouseholds
    'manageHouseholds.memberCount.one': "{n} miembro",
    'manageHouseholds.memberCount.other': "{n} miembros",

    // relativeTime
    'relativeTime.today': "Hoy",
    'relativeTime.yesterday': "Ayer",
    'relativeTime.someTimeAgo': "hace algún tiempo",
    'relativeTime.daysAgo.one': "hace {n} día",
    'relativeTime.daysAgo.other': "hace {n} días",
    'relativeTime.activity.justNow': "Recién",
    'relativeTime.activity.minutesAgo': "hace {n}m",
    'relativeTime.activity.hoursAgo': "hace {n}h",

    // reschedule
    'reschedule.markedDone': "Marcada como hecha",
    'reschedule.notDoneUndo': "¿Aún no está hecha? Deshacer",
    'reschedule.keepOriginal.title': "Mantener Programa Original",
    'reschedule.acceptModified.title': "Aceptar Programa Modificado",
    'reschedule.todayIs': "Hoy es {date}",
    'reschedule.nextDue': "Próximo vencimiento: {date}",
    'reschedule.summaryDue': "vence {date}",
    'reschedule.recurrenceEveryDays.one': "Cada {n} día",
    'reschedule.recurrenceEveryDays.other': "Cada {n} días",
    'reschedule.runningLate.one': "{n} día de retraso",
    'reschedule.runningLate.other': "{n} días de retraso",
    'reschedule.daysEarly.one': "{n} día de adelanto",
    'reschedule.daysEarly.other': "{n} días de adelanto",
    'reschedule.deltaLater.one': "→ {n} día después",
    'reschedule.deltaLater.other': "→ {n} días después",
    'reschedule.deltaEarlier.one': "← {n} día antes",
    'reschedule.deltaEarlier.other': "← {n} días antes",
    'reschedule.nextDueLabel': "Próximo vencimiento",
    'reschedule.inDays.one': "en {n} día",
    'reschedule.inDays.other': "en {n} días",
    'reschedule.then': "Luego {a} · {b}",
    'reschedule.keep.sameDates': "Mismas fechas que antes.",
    'reschedule.modify.fromToday.one': "Cada {n} día, contado desde hoy.",
    'reschedule.modify.fromToday.other': "Cada {n} días, contados desde hoy.",
    'reschedule.yearly.everyYearOn': "Cada año el {anchor}",
    'reschedule.yearly.runningLate.one': "{n} día de retraso",
    'reschedule.yearly.runningLate.other': "{n} días de retraso",
    'reschedule.yearly.runningEarly.one': "{n} día de adelanto",
    'reschedule.yearly.runningEarly.other': "{n} días de adelanto",
    'reschedule.yearly.moveAnchor': "Mover la fecha base al {date} cada año",

    // dialog
    'dialog.confirmDeleteTask': "¿Eliminar esta tarea permanentemente? Esta acción es irreversible.",
    'dialog.confirmDeleteNote': "¿Eliminar esta nota?",
    'dialog.confirmDeletePhoto': "¿Eliminar esta foto?",
    'dialog.confirmRemoveRecurrence': "Esto quitará la recurrencia. ¿Continuar?",
    'dialog.confirmClearInstructions': "Esto borrará las instrucciones. ¿Continuar?",
    'dialog.alertNoteOrPhoto': "Agrega una nota o una foto.",
    'dialog.alertPlantNameRequired': "Ingresa un nombre para la planta.",
    'dialog.alertTaskNameRequired': "Ingresa un nombre para la tarea.",
    'dialog.alertFrequencyInvalid': "Ingresa una frecuencia válida (mínimo 1 día).",
    'dialog.alertWeekdayRequired': "Selecciona al menos un día de la semana.",
    'dialog.alertMonthDayRequired': "Selecciona un mes y un día.",
    'plantDetail.summary.yearN.one': "{n} año",
    'plantDetail.summary.yearN.other': "{n} años",
    'photos.count.one': "{n} foto",
    'photos.count.other': "{n} fotos",
    'confirm.cancel': "Cancelar",
    'confirm.delete': "Eliminar",
    'confirm.remove': "Quitar",
    'confirm.clear': "Borrar",

    // careVerb
    'taskPreset.normal-water': "Regar",
    'taskPreset.refill-pot': "Rellenar maceta con autorriego",
    'taskPreset.fertilize': "Fertilizar",
    'taskPreset.check': "Revisar",
    'taskPreset.repot': "Trasplantar",
    'taskPreset.prune': "Podar",
    'taskPreset.check-pests': "Revisar plagas",
    'taskPreset.rotate': "Girar",
    'taskPreset.example': "Regar (ejemplo)",
    'careVerb.water': "regó",
    'careVerb.refill': "rellenó",
    'careVerb.fertilize': "fertilizó",
    'careVerb.check': "revisó",
    'careVerb.repot': "trasplantó",
    'careVerb.prune': "podó",
    'careVerb.pest': "revisó plagas en",
    'careVerb.rotate': "giró",

    // activityFeed
    'activityFeed.care': "{actor} {verb} {plant}",
    'activityFeed.skipped': "{actor} omitió {task}",
    'activityFeed.careOther': "{actor} realizó {task} en {plant}",
    'activityFeed.careCustom': "{actor} realizó {task} en {plant}",
    'activityFeed.noteOn': "{actor} creó una nota en {plant}",
    'activityFeed.noteAdded': "{actor} creó una nota",

    // confirmComplete
    'confirmComplete.title': "Esta tarea está asignada a {name}",
    'confirmComplete.body': "¿Quieres completarla de todos modos? Se registrará como realizada por ti.",
    'confirmComplete.confirm': "Completar",
  },
};
// #44g: device-persisted UI language. Absent → 'en' (existing default). Explicit
// choice only — no auto-detection from navigator.language. Storage/computation
// locale (en-CA, noon-anchor) is unaffected; this drives display strings/dates.
export let activeLocale = localStorage.getItem('locale') === 'es' ? 'es' : 'en';

export function t(key, vars) {
  const dict = TRANSLATIONS[activeLocale] ?? TRANSLATIONS.en;
  let str = dict[key];
  if (str === undefined) return key; // visible fallback — never throws
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      str = str.replaceAll(`{${name}}`, String(value));
    }
  }
  return str;
}

// Pluralized lookup (Brief #44c-2a). Picks `${key}.one` / `${key}.other` via
// Intl.PluralRules for the active locale (English/Spanish are both one/other,
// so a manual .one/.other pair per string is sufficient — no CLDR few/many).
// `{n}` is auto-injected; extra `vars` merge in. Non-finite n falls to 'other'.
export function tn(key, n, vars) {
  const form = (typeof n === 'number' && Number.isFinite(n))
    ? new Intl.PluralRules(activeLocale).select(n)
    : 'other';
  return t(`${key}.${form}`, { n, ...(vars || {}) });
}

// BCP-47 locale for on-screen date/time formatting (Brief #44c-2d). Maps the
// active app locale to the tag passed to toLocale*/Intl.DateTimeFormat. 'en'
// resolves to 'en-US' — byte-identical to the prior hardcoded value. Storage/
// compute formatting (todayStr → en-CA) intentionally does NOT route through here.
export function displayLocale() {
  return activeLocale === 'en' ? 'en-US' : activeLocale;
}

// The only place the language changes (the language toggle in the menu).
export function setLocale(locale) {
  activeLocale = locale;
}

// Care-action verbs keyed by task type (Brief #44-verbmap). Resolved through the
// dictionary (careVerb.*) so #44f can supply conjugated Spanish verbs without a
// code change. Returns undefined for task types with no verb, which preserves the
// activity-feed "{actor} · {task} — {plant}" fallback frame branching.
export const CARE_VERB_TYPES = ['water', 'refill', 'fertilize', 'check', 'repot', 'prune', 'pest', 'rotate'];
export function careVerb(taskType) {
  return CARE_VERB_TYPES.includes(taskType) ? t(`careVerb.${taskType}`) : undefined;
}

// Short month names for the yearly-task summary (taskSheet.recSummary.yearlyOn).
export const YEARLY_MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// #44f (Cluster A): dormant locale map for the short-month labels; es data +
// rationale are defined with the other Spanish date arrays near MONTH_NAMES_ES.
export const YEARLY_MONTH_SHORT_BY_LOCALE = { en: YEARLY_MONTH_SHORT, es: YEARLY_MONTH_SHORT_ES };
