var $ = require('jquery');
var _ = require('underscore');
var Marionette = require('marionette');
var Ladda = require('ladda');
var dialogs = require('app/dialogs');

var tpl = require('tpl/op-mode.html');

var runDiscordTest = require('./discord-test');

var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

var errorText = function (err) {
    if (err && err.responseJSON && err.responseJSON.error) {
        return err.responseJSON.error;
    }

    if (err && err.responseText) {
        return err.responseText;
    }

    return 'An error occurred, please consult the logs';
};

module.exports = Marionette.View.extend({
    template: _.template(tpl),

    modelEvents: {
        change: 'refresh'
    },

    initialize: function (options) {
        this.servers = options.servers;
        this.settings = options.settings;
        this.editing = false;

        // Only the things the server dropdown is built from. Listening to a plain 'change' would
        // re-render on every start and stop, since the servers collection carries live state.
        this.listenTo(this.servers, 'add remove change:title', this.refresh);

        // Re-render when Discord config availability changes, but not on unrelated settings churn.
        if (this.settings) {
            this.listenTo(this.settings, 'change:discordEnabled', this.refresh);
        }
    },

    events: {
        'click .save': 'save',
        'click .run': 'run',
        'click .test-discord': 'testDiscord',
        'change form': 'touched'
    },

    touched: function () {
        this.editing = true;
    },

    // State arrives over the socket whenever a run starts or finishes, or another admin saves.
    // Re-rendering then would silently throw away whatever this operator was in the middle of
    // typing, so hold off until their edits have been saved or abandoned.
    refresh: function () {
        if (this.editing) {
            return;
        }

        this.render();
    },

    templateContext: function () {
        var model = this.model;
        var settings = this.settings;

        return {
            dayNames: DAY_NAMES,
            servers: this.servers,
            discordEnabled: settings ? !!settings.get('discordEnabled') : false,
            discordTesting: !!this.testing,

            isDaySelected: function (day) {
                return (model.get('days') || []).indexOf(day) !== -1 ? 'checked' : '';
            },

            isOpServer: function (id) {
                return model.get('opServerId') === id ? 'selected' : '';
            }
        };
    },

    serialize: function () {
        var days = [];

        this.$('form .day:checked').each(function () {
            days.push(parseInt($(this).val(), 10));
        });

        return {
            enabled: this.$('form .enabled').prop('checked'),
            days: days,
            time: this.$('form .time').val(),
            opServerId: this.$('form .op-server').val() || null
        };
    },

    save: function (event) {
        event.preventDefault();

        var self = this;

        // A flag rather than the button's disabled state: a socket push can re-render the view while
        // the PUT is pending (the backend emits this save's own push before it answers), and the
        // re-rendered button starts out enabled.
        if (this.saving) {
            return;
        }

        this.saving = true;
        this.showSaving();

        this.model.save(this.serialize(), {
            wait: true,
            success: function () {
                self.saving = false;
                self.savingButton.stop();

                // The form now matches the server, so socket pushes are free to re-render again.
                self.editing = false;
                self.render();

                dialogs.alert('success', 'Saved', 'The op mode schedule has been saved.');
            },
            error: function (model, response) {
                self.saving = false;
                self.savingButton.stop();

                // Leave editing set: the operator's input was rejected, not accepted, so it must
                // stay on screen for them to correct.
                dialogs.alert('error', 'Error', errorText(response));
            }
        });
    },

    // Puts the current Save button in Ladda's pending state.
    showSaving: function () {
        this.savingButton = Ladda.create(this.$('.save').get(0));
        this.savingButton.start();
    },

    onRender: function () {
        if (this.saving) {
            this.showSaving();
        }
    },

    run: function (event) {
        event.preventDefault();

        var self = this;

        dialogs.confirm({
            title: 'Run op mode now?',
            text: 'Every server except the op server will be stopped immediately and players ' +
                'will be disconnected. The op server will be restarted.',
            confirmText: 'Yes, run it!',
            danger: false
        }, function () {
            self.model.run(function (err) {
                if (err) {
                    dialogs.alert('error', 'Error', errorText(err));
                }
            });
        });
    },

    testDiscord: function (event) {
        event.preventDefault();

        var self = this;

        runDiscordTest({
            isBusy: function () {
                return !!self.testing;
            },
            // this.testing is the source of truth (not the DOM): templateContext reads it, so a
            // socket-driven re-render mid-request keeps the button disabled rather than rendering a
            // fresh enabled one. Re-query the button rather than caching a node, since a re-render
            // replaces it.
            setBusy: function (busy) {
                self.testing = busy;
                self.$('.test-discord').prop('disabled', busy);
            },
            request: function (cb) {
                $.ajax({
                    url: '/api/discord/test',
                    type: 'POST',
                    success: function () {
                        cb(null);
                    },
                    error: function (err) {
                        cb(err);
                    }
                });
            },
            onSuccess: function () {
                dialogs.alert('success', 'Sent', 'A test message was posted to Discord.');
            },
            onError: function (err) {
                dialogs.alert('error', 'Error', errorText(err));
            }
        });
    }
});
