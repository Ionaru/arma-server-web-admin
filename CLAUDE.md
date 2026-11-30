# arma-server-web-admin

A web panel for running Arma dedicated servers. This is `Ionaru/arma-server-web-admin`, a fork of
`Dahlgren/arma-server-web-admin`, used by the 7R unit to run several Arma 3 servers on a Windows
box.

This file is the orientation a new contributor (human or agent) needs before changing anything. It
documents the traps as much as the design, because several of them are not visible from the code
you happen to be editing.

## Stack and vintage

The project is old and deliberately not modernised. Expect ES5-style `var` and prototype methods.

| Piece | What it is |
|---|---|
| Runtime | Node. Production runs Node 26. `engines` in `package.json` is `^20.19.0 || ^22.13.0 || >=24` (the eslint 10 and mocha 12 floor). CI runs Node 26 on GitHub Actions (`.github/workflows/ci.yml`). |
| Package manager | pnpm 12 (needs Node >= 18), pinned by `packageManager` in `package.json`; see *Dependencies: pnpm* |
| Server | Express 5, socket.io 4 |
| Frontend | Backbone 1.6.1 + Marionette 4.1.3, Bootstrap 5.3.9 (JS from `bootstrap/dist/js/bootstrap.bundle.js`, Popper inlined), bootstrap-icons 1.13.2 webfont, jQuery 4.1, sweetalert2 11, Ladda 2 |
| Bundling | webpack 5 (development mode), compiled **in memory** by `webpack-dev-middleware` (`app.js`) |
| Process launcher | the `arma-server` package (0.0.10) actually spawns the game |
| Status polling | `gamedig` 5, every 5s per running server; a poll is skipped while the previous query for the same process is still in flight (a failing gamedig 5 query takes about 4 to 6 s for Arma 2/3, read from the gamedig source) |
| Tests | mocha 12, `should`, supertest 7, timekeeper 2; a Playwright smoke run of the real UI (`smoke/`) |

**There is no build step.** `pnpm start` is the whole story; webpack compiles the bundle on request.
`webpack.config.js` sets `context: __dirname`: webpack 5 resolves loaders from `context`, which
defaults to the working directory, so without it the compile fails when the panel starts elsewhere.

Getting a fresh clone running:

```bash
npm install -g pnpm                # once per machine
pnpm install
cp config.js.example config.js     # then point `path` at an Arma install
pnpm start                         # http://localhost:3000
```

`config.js`, `servers.json` and `op-mode.json` are all gitignored, so a fresh clone has none of them.

## Dependencies: pnpm

The lockfile is `pnpm-lock.yaml`. There is no `package-lock.json`: `npm install` would ignore the
lock, resolve afresh and write one, so don't use npm for installs.

- **The pnpm pin carries a hash.** `packageManager` is `pnpm@<version>+sha512.<hash>`, and Corepack
  refuses a download that doesn't match it. Change it with `corepack use pnpm@<version>`, not by
  editing the version: Corepack ships with Node 24 and older; on Node 25+ install it first with
  `npm install -g corepack`.
- **Settings live in `pnpm-workspace.yaml`.** pnpm 11+ ignores the `pnpm` field of `package.json`
  and reads only auth and registry settings from `.npmrc`. The file has no `packages:` field; the
  repo is a single package.
- **Dependency install scripts are blocked.** pnpm 12 fails the install on any dependency with an
  install script that `allowBuilds` doesn't list. No dependency has one today, so
  `pnpm-workspace.yaml` has no `allowBuilds` key; a new dependency that needs a build step has to be
  listed there on purpose.
- **The layout is strict.** A package can only require what it declares. Every bare `require()` in
  `app.js`, `lib`, `routes`, `public/js`, `test`, `smoke` and `scripts` is declared in
  `package.json`; keep it that way.
- **webpack follows pnpm's symlinks** to their real paths under `node_modules/.pnpm`, so the
  bundle holds one copy each of jQuery and Backbone, and one underscore version (1.13.8).
- **No ProvidePlugin.** Every bundled module requires what it uses, and `eslint.config.js` declares no
  `_`, `$`, `Backbone` or `jQuery` globals, so a stray free one fails the lint (`no-undef`).
  `require('underscore')` is the ES module build (a getter-only namespace), so nothing may assign
  `_.templateSettings` or `_.mixin`.
- **Fresh releases wait a day.** pnpm 12's `minimumReleaseAge` defaults to 1440 minutes, so a
  version published in the last 24 hours may not be picked.
- **Switching an existing npm install** (the production box): stop the service and delete
  `node_modules` first. pnpm installs over an npm-made `node_modules` without complaint but leaves
  npm's hoisted packages in place. The README lists the steps.
