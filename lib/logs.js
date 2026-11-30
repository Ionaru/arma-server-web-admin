var _ = require('lodash');
var async = require('async');
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var userhome = require('userhome');

var formatSize = require('./format-size');
var profiles = require('./profiles');

var gamesLogFolder = {
    arma1: 'ArmA',
    arma2: 'ArmA 2',
    arma2oa: 'ArmA 2 OA',
    arma3: 'Arma 3',
    arma3_x64: 'Arma 3'
};

var Logs = function (config) {
    this.config = config;

    if (this.config.type === 'linux') {
        fs.mkdir(this.logsPath(), {recursive: true}, function () {});
    }
};

// The optional suffix keeps names apart when several processes of one server log in the same second.
Logs.generateLogFileName = function (suffix) {
    var dateStr = new Date().toISOString()
        .replace(/:/g, '-') // Replace time dividers with dash
        .replace(/T/, '_') // Remove date and time divider
        .replace(/\..+/, ''); // Remove milliseconds
    return 'arma3server_' + dateStr + (suffix ? '_' + suffix : '') + '.log';
};

Logs.prototype.delete = function (id, callback) {
    this.getLogFile(id, function (err, logFile) {
        if (err) {
            if (callback) {
                return callback(err);
            }
        } else {
            if (logFile && logFile.path) {
                fs.unlink(logFile.path, callback);
            } else {
                if (callback) {
                    return callback(new Error('File not found'));
                }
            }
        }
    });
};

Logs.prototype.generateLogFilePath = function (suffix) {
    return path.join(this.logsPath(), Logs.generateLogFileName(suffix));
};

Logs.prototype.logsPath = function () {
    if (this.config.type === 'linux') {
        return path.join(this.config.path, 'logs');
    }

    var gameLogFolder = gamesLogFolder[this.config.game];

    if (!gameLogFolder) {
        return null;
    }

    if (this.config.type === 'windows') {
        return userhome('AppData', 'Local', gameLogFolder);
    }

    if (this.config.type === 'wine') {
        var username = process.env.USER;
        return userhome('.wine', 'drive_c', 'users', username, 'Local Settings', 'Application Data', gameLogFolder);
    }

    return null;
};

// Profile folders hold much more than logs (configs, user profiles, caches), so only these
// extensions are listed from them.
var PROFILE_LOG_EXTENSIONS = ['.rpt', '.log', '.mdmp', '.bidmp'];
// arma-server appends -client after the whole -mod= list, so the command line can run past 5 KB.
// 65536 is above the 32,767-character Windows command-line limit.
var HEADER_BYTES = 65536;
// The command line sits in the first lines of the header; later lines are log output.
var HEADER_LINES = 10;
// Headless clients are started with a bare -client parameter; `@ace-client` and the like are not.
var CLIENT_PARAMETER = /(^|[\s"])-client(?=[\s"]|$)/im;
// The port the server was started with, in the command line of the header: `-port=2302`. Like
// -client it must be a whole parameter, so `-netport=2302` and `-port=2302x` do not count.
var PORT_PARAMETER = /(^|[\s"])-port=(\d+)(?=[\s"]|$)/gim;
// Header reads are capped so a folder of hundreds of .rpt files is not opened all at once.
var HEADER_READ_LIMIT = 8;

// Windows paths are case-insensitive, so two spellings of one folder must collapse there.
var pathKey = function (folder) {
    return process.platform === 'win32' ? folder.toLowerCase() : folder;
};

var hasExtension = function (name, extensions) {
    return extensions.indexOf(path.extname(name).toLowerCase()) !== -1;
};

var isProfileLog = function (name) {
    return hasExtension(name, PROFILE_LOG_EXTENSIONS);
};

var acceptAll = function () {
    return true;
};

// Servers are added, edited and renamed at runtime, so the list is asked for on every use.
Logs.prototype.setServers = function (getServers) {
    this.getServers = getServers;
};

// Under wine a Windows drive path is a symlink below the prefix's dosdevices folder, and the host's
// path.resolve would treat `C:\...` as a relative name.
Logs.prototype.resolveProfiles = function (profilesFolder) {
    if (this.config.type !== 'wine') {
        return path.resolve(this.config.path, profilesFolder);
    }

    var drive = /^([A-Za-z]):(.*)$/.exec(profilesFolder);

    if (drive) {
        var parts = drive[2].split(/[\\/]+/).filter(Boolean);
        return path.join.apply(path, [userhome('.wine'), 'dosdevices', drive[1].toLowerCase() + ':'].concat(parts));
    }

    return path.resolve(this.config.path, profilesFolder.replace(/\\/g, '/'));
};

