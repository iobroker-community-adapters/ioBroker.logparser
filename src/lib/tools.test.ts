import assert from 'node:assert/strict';
import {
    convertRegexpString,
    dateToLocalIsoString,
    getFilterFileName,
    getMergeNumber,
    isInTimeSpan,
    isLikeEmpty,
    isPurgeDay,
    isWildcard,
    logsToText,
    parseTime,
    removePid,
    removeScriptPath,
    stringConfigListToArray,
    stringMatchesList,
    tsToDateString,
} from './tools';

describe('isLikeEmpty', () => {
    it('treats undefined, null, spaces, single quotes and brackets as empty', () => {
        for (const value of [undefined, null, '', '   ', "''", '[]', [], ['']]) {
            assert.equal(isLikeEmpty(value), true, JSON.stringify(value));
        }
    });
    it('treats numbers, texts and filled lists as not empty', () => {
        for (const value of [0, 5, false, 'a', ['a'], [/a/], {}]) {
            assert.equal(isLikeEmpty(value), false, JSON.stringify(value));
        }
    });
});

describe('convertRegexpString', () => {
    it('converts a regular expression with flags', () => {
        assert.deepEqual(convertRegexpString('/^ab+c$/i'), /^ab+c$/i);
    });
    it('escapes a plain string', () => {
        assert.deepEqual(convertRegexpString('a.b (c)', true), /a\.b \(c\)/g);
    });
    it('returns the error of an invalid expression as string', () => {
        assert.match(convertRegexpString('/[z-a]/') as string, /^Regex Error: SyntaxError/);
    });
});

describe('stringConfigListToArray', () => {
    it('returns an empty list without input', () => {
        assert.deepEqual(stringConfigListToArray(undefined), { list: [], errors: [] });
        assert.deepEqual(stringConfigListToArray(' '), { list: [], errors: [] });
    });
    it('splits at commas, but not within quantifiers', () => {
        assert.deepEqual(stringConfigListToArray('/fo{1,2}/, ABC,+++').list, [/fo{1,2}/, /ABC/, /\+\+\+/]);
    });
    it('separates valid and invalid expressions', () => {
        const { list, errors } = stringConfigListToArray('ABC, /[z-a]/');
        assert.deepEqual(list, [/ABC/]);
        assert.equal(errors.length, 1);
    });
});

describe('stringMatchesList', () => {
    it('never matches an empty list', () => {
        assert.equal(stringMatchesList('abc', [], true), false);
        assert.equal(stringMatchesList('abc', [], false), false);
    });
    it('checks for all or for one match', () => {
        assert.equal(stringMatchesList('abc', [/a/, 'x'], true), false);
        assert.equal(stringMatchesList('abc', [/a/, 'x'], false), true);
        assert.equal(stringMatchesList('abc', [/a/, 'bc'], true), true);
    });
});

describe('isWildcard', () => {
    it('accepts an empty list and a single *', () => {
        assert.equal(isWildcard([]), true);
        assert.equal(isWildcard(stringConfigListToArray('*').list), true);
    });
    it('rejects everything else', () => {
        assert.equal(isWildcard(stringConfigListToArray('*, a').list), false);
        assert.equal(isWildcard(stringConfigListToArray('a*').list), false);
    });
});

describe('removePid', () => {
    it('removes only the process ID after the instance', () => {
        assert.equal(removePid('javascript.0 (123) Text (456) Text'), 'javascript.0 Text (456) Text');
    });
    it('does not change messages without process ID', () => {
        assert.equal(removePid('javascript.0 Text'), 'javascript.0 Text');
        assert.equal(removePid('Text'), 'Text');
    });
});

describe('removeScriptPath', () => {
    it('shows only the name of the script, not its folders (#21)', () => {
        assert.equal(
            removeScriptPath('javascript.0 script.js.VIS.Charts.Energie.pvForeCast: eine Warnung'),
            'javascript.0 pvForeCast: eine Warnung',
        );
    });
    it('keeps dots in the message (#352)', () => {
        assert.equal(
            removeScriptPath(
                'script.js.Lampen_Displays._Switch_Status_Synch_: Lampe Ankleide Brightness von 80 auf 80 geändert. Quelle=javascript.0 Lampe_Ankleide_switch_State=true',
            ),
            '_Switch_Status_Synch_: Lampe Ankleide Brightness von 80 auf 80 geändert. Quelle=javascript.0 Lampe_Ankleide_switch_State=true',
        );
        assert.equal(removeScriptPath('javascript.0 script.js.Test: Wert 21.5'), 'javascript.0 Test: Wert 21.5');
    });
    it('handles script names without colon', () => {
        assert.equal(removeScriptPath('Start javascript script.js.common.Test'), 'Start javascript Test');
        assert.equal(removeScriptPath('Stop script script.js.common.Test.'), 'Stop script Test.');
    });
    it('does not change other messages', () => {
        assert.equal(removeScriptPath('hm-rpc.0 Version 1.2.3: ok'), 'hm-rpc.0 Version 1.2.3: ok');
    });
});

describe('getMergeNumber', () => {
    it('reads the number of entries', () => {
        assert.equal(getMergeNumber('[12 Einträge] Text', '[# Einträge] '), 12);
    });
    it('returns -1 without number', () => {
        assert.equal(getMergeNumber('Text 12', '[# Einträge] '), -1);
    });
    it('accepts a text without #', () => {
        assert.equal(getMergeNumber('Mehrfach: Text', 'Mehrfach: '), -1);
    });
});

