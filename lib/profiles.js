// Pure helpers for the Arma `-profiles` parameter. No I/O, no state.
//
// Arma names its .rpt log `<exe>_<date>_<time to the second>.rpt` inside the -profiles folder. A
// server and its headless clients start in the same second, so when they share a folder they write
// the same file name and the server log is lost. Giving each headless client its own subfolder
// avoids that. Everything here works on strings only (no `path` module), so the result does not
// depend on the OS the panel runs on: a Windows profiles path stays a Windows path on Linux.

var PROFILES_PATTERN = /^-profiles=(.*)$/i;

// Headless client <index> of the server on <port> runs in the profiles subfolder
// HC_<index>_<port>. The port is in the name because servers can share one profiles folder, and two
// headless clients with the same index would otherwise write the same .rpt name. lib/logs.js reads
// the role and the server back from the folder name. Older folders are plain HC_<index>.
var HEADLESS_CLIENT_FOLDER = /^HC_(\d+)(?:_(\d+))?$/;

// The Linux capture log of headless client <index> carries this name as its suffix.
var headlessClientName = function (index) {
    return 'HC_' + index;
};

var headlessClientFolder = function (index, port) {
    if (port === undefined || port === null || port === '' || !Number.isInteger(Number(port)) || Number(port) <= 0) {
        return headlessClientName(index);
    }

    return headlessClientName(index) + '_' + port;
};

// {index, port} for a headless client folder name (port is null for the plain HC_<index> form),
// otherwise null.
var parseHeadlessClientFolder = function (name) {
    var match = typeof name === 'string' ? HEADLESS_CLIENT_FOLDER.exec(name) : null;

    if (!match) {
        return null;
    }

    return {index: Number(match[1]), port: match[2] === undefined ? null : Number(match[2])};
};

var stripQuotes = function (text) {
    if (text.charAt(0) === '"') {
        text = text.slice(1);
    }

    if (text.charAt(text.length - 1) === '"') {
        text = text.slice(0, -1);
    }

    return text;
};

// Returns the (unquoted, trimmed) value of a profiles parameter, or null when the element is not
// one. An empty value such as `-profiles=` still counts as a profiles parameter, with value ''.
var parseProfiles = function (parameter) {
    if (typeof parameter !== 'string') {
        return null;
    }

    var trimmed = parameter.trim();

    // The whole element may be quoted, e.g. "-profiles=C:\My Dir\P".
    if (trimmed.length >= 2 && trimmed.charAt(0) === '"' && trimmed.charAt(trimmed.length - 1) === '"') {
        trimmed = trimmed.slice(1, -1);
    }

    var match = PROFILES_PATTERN.exec(trimmed);

    if (!match) {
        return null;
    }

    return stripQuotes(match[1].trim());
};

// The last profiles parameter wins, as it does for Arma itself. Null when there is none or the
// last one is empty.
var profilesPath = function (parameters) {
    var result = null;

    (Array.isArray(parameters) ? parameters : []).forEach(function (parameter) {
        var value = parseProfiles(parameter);

        if (value !== null) {
            result = value || null;
        }
    });

    return result;
};

// A new array without any profiles parameter; the input is not mutated.
var withoutProfiles = function (parameters) {
    return (Array.isArray(parameters) ? parameters : []).filter(function (parameter) {
        return parseProfiles(parameter) === null;
    });
};

// Join a folder name onto a profiles path, keeping the separator style the path already uses.
// A path with no separator at all (e.g. `profiles`) falls back to the platform's style.
var childPath = function (base, child, platform) {
    var separator;

    if (base.indexOf('\\') !== -1) {
        separator = '\\';
    } else if (base.indexOf('/') !== -1) {
        separator = '/';
    } else {
        separator = platform === 'linux' ? '/' : '\\';
    }

    return base.replace(/[\\/]+$/, '') + separator + child;
};

module.exports = {
    childPath: childPath,
    headlessClientFolder: headlessClientFolder,
    headlessClientName: headlessClientName,
    parseHeadlessClientFolder: parseHeadlessClientFolder,
    profilesPath: profilesPath,
    withoutProfiles: withoutProfiles
};
