require('should');
var fs = require('fs');
var os = require('os');
var path = require('path');

var Mods = require('../../lib/mods.js');

describe('Mods', function () {
    var root;
    var A;
    var S;
    var W;

    function mkdir() {
        fs.mkdirSync(path.join.apply(path, arguments), {recursive: true});
    }

    function link(target, linkPath) {
        fs.symlinkSync(target, linkPath, 'dir');
    }

    function list(dir) {
        var mods = new Mods({path: dir || A});
        mods.updateMods();
        return mods.mods.map(function (mod) {
            return mod.name;
        });
    }

    function count(names, name) {
        return names.filter(function (n) {
            return n === name;
        }).length;
    }

    beforeEach(function () {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'mods-'));
        A = path.join(root, 'A');
        S = path.join(root, 'S');
        W = path.join(root, 'W');
        mkdir(A);
        mkdir(S);
        mkdir(W);
    });

    afterEach(function () {
        fs.rmSync(root, {recursive: true, force: true});
    });

    it('B1: lists the @ children of a symlinked collection under the link path', function () {
        mkdir(S, '@ace');
        link(S, path.join(A, '!7R_Workshop'));

        var names = list();
        names.should.containEql(path.join(A, '!7R_Workshop', '@ace'));
        names.filter(function (n) {
            return n.indexOf(S) === 0;
        }).should.eql([]);
    });

    it('B2: lists an @ symlink at the top level and does not read its contents', function () {
        mkdir(W, 'w1', '@inner');
        link(path.join(W, 'w1'), path.join(A, '@direct'));

        var names = list();
        names.should.containEql(path.join(A, '@direct'));
        names.forEach(function (n) {
            n.should.not.containEql('@inner');
        });
    });

    it('B2: lists an @ symlink inside a real collection', function () {
        mkdir(A, '!col');
        mkdir(W, 'w2');
        link(path.join(W, 'w2'), path.join(A, '!col', '@lm'));

        list().should.containEql(path.join(A, '!col', '@lm'));
    });

    it('B2: lists an @ symlink inside a linked collection', function () {
        mkdir(W, 'w3');
        link(path.join(W, 'w3'), path.join(S, '@cba'));
        link(S, path.join(A, '!7R_Workshop'));

        list().should.containEql(path.join(A, '!7R_Workshop', '@cba'));
    });

    it('B3: skips broken, file and missing-collection links without throwing', function () {
        mkdir(A, '@foo');
        fs.writeFileSync(path.join(A, 'f.txt'), 'x');
        link(path.join(A, 'nowhere'), path.join(A, '@broken'));
        link(path.join(A, 'f.txt'), path.join(A, '@file'));
        link(path.join(A, 'nowhere2'), path.join(A, '!brokencol'));

        var names;
        (function () {
            names = list();
        }).should.not.throw();
        names.should.containEql(path.join(A, '@foo'));
        names.should.not.containEql(path.join(A, '@broken'));
        names.should.not.containEql(path.join(A, '@file'));
        names.forEach(function (n) {
            n.should.not.containEql('!brokencol');
        });
    });

    it('B4: terminates on link cycles and lists each mod once', function () {
        mkdir(A, '@foo');
        mkdir(A, '!col', '@x');
        link(A, path.join(A, '!loop'));
        link(path.join(A, '!col'), path.join(A, '!col', '!back'));

        var names = list();
        count(names, path.join(A, '@foo')).should.eql(1);
        count(names, path.join(A, '!col', '@x')).should.eql(1);
        names.forEach(function (n) {
            n.should.not.containEql('!loop');
            n.should.not.containEql('!back');
        });
    });

    it('B5: enters two links to the same folder', function () {
        mkdir(S, '@m');
        link(S, path.join(A, '!l1'));
        link(S, path.join(A, '!l2'));

        var names = list();
        names.should.containEql(path.join(A, '!l1', '@m'));
        names.should.containEql(path.join(A, '!l2', '@m'));
    });

    it('B6: lists real @ dirs and nested real collections', function () {
        mkdir(A, '@a');
        mkdir(A, '!col', '@b');
        mkdir(A, '!col', '!inner', '@c');

        var names = list();
        names.should.containEql(path.join(A, '@a'));
        names.should.containEql(path.join(A, '!col', '@b'));
        names.should.containEql(path.join(A, '!col', '!inner', '@c'));
    });

    it('B6: does not list a regular file named like a mod', function () {
        fs.writeFileSync(path.join(A, '@x.txt'), 'x');
        mkdir(A, '@real');

        var names = list();
        names.should.not.containEql(path.join(A, '@x.txt'));
        names.should.containEql(path.join(A, '@real'));
    });

    it('B6: ignores entries without @ or ! prefix, links included', function () {
        mkdir(S, '@m');
        mkdir(A, 'plain2', '@n');
        link(S, path.join(A, 'plain'));

        var names = list();
        names.forEach(function (n) {
            n.should.not.containEql('plain');
        });
    });

    it('B6: every listing entry has only a name key', function () {
        mkdir(A, '@a');
        mkdir(S, '@m');
        link(S, path.join(A, '!l'));

        var mods = new Mods({path: A});
        mods.updateMods();
        mods.mods.length.should.be.above(0);
        mods.mods.forEach(function (mod) {
            Object.keys(mod).should.eql(['name']);
        });
    });

    it('B7: throws when config.path is missing', function () {
        (function () {
            list(path.join(root, 'does-not-exist'));
        }).should.throw();
    });

    it('B8: has no delete method', function () {
        (typeof new Mods({path: A}).delete).should.eql('undefined');
    });
});