describe('tsToDateString', () => {
    const options = { replaceToday: true, txtToday: 'Heute', txtYesterday: 'Gestern' };
    const format = '#DD.MM.YYYY# hh:mm:ss.ms';
    const daysAgo = (days: number): Date => {
        const date = new Date();
        date.setDate(date.getDate() - days);
        date.setHours(9, 8, 7, 6);
        return date;
    };

    it('replaces the date of today and yesterday', () => {
        assert.equal(tsToDateString(daysAgo(0).getTime(), format, options), 'Heute 09:08:07.006');
        assert.equal(tsToDateString(daysAgo(1).getTime(), format, options), 'Gestern 09:08:07.006');
    });
    it('uses default texts', () => {
        const empty = { replaceToday: true, txtToday: '', txtYesterday: '' };
        assert.equal(tsToDateString(daysAgo(0).getTime(), '#DD# hh', empty), 'Today 09');
        assert.equal(tsToDateString(daysAgo(1).getTime(), '#DD# hh', empty), 'Yesterday 09');
    });
    it('formats older dates and removes the #', () => {
        const ts = new Date(2020, 1, 3, 14, 5, 6, 78).getTime();
        assert.equal(tsToDateString(ts, format, options), '03.02.2020 14:05:06.078');
        assert.equal(tsToDateString(ts, 'YY-MM', options), '20-02');
    });
    it('does not replace the date if this is deactivated', () => {
        const date = daysAgo(0);
        assert.equal(
            tsToDateString(date.getTime(), '#YYYY-MM-DD#', { ...options, replaceToday: false }),
            dateToLocalIsoString(date).substring(0, 10),
        );
    });
});

describe('isPurgeDay', () => {
    const purgeDays = (days: number): number[] =>
        Array.from({ length: 31 }, (_, i) => i + 1).filter(day => isPurgeDay(new Date(2026, 11, day), days));

    it('starts on the 1st of the month', () => {
        assert.deepEqual(purgeDays(7), [1, 8, 15, 22, 29]);
        assert.deepEqual(purgeDays(40), [1]);
        assert.equal(purgeDays(1).length, 31);
    });
    it('ignores invalid intervals', () => {
        assert.deepEqual([...purgeDays(0), ...purgeDays(-1), ...purgeDays(1.5)], []);
    });
});

describe('parseTime', () => {
    it('converts hours and minutes', () => {
        assert.equal(parseTime('00:00', -1), 0);
        assert.equal(parseTime(' 2:05 ', -1), 125);
        assert.equal(parseTime('23:59', -1), 1439);
    });
    it('uses the given value if the time is empty', () => {
        assert.equal(parseTime(undefined, 7), 7);
        assert.equal(parseTime(' ', 7), 7);
    });
    it('rejects invalid times', () => {
        for (const time of ['24:00', '12:60', '12', '2-3', '12:5', 'abc']) {
            assert.equal(parseTime(time, 0), undefined, time);
        }
    });
});

describe('isInTimeSpan', () => {
    const check = (time: string, from: string, to: string): boolean =>
        isInTimeSpan(new Date(`2026-12-23T${time}`), parseTime(from, 0) as number, parseTime(to, 1439) as number);

    it('includes both ends', () => {
        assert.equal(check('01:59:59', '02:00', '03:00'), false);
        assert.equal(check('02:00:00', '02:00', '03:00'), true);
        assert.equal(check('03:00:59', '02:00', '03:00'), true);
        assert.equal(check('03:01:00', '02:00', '03:00'), false);
    });
    it('goes past midnight', () => {
        assert.equal(check('23:30:00', '22:00', '06:00'), true);
        assert.equal(check('05:00:00', '22:00', '06:00'), true);
        assert.equal(check('12:00:00', '22:00', '06:00'), false);
    });
    it('is open without start or end', () => {
        assert.equal(check('00:00:00', '', ''), true);
        assert.equal(check('23:59:59', '', ''), true);
        assert.equal(check('07:00:00', '', '06:00'), false);
        assert.equal(check('07:00:00', '06:00', ''), true);
    });
});

describe('logsToText', () => {
    const ts = new Date(2026, 11, 23, 14, 5, 6, 789).getTime();

    it('writes one line per log, the oldest first', () => {
        assert.equal(
            logsToText([
                { date: 'Today', severity: 'warn', from: 'b.0', message: 'second', ts: ts + 1000 },
                { date: 'Today', severity: 'info', from: 'a.0', message: 'first', ts },
            ]),
            '2026-12-23 14:05:06.789 - info: a.0 first\n2026-12-23 14:05:07.789 - warn: b.0 second\n',
        );
        assert.equal(logsToText([]), '');
    });
    it('removes the CSS classes, but no other HTML', () => {
        const severity = "<span class='logError logSeverity'>error</span>";
        const message = "<span class='logError logMessage'>tag <b>x</b>\n<span>y</span></span>";
        assert.equal(
            logsToText([{ severity, from: 'a.0', message, ts }]),
            '2026-12-23 14:05:06.789 - error: a.0 tag <b>x</b> <span>y</span>\n',
        );
    });
});

describe('getFilterFileName', () => {
    it('replaces characters which are not possible in file names or URLs', () => {
        assert.equal(getFilterFileName('WarnAndError'), 'filters/WarnAndError.txt');
        assert.equal(getFilterFileName('../a:b#ä'), 'filters/.._a_b_ä.txt');
    });
});