- **A Windows service installed under pnpm points into the virtual store.** pnpm's bin shim runs
  winser from its real path and winser locates `nssm64.exe` from `__dirname`, so the service binary
  is `node_modules\.pnpm\winser@1.0.3\node_modules\winser\bin\nssm64.exe`. Changing winser's version
  removes that folder: uninstall and reinstall the service afterwards. A service installed under npm
  points at `node_modules\winser\bin`, which pnpm recreates as a junction.

## Boot sequence

`app.js` in order: origin check → basic auth → body parser → morgan → static files → `Manager.load()` (which
schedules the auto-start servers, 10 s apart) → `Mods.updateMods()` → mount routers → socket.io connection handler →
`server.listen`, but only when `require.main === module` so tests can import the app.

## Persistence: there is no database

Everything lives in JSON files written with `fs.writeFile`, relative to `process.cwd()`:

- `servers.json` — server definitions, written by `Manager.save` (`lib/manager.js`)
- `op-mode.json` — the op mode schedule, written by `OpMode.save` (`lib/op-mode.js`)

**Trap: adding one field to a server means editing six places.** `Manager.save` uses a
hand-maintained whitelist, so a field missing from it silently vanishes on restart, which looks like
a UI bug rather than a persistence bug.

1. `Server.prototype.update` — `lib/server.js`
2. `Server.prototype.toJSON` — `lib/server.js`
3. the whitelist in `Manager.prototype.save` — `lib/manager.js`
4. `defaults` in `public/js/app/models/server.js`
5. `serialize()` in `public/js/app/views/servers/form.js`
6. the input in `public/js/tpl/servers/form.html`

**Trap: paths are relative to the working directory,** not to `__dirname`. This matters for the
`winser` Windows service install, where the working directory is not obvious.

## Server identity is derived from the title

`Server.prototype.generateId()` is `slugify(this.title).replace(/\./g, '-')`, called from
`update()`. The title is editable in the UI. Therefore:

- **Renaming a server changes its id.** That invalidates `#servers/<slug>` links, orphans the
  generated `.cfg`, and breaks anything holding a reference to it.
- **Two titles that slugify identically collapse.** `serversHash` is keyed on the slug, so one
  entry wins while both servers remain in `serversArr`.

This is why op mode can only *detect and warn* when its configured server disappears, rather than
following it. The correct fix is a persisted, title-independent id: assign it once in the `Server`
constructor and add it to the `Manager.save` whitelist so it round-trips. That was consciously
deferred, not overlooked. If you touch anything that stores a server reference, read this section
first.

## `config.js` is required twice

`app.js` requires it and injects it into constructors, but `lib/server.js` **also** requires it
directly. So within `lib/server.js`, `config.additionalConfigurationOptions`, `config.admins`,
`config.game`, `config.parameters`, `config.prefix`, `config.serverMods` and `config.suffix` come
from the module-level require, while `this.config.path` and `this.config.type` come from the
injected copy. Upstream started untangling
this (commit `3c56bba`); this fork has not taken it. Do not assume the two are the same object.

## `lib/settings.js` is not a settings store

It is an eleven-line read-only `_.pick` over `config.js`. The route is GET-only and the UI renders
every field `disabled`. Op mode deliberately did **not** extend it: op mode needs mutable,
persisted, UI-editable state, and bolting that onto a read-only projection of a static file would
have made both jobs worse. It has its own module and its own file instead.

## Transport is hybrid

- **socket.io pushes reads.** Events: `missions`, `mods`, `op-mode`, `servers`, `settings`. All five
  are emitted on connection, but only the first four are re-emitted on change: `settings` is a
  read-only projection of `config.js`, which never changes at runtime, so nothing re-emits it.
