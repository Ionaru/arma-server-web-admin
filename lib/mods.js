var events = require('events');
var fs = require('fs');
var path = require('path');
var util = require('util');

const getMods = (directory, chain, mods = []) => {

    const collectionFolderCharacter = '!';
    const modFolderCharacter = '@';

    // A Dirent does not follow links: for a symlink (and on Windows for a junction or a mklink /D
    // symlink) isDirectory() is false and isSymbolicLink() is true, so links are resolved with
    // statSync. The chain holds the real paths from the root down to this folder, so a link that
    // leads back to an ancestor collection is not entered again.
    const isDirectory = (directoryEntity, fullPath) => {
        if (directoryEntity.isDirectory()) {
            return true;
        }

        if (!directoryEntity.isSymbolicLink()) {
            return false;
        }

        try {
            return fs.statSync(fullPath).isDirectory();
        } catch (err) {
            return false;
        }
    };

    const directoryEntities = fs.readdirSync(directory, {withFileTypes: true});

    for (const directoryEntity of directoryEntities) {
        const name = directoryEntity.name;
        const isMod = name.startsWith(modFolderCharacter);
        const isCollection = name.startsWith(collectionFolderCharacter);

        if (!isMod && !isCollection) {
            continue;
        }

        const fullPath = path.join(directory, name);

        if (!isDirectory(directoryEntity, fullPath)) {
            continue;
        }

        if (isMod) {
            mods.push(fullPath);
        }

        if (isCollection) {
            let realPath;
            try {
                realPath = fs.realpathSync.native(fullPath);
            } catch (err) {
                continue;
            }

            if (chain.includes(realPath)) {
                continue;
            }

            getMods(fullPath, chain.concat(realPath), mods);
        }
    }

    return mods;
};

var Mods = function (config) {
    events.EventEmitter.call(this);

    this.config = config;
    this.mods = [];
};

util.inherits(Mods, events.EventEmitter);

Mods.prototype.updateMods = function () {
    var self = this;

    const mods = getMods(self.config.path, [fs.realpathSync.native(self.config.path)]).map((mod) => {
        return {name: mod};
    });
    self.mods = mods;
    self.emit('mods', mods);
};

module.exports = Mods;
