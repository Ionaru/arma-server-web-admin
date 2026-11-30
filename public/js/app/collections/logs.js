var Backbone = require('backbone');

var Log = require('app/models/log');

module.exports = Backbone.Collection.extend({
    // The server sends the list newest first and the collection keeps that order.
    model: Log,
    url: '/api/logs/'
});
