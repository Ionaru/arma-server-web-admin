var express = require('express');

module.exports = function (modsManager) {
    var router = express.Router();

    router.get('/', function (req, res) {
        res.send(modsManager.mods);
    });

    router.post('/refresh', function (req, res) {
        modsManager.updateMods();
        res.status(204).send();
    });

    return router;
};