- **The socket handshake checks the same credentials** as the Express basic auth, through
  `allowRequest` in `app.js` and `setupBasicAuth.isAuthorized`: engine.io answers `/socket.io/`
  on the `http.Server` before Express runs, so the middleware never sees it. Only the handshake is
  checked (later requests carry the session's `sid`); `/socket.io/socket.io.js` stays public.
- **REST handles writes**, under `/api/*`.
- **Cross-origin requests are refused** (`lib/origin-check.js`, mounted first in `app.js`) so a page
  on another site cannot use an admin's browser to change state or read the socket. The middleware
  skips `GET`, `HEAD` and `OPTIONS` and answers 403 `{"error": "Cross-origin request refused"}` to any
  other method when `isAllowed` says no. `isAllowed` goes in this order: an `Origin` listed in
  `config.allowedOrigins`, then `Sec-Fetch-Site` (only `same-origin` and `none` pass), then `Origin`
  against `Host`. A request with neither `Sec-Fetch-Site` nor `Origin` passes on purpose: it is not a
  browser (curl, node clients), and this is not authentication. Browsers send `Sec-Fetch-Site` only
  to HTTPS and localhost, so over plain HTTP on a LAN name the Origin and Host comparison decides.
  The scheme is deliberately not compared, because behind a TLS proxy the panel cannot know it. The
  socket handshake calls the same `isAllowed` from `allowRequest`, next to the basic auth check.

`Backbone.history.start()` is deliberately deferred until the first `servers` event arrives
(`public/js/app/router.js`), so nothing renders before there is data.

## Frontend views and templates

`public/js/app/dialogs.js` is the only place dialogs are created: views call `dialogs.alert` and
`dialogs.confirm` (a confirm's callback runs only on Confirm), never sweetalert2 directly.
An alert or confirm opened while a `.modal.show` exists is rendered inside it (sweetalert2 `target`,
added only then): the Bootstrap 5 focus trap would otherwise take the keyboard back from the dialog,
so Enter would fire the modal's OK again and Esc would close the modal under the alert. The target is
the `.modal` root, never `.modal-dialog` (its `transform` would break `position: fixed`).

`public/js/app/views/modal.js` is the only modal: `new ModalView({content: view, okText,
cancelText, animate}).open()` wraps a Marionette view in a Bootstrap 5 modal (a falsy `cancelText`
drops the Cancel button). The content view gets `ok`, `cancel`, `shown` and `hidden` events with the
modal as the first argument; `preventClose()` makes the next `close()` a no-op, and after `hidden`
the modal destroys itself and its content. Only one modal is open at a time: `open()` while another
is open destroys the new modal and its content and shows nothing (a second modal would stack, and
closing the top one would drop `modal-open` and every focus trap while the other stays open).

**Save buttons show their state.** The server page's single Save (it saves the Settings, Mods,
Missions and Parameters tabs) and op mode's Save use Ladda like the missions Upload button:
`data-loading` and `disabled` while the PUT is pending, cleared on success and on error, then a
`Saved` alert on success. Both `save` handlers return early while `this.saving` is set; the button's
own `disabled` is not enough. Every `submit` inside the server page bubbles to its handler (the
Settings tab's own form included), and a socket push can re-render op mode mid-save (the backend
emits the save's own `op-mode` push before it answers the PUT), so op mode's `onRender` puts the new
button back in the pending state. The server page checks `isDestroyed()` before touching child
views, because the operator can leave the page before the PUT answers.

Bootstrap JS is only ever required as `bootstrap/dist/js/bootstrap.bundle`: a second request string
(the `bootstrap` ES build) registers the document-level data API twice, and every dropdown, collapse
and tab click would be handled twice. jQuery 4 never sets `window.jQuery` in the bundle (the `module`
condition of its `exports` gives webpack's `require('jquery')` the ES module build, created with
`noGlobal`), so there are no jQuery plugins (`$.fn.modal`, `.tab()`) and Bootstrap's events are
native DOM events (`el.addEventListener('hidden.bs.modal', ...)`). Use `data-bs-*` attributes in
templates; `.active` goes on `a.nav-link` and `a.dropdown-item`, never on the `li`.

**Trap: jQuery 4 throws when it is required outside a browser** ("jQuery requires a window with a
document"; jQuery 3 returned a factory instead). mocha loads some frontend modules directly
(`test/public` requires `models/server.js`, `dialogs.js` and `views/discord-test.js`), and one throw
at load aborts the whole run, so those modules must not require `jquery`, even indirectly. The models
call `Backbone.ajax` rather than `$.ajax`: Backbone wraps its own `require('jquery')` in a
`try`/`catch`, and in the bundle `Backbone.ajax` hands its arguments to `$.ajax`.

The navbar re-renders on every route, so `navigation.js` disposes its Dropdown and Collapse instances
first, but not a Collapse that is mid-transition (`collapsing`): Bootstrap's completion timer would
then read the nulled element and throw. The nav list has `navbar-nav-scroll`: Bootstrap 5 does not
cap the open fixed-top menu, so without it a menu taller than the viewport (phone landscape) cannot
be scrolled.

Templates print data with `<%- %>` (escaped): player, server and mission names come from the game
query and can hold markup. `<%= %>` is only for markup the code builds itself (the remaining
`navigation.html` and `servers/form.html` sites).

**Trap: the server page and status pushes.** While a server runs, its `state` changes on every 5 s
gamedig poll (and `pid` on start and stop), and each change reaches the open server page as a model
`change`. Only the Info and Players views follow a status-only change; the editable tabs (Settings,
Mods, Parameters, mission rotation) re-render, and so drop unsaved edits, only when
`model.hasConfigChange()` is true (`public/js/app/models/server.js`). It treats every attribute
not in `statusAttributes` (`pid`, `state`) as configuration, so a new configuration field needs
nothing, but a new runtime field in `Server.prototype.toJSON` must be added to `statusAttributes`.
A configuration push (another admin saving the same server) still re-renders those tabs.

Marionette 4 traps when porting upstream (Marionette 2) code: `filter` is a method, so a `filter:`
key on a collection view makes `render()` throw (use `viewFilter(view)`, which gets the child view);
`isDestroyed()` and `isRendered()` are methods (the bare property is always truthy); `render` is not
bound (use `listenTo`); region properties are gone (`showChildView` / `getChildView`); and
`templateHelpers` is silently ignored (use `templateContext`).
Marionette 4 also re-attaches every child on each collection `update`, and Backbone 1.6.1 fires
`update` on every merging `set()` (the socket pushes), which would drop focus and text selection in
the lists; every list view therefore extends `app/views/collection-view.js`, which skips updates that
add, remove and reorder nothing.
`test/public/marionette-4-api.js` scans for the three Marionette 2 base classes, `templateHelpers`,
a `filter:` key, uncalled `isDestroyed`/`isRendered`/`isAttached`, and list views not extending
`app/views/collection-view.js`.
`test/public/bootstrap-5-markup.js` rejects Bootstrap 3 classes and `data-toggle`-style attributes
in the templates and scripts, jQuery plugin calls (`.modal(`, `.tab(` and the like), any Bootstrap JS
request other than `bootstrap/dist/js/bootstrap.bundle`, and Glyphicons; it also checks the packages.

## EventEmitter: use util.inherits

`lib/server.js`, `lib/manager.js`, `lib/missions.js` and `lib/mods.js` used to do:

```js
Server.prototype = new events.EventEmitter();   // WRONG, do not reintroduce
```

That gives every instance the **same** `_events` object. `Manager` registers one `'state'` listener
per server, so one server's `emit('state')` ran every other server's listener: with N servers a
single state change produced N socket broadcasts, and op mode stopping N-1 servers at once made it
N². Past ten servers it also tripped `MaxListenersExceededWarning`.

The correct pattern, now used in all four:

```js
var Thing = function () {
    events.EventEmitter.call(this);
    // ...
};

util.inherits(Thing, events.EventEmitter);
```

`util.inherits` mutates the existing prototype rather than replacing it, so `Thing.prototype.method`
assignments can appear before or after it.

## Windows vs Linux

Driven by `config.type` (`linux` / `windows` / `wine`), passed to `arma-server` as `platform`.

- **Log capture only happens on Linux** (`lib/server.js`): stdout/stderr of the server and of each
  headless client are piped to `<path>/logs/arma3server_<time>_<server id>.log` and
  `..._<server id>_HC_<n>.log`; the id keeps servers started in the same second (`Manager.load()`
  auto-start) out of each other's file. The Linux game writes no `.rpt` and ignores `-profiles`. On Windows the game writes its own `.rpt`, so
  nothing is captured.
- `Logs.logsPath()` (the default log folder) differs per platform (`lib/logs.js`). It is only one of
  the folders the log view lists; see *Logs and headless clients*.
- arma-server 0.0.10 starts the dedicated server with its working directory set to `config.path` on
  every platform (headless clients only on Linux).
- Per the README, Windows Error Reporting must be disabled, or server control gets stuck on a crash
  because the dead process never exits.

## Logs and headless clients

Arma names its `.rpt` `<exe>_<date>_<time to the second>.rpt` in the `-profiles` folder (default
`%LOCALAPPDATA%\Arma 3`). A server and its headless clients run the same exe, so two of them started
in the same second with the same profiles folder write the same file and one log is lost. That
happened in production: the dedicated server's log was gone and only a headless client's survived.
Production also runs every server with the same `-profiles` folder and `-name`, on purpose (one
shared difficulty profile), so the logs of different servers share that folder too.

- **Headless clients start once their server is online** (`waitUntilOnline`, the first status query
  it answers), HC_n at n x `Server.headlessClientStartInterval` (2 s) after that.
  `Server.headlessClientOnlineTimeout` (30 min) is the fallback for a server that never answers.
  Servers sharing a profiles folder queue on `DataCache\cache_lock` at boot for up to 20 minutes, and
  a headless client that starts earlier finishes loading first, gives up connecting after about 6
  minutes and is never restarted. Pending starts are timers and the online wait is a listener:
  `stopHeadlessClients()` cancels both when the server process closes, and `stop()` cancels before it
  kills (the instance check still passes while the process exits or hangs). Do not go back to
  spawning them in the `start()` loop or on a fixed delay.
- **Auto-start servers start 10 s apart at boot** (`Manager.autoStartInterval`). `Manager.load()`
  calls `scheduleStart(k * interval)` instead of `start()`: servers sharing a profiles folder would
  otherwise name their `.rpt` in the same second, and Arma picks the name a variable 1 to 3 s after
  the spawn, so a gap of a second or two is not enough. A pending scheduled start is a timer that
  `start()`, `stop()`, `Manager.removeServer()`, an op mode run and unticking Auto Start (`update()`
  with a falsy `auto_start`) cancel, so it never fires after someone has decided otherwise. Manual starts are not staggered.
- **A headless client's options are captured when its start is scheduled** (`headlessClientOptions`),
  not when it spawns: `PUT /api/servers/:id` updates the running server, and a port, password or mod
  change saved while the server is still loading must not reach headless clients of the process already running.
- **Each headless client gets its own profiles folder.** `getHeadlessClientParameters(i)` strips any
  inherited `-profiles=` and adds `-profiles=<server profiles>\HC_<i>_<port>`, which also stops the
  shared `DataCache` lock wait. The port is in the name because servers can share one profiles
  folder, and HC 0 of two servers started together would otherwise write the same `.rpt` name (a
  port that is not a positive integer gives plain `HC_<i>`). Folders from before the port was added
  are plain `HC_<i>`; the log view still lists them. Without a server `-profiles` the parameters
  pass through and only the stagger protects the log. `-name` is deliberately left alone (it is the in-game identity).
- **`lib/profiles.js` is string-only on purpose.** It parses Windows paths on a Linux host (tests,
  wine), so it must not use `path`. The last `-profiles=` wins, names match case-insensitively, and
  quotes are stripped.
- **The log view lists several folders** (`Logs.prototype.logDirectories`): each server's profiles
  folder plus its `HC_<n>_<port>` and older `HC_<n>` subfolders
  (`profiles.parseHeadlessClientFolder`), and the default folder when a server has no `-profiles`
  (always on Linux and wine). Relative `-profiles` paths resolve against `config.path`, as Arma
  resolves them from its install folder. On wine, drive paths such as `C:\Arma\P` are mapped through
  `~/.wine/dosdevices/<drive>:`, since the host's `path.resolve` would treat them as relative names.
- **Mission deletes resolve names only from the current listing,** like logs
  (`Missions.prototype.delete`): an unlisted name is a 404 and nothing is joined into a path.
  Uploaded mission names are cut to their last path segment after `decodeURI`; a name that does not
  decode (`100%.pbo`) is used as sent. Mods cannot be deleted at all (see *Mods*).
- **Profile folders only show `.rpt`, `.log`, `.mdmp` and `.bidmp`.** Operators keep config files
  (with passwords) in them, and the log view can download and delete. Do not widen the filter.
- **Logs are addressed by `id`** (a hash of the path plus the name), never by bare name, because two
  folders can hold the same name. `getLogFile` only resolves ids from the current listing, which is
  also what stops path traversal; keep every read, download and delete going through it.
- The Source column's role comes from the `HC_<n>` part of the folder name, else the `-client` argument in the first
  10 lines of an `.rpt` (read up to 64 KB: `arma-server` puts `-client` after the whole `-mod=` list,
  which can run past 5 KB), else the `_HC_<n>.log` suffix of a Linux capture.
- **The Source column's servers come from the port**, not only the folder: a profiles folder shared
  by several servers would otherwise list all of them on every file. The port is the one in an
  `HC_<n>_<port>` folder name, else the last `-port=` in the `.rpt` header (the same first 10 lines;
  server and headless client command lines both carry it). A file whose port is unknown or matches
  no server of that folder keeps the folder's whole list, and so do `.log`, `.mdmp` and `.bidmp`
  files. `listLogFiles()` (id lookups) reads no headers, so only `logFiles()` attributes root files.
  Default-folder entries are not attributed. Ports ride along internally (`logEntries()`):
  `logDirectories()` and the file objects sent to browsers keep their shape.
- **The list is newest first, by modification time.** `logFiles` sorts on `modified` (the file's
  mtime in ms, from the `fs.stat` that `statFiles` already makes), then lowercased name, then id.
  Names cannot give that order: `.rpt` names carry the exe and local time, Linux captures a UTC time,
  and dumps sit beside both. The logs collection has no `comparator`, so the page keeps the server's
  order; adding one back re-sorts it on the client.

## Mods

`getMods` in `lib/mods.js` lists every `@` folder in `config.path` and in any `!` collection folder
below it, recursively; a listed mod's name is its absolute path, which is what servers store and
pass in `-mod=`.

- **Links are followed.** Production has `!7R_Workshop` as an `mklink /D` symlink to Steam's
  `Arma 3\!Workshop`, whose `@` entries are junctions into `steamapps\workshop\content\107410`. A `Dirent` does not
  follow links (on Windows every reparse point, junctions included, reports `isSymbolicLink()` and not
  `isDirectory()`), so an `@` or `!` link is `stat`ed and counts when its target is a folder. Broken
  links are skipped. Names are built through the link, never from the target's real path.
- **Linked collections can loop.** A `!` folder whose real path is already on the chain from
  `config.path` down to it is not entered, or a link back to a parent would recurse until the stack
  overflows, and `updateMods()` runs synchronously at boot. Two links to the same folder elsewhere are
  both listed.
- **There is no mod delete** (route and method removed): a delete through a link would act on Steam's
  launcher-managed folders.

## Op mode

Stops every server except a designated op server and restarts that one, on a weekly schedule, so an
operation starts with clean process memory. See `docs/op-mode.md` for the operator-facing guide.

- `lib/op-schedule.js` — pure date helpers, no I/O or state
- `lib/op-mode.js` — config persistence, the schedule tick, the run sequence
- `routes/op-mode.js`, `public/js/app/views/op-mode.js`, `public/js/tpl/op-mode.html`

Rules to preserve if you touch it:

1. **Never do day or week arithmetic in milliseconds.** Adding `7 * 24 * 60 * 60 * 1000` is off by
   exactly one hour across both Europe/Amsterdam DST transitions, so a 19:30 op would fire at 18:30
   or 20:30 twice a year. Go through `occurrenceOn()`, which builds a Date from local wall-clock
   fields. `test/lib/op-schedule.js` has regression tests for both transitions in both directions.
   They assert on `getHours()`, not on the epoch, because an epoch assertion would be tautological,
   and each case deliberately crosses a boundary: a case that stays on one side of a transition
   passes with millisecond arithmetic and proves nothing.
2. **Every reason to abort a run is checked before anything is stopped.** Never shut the fleet down
   and then discover there is nothing to bring back up.
3. **A window is consumed only if it is strictly newer than `lastWindow`.** An inequality test
   instead lets a backward clock step rewrite `lastWindow` to the previous week and fire the same
   window twice, killing the op server mid-operation. The deliberate cost is that a clock pulled
   backwards leaves a future-dated `lastWindow` that suppresses firing until the schedule passes it;
   that is fail-closed and is the right trade here.
4. **Writes are serialised** (`save()` queues behind an in-flight `writeNow()`). Two overlapping
   writes race on the shared `.tmp` path: one rename wins, the other fails ENOENT, and the operator
   sees a successful save reported as an error.
5. **A run cancels every server's pending scheduled start** (`cancelScheduledStart()`, the boot
   auto-start stagger), the op server's included, after the abort checks and before anything is
   stopped. Otherwise a panel restarted just before an op would start other servers 10 to 40 s into
   the operation, and the op server's timer could fire while the others stop, so `restart()` would
   kill that fresh process at once.

`opMode.load()` is called only under `require.main === module`, because the test suite requires
`app.js` and a tick firing from a test run would stop every server on the box. Note that
`setConfig()` also arms the ticker, unconditionally: in the running panel that only happens via
`PUT /api/op-mode`, which does not exist unless the app is serving, but a test constructing an
`OpMode` directly and calling `setConfig` does start a real interval and should call `stopTicker()`
afterwards (`test/lib/op-mode.js` does this in `afterEach`).

Note the related pre-existing hazard: `manager.load()` is **not** gated that way, so requiring
`app.js` does schedule the start of servers with `auto_start` set. Be careful running the test suite on the
production box.

### Discord notifications

Op mode restarts are announced to a Discord channel, wired as three decoupled modules so
`lib/op-mode.js` only gained three `emit()` calls (`run-started`, `run-restarted`, `run-failed`) and
no new state:

- `lib/discord.js` posts one HTTPS POST to the Discord REST API (`POST /api/v10/channels/:id/messages`,
  built-in `https`, no dependency). Discord **requires** a `User-Agent: DiscordBot (url, version)`
  header or Cloudflare blocks the request. `send()` also sets `allowed_mentions: {parse: []}` (the
  op server title is operator-editable and interpolated in, so an `@everyone` in a title must not
  ping) and truncates to 2000 chars. `Discord.isConfigured(config)` is the single source of truth
  for "is Discord on".
- `lib/op-mode-notifier.js` subscribes to the op mode events and decides the message text. It owns
  the only new state: the in-flight run and its online-wait, plus a cancel handle so an overlapping
  run supersedes rather than stacks.
- `Server.prototype.waitUntilOnline` resolves off the gamedig `state` poll, because `restart()`'s
  callback fires at process spawn, minutes before the game is joinable. That is what the "back
  online, took X" timing is measured against.

Three traps:

1. The token lives in `config.js`. `lib/settings.js` exposes only a derived boolean
   `discordEnabled`, never `config.discord`, because `getPublicSettings()` is broadcast over
   socket.io to every browser. If you add fields to the public settings, keep the token out.
2. `app.js` emits `settings` before `servers` on socket connection on purpose: `router.js` starts
   `Backbone.history` from inside the `servers` handler, so the Op Mode page's Discord row needs
   `settings` to have arrived before the first render. The frontend also listens for
   `change:discordEnabled`, so the order is a belt-and-braces, not the sole guarantee.
3. The online-wait is armed on `run-restarted` (emitted once the *replacement* process is spawned),
   never on `run-started`. At `run-started` the op server is still the old process and still
   answering gamedig every 5s, so a wait armed there resolves a false "back online" before anything
   is even stopped. This was the shipped-then-fixed bug; do not move the wait back to `run-started`.

## Testing and linting

```bash
pnpm test    # plain mocha, configured by .mocharc.yml
```

`.mocharc.yml` sets `recursive: true` (the spec defaults to `./test`) and `exit: true`. Mocha 4+ no
longer force-exits, and the app and its tests leave handles open, so without `exit` the process
lingers after the summary. Measured with `mocha --no-exit` it still ended by itself a few seconds
later, but `exit: true` stays so a leaked handle can never hang a run or CI.

`pnpm test` requires `app.js`, so it needs a `config.js` whose `path` exists: with `config.js.example`
copied unchanged, `mods.updateMods()` throws on the missing folder before any test runs. Point `path`
at any empty folder.

### Smoke run and bundle check

There are no frontend unit tests. Before and after any change that touches the frontend, the bundle
or the transport, run:

```bash
pnpm run check-bundle  # one webpack compile into a temp dir; exits 1 on a compile error
pnpm run smoke         # starts the real app and clicks through every page in headless Chromium
```

- First time only: `pnpm exec playwright install --only-shell chromium`.
- `smoke/run.js` builds a throwaway environment under the OS temp dir (a fake Arma folder with one
  mission, one mod and two logs a day apart in mtime, `servers.json` with one server that has `auto_start: false`, and op
  mode disabled), starts `app.js` there on a free port, and visits the dashboard, every server tab,
  missions, mods, logs and op mode, plus the Add server and Settings modals and the op mode Run now
  confirm and the log delete confirm (cancelled, never confirmed). On missions it also uploads
  `.pbo` files through the real form (one file, then two in one selection, then one whose POST is
  held 1.5 s by `page.route` so the Upload button can be checked for Ladda's `data-loading`
  attribute while it is pending), and checks that the rows appear, the page does not navigate, and
  the button and file input reset; clicking Upload with nothing selected must send no request. The
  uploads land in the temp mpmissions folder, so a check that runs after it sees more than the one
  seeded mission.
- It fails on any console error, page error, app response >= 400 or failed script, stylesheet or
  font load, and on a missing DOM marker, including the bootstrap-icons font actually loading (on
  the dashboard every `#content .bi` renders a glyph, and no request goes to a Glyphicons file).
  There is no allowlist on purpose: fix the cause instead of filtering the message.
- It also fails when the Add server or Settings modal shows literal template text (`{{`, `}}`, `<%`,
  `%>`), which means an unrendered template (`assertNoTemplateMarkers` in `smoke/run.js`).
- It pins the Bootstrap 5 behaviour that is easy to break silently. The Add server modal opens once
  with one backdrop and focus inside, Enter in a field does not post, and Cancel, Esc and a backdrop
  click each leave no `.modal`, `.modal-backdrop`, `modal-open` or body style residue, also after
  three opens in a row. The Settings modal has a single OK button and closes on OK even when it is
  clicked during the fade. A save error (a 200 response with a body that is not JSON) shows the
  alert inside the modal with focus in it, Esc closes only the alert and Enter does not post again.
  The navbar collapses at 375 px and not at 768 px, and content is never under it. The Servers
  dropdown stays open after opening and its active item follows the route. Each server tab shows
  one pane and one active link. No class matching a Bootstrap name prefix is missing from the loaded
  stylesheets. sweetalert2 popups have a 16px font and spaced buttons. The missions upload card and
  the rotation list sit right of their lists on desktop, and the six narrow pages do not scroll
  sideways.
- At 667 x 375 the last entry of the Servers dropdown can be reached and clicked (the open menu
  scrolls). At 375 px, clicking `a#logs` right after the toggler, while the collapse animates,
  reaches `#logs` and raises no page error. Two `click()` calls on `#settings` (and on
  `#add-server`) in one tick leave one `.modal` and one backdrop, and closing it leaves none of
  either.
- The context uses `reducedMotion: 'reduce'` so modals open and close without a fade; the check that
  clicks OK during the fade opens its own page without it.
- It also pins the Marionette 4 behaviours that break silently: the nav's active tab and the server
  dropdown following the route, both missions filters, all six regions of the server page
  rendering, a socket push re-rendering the lists, and a push that changes one server leaving the
  other rows and the keyboard focus alone.
- It also checks that status pushes keep unsaved edits on the server page (`status push keeps
  unsaved edits`). The app cannot produce a status push without a running game server, so the check
  opens a second page whose socket it relays with `page.routeWebSocket` and injects `servers`
  frames into it (`42["servers",[...]]`, after the client's engine.io upgrade packet `5`). Nothing
  reaches the app or `servers.json`. The state-changing checks (add a rotation mission, save a
  server, the Save feedback checks, add a server through the modal, a pushed server, that push
  check, the empty server list) run last.
- The Save feedback checks hold the PUT of the server page's and op mode's Save with `page.route`:
  the button carries `data-loading` while it is pending, a `submit` dispatched on the page's forms
  sends no second PUT, the `Saved` alert follows, and a failed save (a 200 that is not JSON, since a
  response >= 400 fails the run) restores the button. One check leaves the server page while the
  PUT is pending and expects the `Saved` alert and no page error; another injects an `op-mode` push
  while op mode's PUT is pending (through a relayed socket, as above) and expects the re-rendered
  button to stay pending. A check wrapped in `withModalCleanup` that fails always reloads the page,
  since a request it released may still open an alert. sweetalert2 leaves an inline
  `padding-right: 0px` on `body` after an alert closes on a page that scrolls, which `assertModalGone`
  would count as modal residue, so `add server through the modal` and `empty server list` start
  from a reload (`reloadClean`).
- The config cannot be swapped by changing the working directory: `app.js` and `lib/server.js`
  resolve `config.js` against the repo. `smoke/config-shim.js` (loaded with `node --require`)
  redirects both requires to the temp config, so a developer's real `config.js` is never read or
  touched.
- `SMOKE_SCREENSHOTS=<dir>` saves a PNG per page, tab and dialog at desktop width and per page at
  375 px, for before/after comparison, plus `navbar-open-narrow`, `dropdown-open-desktop`,
  `logs-delete-confirm` and `add-server-error-alert`. `SMOKE_KEEP=1` keeps the temp folder; it is
  always kept, and its path printed, when the run fails.
- `smoke/` is outside `test/` so mocha does not pick it up.

Time-dependent tests use `timekeeper` (`tk.freeze` / `tk.reset`); see `test/lib/logs.js`. The op
mode tests pin `process.env.TZ = 'Europe/Amsterdam'` so the DST cases mean the same thing on any
developer's machine.

`pnpm run lint` is `eslint .`, using the flat config in `eslint.config.js` (eslint 10,
`@eslint/js` recommended plus `no-unused-vars: off` and `semi: always`). Three blocks: Node files
(`lib`, `routes`, `scripts`, `smoke`, the root scripts and `config.js.example`, which has no `.js`
extension and is matched by name), `test/` (adds the mocha globals), and `public/js` (`ecmaVersion`
2015 (the bundled code is ES5-style), browser globals). `no-undef` is on everywhere, so a stray
global fails the lint.

### CI

`.github/workflows/ci.yml` runs on pushes to `master` and on pull requests. `pnpm/setup` installs
pnpm (the `packageManager` version), Node 26 and the dependencies (`require-lockfile: true`, so the
install is frozen); then it runs `pnpm run lint`, `pnpm test` and `pnpm run check-bundle`. It writes its own
`config.js` from `config.js.example` with `path` pointed at an empty folder, since an unchanged copy
crashes the tests (see above). The smoke run is not part of CI.

Actions are pinned to a full commit SHA with the release tag in a trailing comment
(`uses: owner/action@<40-hex sha> # vX.Y.Z`), as GitHub recommends: a tag can be moved, a SHA
cannot. To bump one, resolve the new tag's commit (`git ls-remote https://github.com/<owner>/<action>
'refs/tags/vX.Y.Z^{}'`, or `refs/tags/vX.Y.Z` for a lightweight tag) and update both.

## Relationship to upstream

77 commits behind `Dahlgren/arma-server-web-admin` (upstream's last commit is 2025-07-12) and
deliberately not synced. Upstream has: CDLC support (Western Sahara, Spearhead 1944, Reaction
Forces, Expeditionary Forces, CSLA, GM/VN mod folders), a Dockerfile, mods list/filter UI work, log
handling improvements, GitHub Actions, and dependency bumps. Open upstream branches include
`base-url`, `battleye-rcon`, `reforger`, `react`, `steam-workshop-mods` and `virtual-server-folder`.

There is no scheduler, cron or automation concept anywhere upstream, which is why op mode was built
here rather than pulled in.

Intentional local divergence in this fork:

- Delete and Clone buttons are commented out in the templates (`734d3d1`, "Disable dangerous
  buttons"). They are commented rather than removed on purpose; leave them that way.
- Custom difficulty is the default (`bd917e9`)
- Mods in subfolders (`295fa29`), and mods reached through links (see *Mods*)
- Mods cannot be deleted from the panel: there is no `DELETE /api/mods/:mod` route. The mods page's
  Delete button stays commented out like the others; uncommenting it gets a 404.
- The panel uses the full screen width (`2d9b8fa`)