// A server's port as a number, or null when it has none (a missing value or anything not numeric).
var serverPort = function (server) {
    var port = server.port;

    if (typeof port === 'string' && /^\s*\d+\s*$/.test(port)) {
        port = Number(port);
    }

    return typeof port === 'number' && isFinite(port) ? port : null;
};

// The folders the log view lists. `ports` runs parallel to `servers` and stays internal: it is not
// part of what logDirectories() returns.
Logs.prototype.logEntries = function () {
    var servers = (this.getServers && this.getServers()) || [];
    var entries = [];
    var byKey = {};
    var anyWithoutProfiles = false;
    var self = this;

    servers.forEach(function (server) {
        var profilesFolder = profiles.profilesPath(server.getParameters());

        if (profilesFolder === null) {
            anyWithoutProfiles = true;
            return;
        }

        var resolved = self.resolveProfiles(profilesFolder);
        var key = pathKey(resolved);

        if (!byKey[key]) {
            byKey[key] = {path: resolved, kind: 'profiles', servers: [], ports: []};
            entries.push(byKey[key]);
        }

        byKey[key].servers.push(server.title);
        byKey[key].ports.push(serverPort(server));
    });

    var defaultPath = this.logsPath();

    if (defaultPath !== null &&
        (this.config.type === 'linux' || this.config.type === 'wine' || servers.length === 0 || anyWithoutProfiles)) {
        var resolvedDefault = path.resolve(defaultPath);

        if (!byKey[pathKey(resolvedDefault)]) {
            entries.push({path: resolvedDefault, kind: 'default', servers: [], ports: []});
        }
    }

    return entries;
};

Logs.prototype.logDirectories = function () {
    return this.logEntries().map(function (entry) {
        return {path: entry.path, kind: entry.kind, servers: entry.servers};
    });
};

// The servers of a profiles entry that a file came from, given the port it was started with. The
// entry's whole list when the port is unknown or no server has it: a wrong guess would hide a file
// from its server.
var serversForPort = function (entry, port) {
    var matching = [];

    if (port !== null) {
        entry.servers.forEach(function (title, i) {
            if (entry.ports[i] === port) {
                matching.push(title);
            }
        });
    }

    return matching.length ? matching : entry.servers.slice();
};

// The regular files among `names` in `folder`, with their size and mtime. Anything unreadable is skipped.
var statFiles = function (folder, names, callback) {
    async.map(names, function (name, cb) {
        var filePath = path.join(folder, name);

        fs.stat(filePath, function (err, stat) {
            if (err || !stat.isFile()) {
                return cb(null, null);
            }

            cb(null, {name: name, path: filePath, size: stat.size, modified: stat.mtime.getTime()});
        });
    }, function (err, files) {
        callback(null, _.compact(files));
    });
};

// Regular files directly inside a folder. A missing folder, or a file in its place, lists nothing.
var listFolder = function (folder, accept, callback) {
    fs.readdir(folder, function (err, names) {
        if (err) {
            return callback(null, []);
        }

        statFiles(folder, names.filter(accept), callback);
    });
};

var listEntry = function (entry, callback) {
    if (entry.kind === 'default') {
        return listFolder(entry.path, acceptAll, callback);
    }

    fs.readdir(entry.path, function (err, names) {
        if (err) {
            return callback(null, []);
        }

        var hcFolders = names.filter(function (name) {
            return profiles.parseHeadlessClientFolder(name) !== null;
        });

        async.parallel([
            function (cb) {
                statFiles(entry.path, names.filter(isProfileLog), cb);
            },
            function (cb) {
                async.map(hcFolders, function (name, folderCb) {
                    listFolder(path.join(entry.path, name), isProfileLog, function (err, files) {
                        files.forEach(function (file) {
                            file.subfolder = name;
                        });
                        folderCb(null, files);
                    });
                }, cb);
            }
        ], function (err, results) {
            callback(null, results[0].concat(_.flatten(results[1])));
        });
    });
};

