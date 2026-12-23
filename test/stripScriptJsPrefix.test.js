'use strict';

const { expect } = require('chai');
const { stripScriptJsPrefixOnly } = require('../lib/stripScriptJsPrefix.js');

describe('stripScriptJsPrefixOnly', () => {
    it('entfernt nur script.js., lässt javascript.0 in der Meldung stehen (#352)', () => {
        const raw =
            'script.js.Lampen_Displays._Switch_Status_Synch_: Lampe Ankleide Brightness von 80 auf 80 geändert. Quelle=javascript.0 Lampe_Ankleide_switch_State=true';

        expect(stripScriptJsPrefixOnly(raw)).to.equal(
            'Lampen_Displays._Switch_Status_Synch_: Lampe Ankleide Brightness von 80 auf 80 geändert. Quelle=javascript.0 Lampe_Ankleide_switch_State=true',
        );
    });

    it('lässt den Instanz-Prefix davor stehen (nach removePid: javascript.0 script.js.…)', () => {
        expect(stripScriptJsPrefixOnly('javascript.0 script.js.MeinSkript: fertig. Quelle=javascript.0')).to.equal(
            'javascript.0 MeinSkript: fertig. Quelle=javascript.0',
        );
    });
});