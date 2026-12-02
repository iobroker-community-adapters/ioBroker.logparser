'use strict';

/**
 * Admin-Option „removeOnlyScriptJs“: nur das Präfix „script.js.“ streichen,
 * Scriptname und restliche Logzeile bleiben erhalten (Issue #352).
 *
 * @param {string} msg Roh-Logtext vom JavaScript-Adapter
 * @returns {string} Meldung ohne führendes „script.js.“
 */
function stripScriptJsPrefixOnly(msg) {
    return msg.replace(/script\.js\./, '');
}

module.exports = { stripScriptJsPrefixOnly };
