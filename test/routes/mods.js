require('should');
var express = require('express');
var fs = require('fs');
var os = require('os');
var path = require('path');
var request = require('supertest');

var Mods = require('../../lib/mods.js');
var modsRoute = require('../../routes/mods.js');

describe('routes/mods', function () {
    var tmp;
    var armaDir;
    var mods;
    var app;

    beforeEach(function () {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mods-route-'));
        armaDir = path.join(tmp, 'x', 'arma');
        fs.mkdirSync(path.join(armaDir, '@foo', 'addons'), {recursive: true});
        fs.mkdirSync(path.join(armaDir, '!col', '@bar'), {recursive: true});

        mods = new Mods({path: armaDir});
        mods.updateMods();

        app = express();
        app.set('env', 'test');
        app.use('/api/mods', modsRoute(mods));
    });

    afterEach(function () {
        fs.rmSync(tmp, {recursive: true, force: true});
    });

    it('B9: DELETE of a listed mod path answers 404 and keeps the folder', function (done) {
        var listed = path.join(armaDir, '@foo');
        mods.mods.map(function (mod) {
            return mod.name;
        }).should.containEql(listed);

        request(app)
            .delete('/api/mods/' + encodeURIComponent(listed))
            .end(function (err, res) {
                if (err) {
                    return done(err);
                }

                res.status.should.eql(404);
                fs.existsSync(listed).should.eql(true);
                fs.existsSync(path.join(armaDir, '!col', '@bar')).should.eql(true);
                done();
            });
    });

    it('B10: GET /api/mods answers 200 with the listing', function (done) {
        request(app)
            .get('/api/mods')
            .end(function (err, res) {
                if (err) {
                    return done(err);
                }

                res.status.should.eql(200);
                res.body.should.eql(JSON.parse(JSON.stringify(mods.mods)));
                res.body.length.should.eql(2);
                done();
            });
    });

    it('B10: POST /api/mods/refresh answers 204 and re-lists', function (done) {
        fs.mkdirSync(path.join(armaDir, '@late'));

        request(app)
            .post('/api/mods/refresh')
            .end(function (err, res) {
                if (err) {
                    return done(err);
                }

                res.status.should.eql(204);
                request(app)
                    .get('/api/mods')
                    .end(function (err2, res2) {
                        if (err2) {
                            return done(err2);
                        }

                        res2.status.should.eql(200);
                        res2.body.map(function (mod) {
                            return mod.name;
                        }).should.containEql(path.join(armaDir, '@late'));
                        done();
                    });
            });
    });
});