// Reads the start of an .rpt: the header holds the command line, which tells a headless client
// from a server and names the port. Only its first lines are searched, so a `-client` or `-port=`
// in the log body is ignored. The role is null when the file is empty or unreadable, and the port
// is null when the command line has none (the last one wins, as it does for Arma).
var rptHeader = function (filePath, callback) {
    fs.open(filePath, 'r', function (err, fd) {
        if (err) {
            return callback({role: null, port: null});
        }

        // Unsafe is fine: only the bytesRead bytes that were filled are decoded.
        var buffer = Buffer.allocUnsafe(HEADER_BYTES);

        fs.read(fd, buffer, 0, HEADER_BYTES, 0, function (err, bytesRead) {
            fs.close(fd, function () {
                if (err || !bytesRead) {
                    return callback({role: null, port: null});
                }

                var text = buffer.toString('utf8', 0, bytesRead).split('\n').slice(0, HEADER_LINES).join('\n');
                var port = null;
                var match;

                PORT_PARAMETER.lastIndex = 0;

                while ((match = PORT_PARAMETER.exec(text)) !== null) {
                    port = Number(match[2]);
                }

                callback({role: CLIENT_PARAMETER.test(text) ? 'HC' : 'server', port: port});
            });
        });
    });
};

// Every file the log view may serve, with the role its folder or name gives away and the servers its
// folder name gives away. Each item is {file, entry, readHeader}: readHeader says an .rpt header
// could still tell the role or the server, which is left to logFiles(), so resolving an id opens no
// file.
Logs.prototype.collectLogFiles = function (callback) {
    var type = this.config.type;

    async.map(this.logEntries(), function (entry, cb) {
        listEntry(entry, function (err, files) {
            cb(null, files.map(function (file) {
                var role = null;
                var servers = entry.servers.slice();
                var folderPort = null;
                var isRpt = hasExtension(file.name, ['.rpt']);

                if (file.subfolder) {
                    var folder = profiles.parseHeadlessClientFolder(file.subfolder);
                    role = profiles.headlessClientName(folder.index);
                    folderPort = folder.port;
                }

                if (folderPort !== null) {
                    servers = serversForPort(entry, folderPort);
                }

                if (!role && entry.kind === 'default' && type === 'linux' && /\.log$/i.test(file.name)) {
                    var capture = /_(HC_\d+)\.log$/.exec(file.name);
                    role = capture ? capture[1] : 'server';
                }

                var needsRole = role === null && isRpt;
                var needsPort = isRpt && entry.kind === 'profiles' && entry.servers.length > 1 && folderPort === null;

                return {
                    file: {
                        id: crypto.createHash('sha1').update(file.path).digest('hex').slice(0, 12) + '-' + file.name,
                        name: file.name,
                        path: file.path,
                        size: file.size,
                        modified: file.modified,
                        formattedSize: formatSize(file.size),
                        servers: servers,
                        role: role
                    },
                    entry: entry,
                    readHeader: needsRole || needsPort
                };
            }));
        });
    }, function (err, groups) {
        callback(null, _.flatten(groups));
    });
};

Logs.prototype.listLogFiles = function (callback) {
    this.collectLogFiles(function (err, items) {
        callback(null, _.map(items, 'file'));
    });
};

Logs.prototype.logFiles = function (callback) {
    this.collectLogFiles(function (err, items) {
        async.eachLimit(items.filter(function (item) {
            return item.readHeader;
        }), HEADER_READ_LIMIT, function (item, cb) {
            rptHeader(item.file.path, function (header) {
                if (item.file.role === null) {
                    item.file.role = header.role;
                }

                if (header.port !== null && item.entry.kind === 'profiles') {
                    item.file.servers = serversForPort(item.entry, header.port);
                }

                cb();
            });
        }, function () {
            var files = _.map(items, 'file');

            files.sort(function (a, b) {
                if (a.modified !== b.modified) {
                    return b.modified - a.modified;
                }

                var byName = a.name.toLowerCase().localeCompare(b.name.toLowerCase());

                if (byName !== 0) {
                    return byName;
                }

                return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
            });

            callback(null, files);
        });
    });
};

// Files are addressed by id, not name: two folders can hold the same name. The listing used here
// leaves an .rpt's role unread, so the file it returns may have a null role.
Logs.prototype.getLogFile = function (id, callback) {
    this.listLogFiles(function (err, files) {
        if (err) {
            return callback(err);
        }

        callback(null, _.find(files, {id: id}) || null);
    });
};

Logs.prototype.readLogFile = function (filename, callback) {
    fs.readFile(filename, callback);
};

module.exports = Logs;
