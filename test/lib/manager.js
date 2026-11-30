require('should');
var fs = require('fs');
var os = require('os');
var path = require('path');

var Manager = require('../../lib/manager.js');
var Server = require('../../lib/server.js');

describe('Manager', function () {
    var origCwd;
    var origInterval;
    var origScheduleStart;
    var origStart;
    var origConsoleLog;
    var origConsoleError;
    var origSave;
    var tmpDir;
    var scheduled;
    var started;
    var managers;

    var writeServers = function (content) {
        fs.writeFileSync(path.join(tmpDir, 'servers.json'), content);
    };

    var makeManager = function () {
        var manager = new Manager({path: '/tmp/arma', type: 'windows'}, null);
        managers.push(manager);
        return manager;
    };

    var entry = function (title, autoStart) {
        return {title: title, auto_start: autoStart, number_of_headless_clients: 0};
    };

    beforeEach(function () {
        origCwd = process.cwd();
        origInterval = Manager.autoStartInterval;
        origScheduleStart = Server.prototype.scheduleStart;
        origStart = Server.prototype.start;
        origConsoleLog = console.log;
        origConsoleError = console.error;
        origSave = Manager.prototype.save;

        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manager-test-'));
        scheduled = [];
        started = [];
        managers = [];

        process.chdir(tmpDir);

        // Record instead of arming timers or spawning games.
        Server.prototype.scheduleStart = function (delay) {
            scheduled.push({id: this.id, delay: delay});
            return this;
        };
        Server.prototype.start = function () {
            started.push(this.id);
            return this;
        };
        console.log = function () {};
        console.error = function () {};
        // None of these tests is about persistence: never write servers.json (it is relative to
        // the working directory, so a late write would land outside the temp folder).
        Manager.prototype.save = function () {};
    });

    afterEach(function () {
        Manager.autoStartInterval = origInterval;
        Server.prototype.scheduleStart = origScheduleStart;
        Server.prototype.start = origStart;
        Manager.prototype.save = origSave;
        console.log = origConsoleLog;
        console.error = origConsoleError;
        process.chdir(origCwd);
        fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    // Polls every 5 ms until predicate() is true, failing after 2000 ms.
    var waitFor = function (predicate, what, cb) {
        var deadline = Date.now() + 2000;
        var poll = function () {
            if (predicate()) {
                return cb();
            }
            if (Date.now() > deadline) {
                return cb(new Error('Timed out waiting for ' + what));
            }
            setTimeout(poll, 5);
        };
        poll();
    };

    // Waits for the expected number of recorded calls, then a short extra interval, and checks
    // that nothing more was recorded.
    var waitForScheduled = function (count, check, done) {
        waitFor(function () { return scheduled.length >= count; }, count + ' scheduleStart calls', function (err) {
            if (err) {
                return done(err);
            }
            setTimeout(function () {
                try {
                    scheduled.length.should.eql(count);
                    check();
                    done();
                } catch (e) {
                    done(e);
                }
            }, 30);
        });
    };

    // Waits for load() to log through console[method], then a short extra interval.
    var waitForLoadLog = function (method, text, check, done) {
        var logged = 0;
        console[method] = function () {
            var message = Array.prototype.join.call(arguments, ' ');
            if (message.indexOf(text) !== -1) {
                logged++;
            }
        };
        waitFor(function () { return logged > 0; }, 'load() to log "' + text + '" via console.' + method, function (err) {
            if (err) {
                return done(err);
            }
            setTimeout(function () {
                try {
                    check();
                    done();
                } catch (e) {
                    done(e);
                }
            }, 30);
        });
    };

    describe('autoStartInterval (T6)', function () {
        it('T6: should default to 10000 ms', function () {
            Manager.autoStartInterval.should.eql(10000);
        });
    });

    describe('load() (T7)', function () {
        it('T7: should schedule auto-start servers autoStartInterval apart in title order', function (done) {
            Manager.autoStartInterval = 25;
            writeServers(JSON.stringify([
                entry('D', true),
                entry('B', false),
                entry('C', true),
                entry('A', true)
            ]));

            var manager = makeManager();
            manager.load();

            waitForScheduled(3, function () {
                scheduled.should.eql([
                    {id: 'A', delay: 0},
                    {id: 'C', delay: 25},
                    {id: 'D', delay: 50}
                ]);
            }, done);
        });

        it('T7: should not call start() synchronously or at all from load()', function (done) {
            Manager.autoStartInterval = 25;
            writeServers(JSON.stringify([entry('A', true), entry('B', true)]));

            makeManager().load();

            started.length.should.eql(0);

            waitForScheduled(2, function () {
                started.length.should.eql(0);
            }, done);
        });

        it('T7: should not schedule servers without a truthy auto_start', function (done) {
            writeServers(JSON.stringify([entry('A', false), entry('B', undefined), entry('C', true)]));
            Manager.autoStartInterval = 25;

            makeManager().load();

            waitForScheduled(1, function () {
                scheduled.should.eql([{id: 'C', delay: 0}]);
            }, done);
        });

        it('T7: should not throw and schedule nothing when servers.json is missing', function (done) {
            var manager = makeManager();

            (function () {
                manager.load();
            }).should.not.throw();

            waitForLoadLog('log', 'Could not load any existing servers configuration', function () {
                scheduled.length.should.eql(0);
                manager.getServers().length.should.eql(0);
            }, done);
        });

        it('T7: should not throw and schedule nothing when servers.json is not valid JSON', function (done) {
            writeServers('{not json');
            var manager = makeManager();

            (function () {
                manager.load();
            }).should.not.throw();

            waitForLoadLog('error', 'Manager load error', function () {
                scheduled.length.should.eql(0);
            }, done);
        });
    });

    describe('removeServer() (T8)', function () {
        it('T8: should cancel the removed server\'s pending scheduled start', function () {
            var manager = makeManager();
            var server = manager.addServer(entry('Gone', true));
            var cancelled = 0;

            server.cancelScheduledStart = function () {
                cancelled++;
            };

            var result = manager.removeServer(server.id);

            result.should.equal(server);
            cancelled.should.eql(1);
        });

        it('T8: should still stop a removed server that has a pid', function () {
            var manager = makeManager();
            var server = manager.addServer(entry('Running', true));
            var stops = 0;

            server.pid = 1234;
            server.stop = function () {
                stops++;
            };

            manager.removeServer(server.id);

            stops.should.eql(1);
        });

        it('T8: a removed server with a pending start never starts', function (done) {
            var manager = makeManager();
            var server = manager.addServer(entry('Pending', true));

            // Use the real scheduleStart for this one.
            Server.prototype.scheduleStart = origScheduleStart;
            server.scheduleStart(30);

            manager.removeServer(server.id);

            setTimeout(function () {
                started.should.eql([]);
                done();
            }, 100);
        });

        it('T8: should return {} for an unknown id', function () {
            var manager = makeManager();
            manager.removeServer('nope').should.eql({});
        });
    });
});
