import type { JsonLogEntry } from './types';

/** Result of {@link stringConfigListToArray} */
export interface RegexList {
    /** All valid expressions */
    list: RegExp[];
    /** Messages of the expressions which are no valid regular expression */
    errors: string[];
}

/** Options for {@link tsToDateString} */
export interface DateStringOptions {
    /** Replace the part between two # with the texts for today and yesterday */
    replaceToday: boolean;
    /** Text for today, e.g. "Today" */
    txtToday: string;
    /** Text for yesterday, e.g. "Yesterday" */
    txtYesterday: string;
}

/**
 * Checks if a value is undefined, null or empty.
 * Strings and arrays which contain only spaces, single quotes or square brackets are considered empty too.
 *
 * @param value - any value, typically a string, an array or a number
 */
export function isLikeEmpty(value: unknown): boolean {
    if (value === undefined || value === null) {
        return true;
    }
    return JSON.stringify(value).replace(/[\s"'[\]]+/g, '') === '';
}

/**
 * Escapes a string, so it can be used as a literal part of a regular expression
 *
 * @param text - the text to escape
 */
export function escapeRegExp(text: string): string {
    return text.replace(/[.*+\-?^${}()|[\]\\]/g, '\\$&'); // $& means the whole matched string
}

/**
 * Converts an expression of the settings into a regular expression.
 * The settings allow both plain strings (`Hello world!`) and regular expressions as string (`/.*Hello$/i`).
 *
 * @param input - the expression
 * @param addGlobal - add the flag "g" to a plain string, so all occurrences match
 * @returns the regular expression, or a string starting with "Regex Error: " if it is invalid
 */
export function convertRegexpString(input: string, addGlobal = false): RegExp | string {
    const regParts = input.match(/^\/(.*?)\/([gim]*)$/);
    if (regParts) {
        // The input has delimiters and flags, so it is a regular expression
        try {
            return new RegExp(regParts[1], regParts[2]);
        } catch (err) {
            return `Regex Error: ${err}`;
        }
    }
    return new RegExp(escapeRegExp(input), addGlobal ? 'g' : '');
}

/**
 * Converts a comma-separated list of the settings into regular expressions.
 * The list can contain both plain strings and regular expressions, e.g. `/script.js.[^:]*: /, ABC, +++`
 *
 * @param input - the comma-separated list
 * @param addGlobal - add the flag "g" to plain strings
 */
export function stringConfigListToArray(input: string | undefined, addGlobal = false): RegexList {
    const result: RegexList = { list: [], errors: [] };
    if (input === undefined || isLikeEmpty(input)) {
        return result;
    }

    // Do not use split(','), as it would also split regular expressions with quantifiers like {1,2}
    // See https://github.com/Mic-M/ioBroker.logparser/issues/15 and https://stackoverflow.com/a/11444046
    const items = input.replace(/,\s/g, ',').match(/([^{,]*((\{[^}]*\})*))+/g) || [];
    for (const item of items) {
        if (!item) {
            continue;
        }
        const converted = convertRegexpString(item, addGlobal);
        if (typeof converted === 'string') {
            result.errors.push(converted);
        } else {
            result.list.push(converted);
        }
    }
    return result;
}

/**
 * Checks a string against a list of strings and regular expressions
 *
 * @param text - the string to check
 * @param list - strings and regular expressions
 * @param all - true: all items must match, false: one match is enough
 */
export function stringMatchesList(text: string, list: (RegExp | string)[], all: boolean): boolean {
    if (isLikeEmpty(list)) {
        return false;
    }
    const matches = (item: RegExp | string): boolean =>
        typeof item === 'string' ? text.includes(item) : text.match(item) !== null;

    return all ? list.every(matches) : list.some(matches);
}

/**
 * Checks if a whitelist allows everything, i.e. if it is empty or contains only "*"
 *
 * @param list - the converted whitelist
 */
export function isWildcard(list: RegExp[]): boolean {
    // The user entered "*", which was escaped to "\*"
    return !list.length || (list.length === 1 && list[0].source.replace(/[/\\]/g, '') === '*');
}

/**
 * Removes the process ID, which js-controller adds to the message: `javascript.0 (123) Text` => `javascript.0 Text`
 *
 * @param msg - the log message
 */
export function removePid(msg: string): string {
    const parts = msg.match(/^(\S+)\s(.*)/);
    return parts ? `${parts[1]} ${parts[2].replace(/^\([0-9]{1,9}\)\s/, '')}` : msg;
}

/**
 * Removes "script.js" and the folders of a script, but keeps its name and the whole message:
 * `script.js.Folder.Script_Name: Text` => `Script_Name: Text`
 *
 * @param msg - the log message
 */
export function removeScriptPath(msg: string): string {
    return msg.replace(/script\.js\.(?:[^\s:]*\.(?=[^\s:.]))?/, '');
}

/**
 * Reads the number of merged entries from the beginning of a message
 *
 * @param msg - log message, which may start with e.g. "[123 entries] "
 * @param txtMerge - the text of the settings with # as placeholder for the number, e.g. "[# entries] "
 * @returns the number, or -1 if the message has none
 */
export function getMergeNumber(msg: string, txtMerge: string): number {
    const [before, after = ''] = txtMerge.split('#'); // the user may have removed the #
    const matches = new RegExp(`${escapeRegExp(before)}(\\d+)${escapeRegExp(after)}.*`).exec(msg);
    return matches ? parseInt(matches[1], 10) : -1;
}

/**
 * Converts a date to an ISO string in local time. `toISOString()` always uses UTC.
 *
 * @param date - the date
 * @returns string like "2015-01-26T06:40:36.181", without trailing Z
 */
export function dateToLocalIsoString(date: Date): string {
    const timezoneOffset = date.getTimezoneOffset() * 60000; // offset in milliseconds
    return new Date(date.getTime() - timezoneOffset).toISOString().slice(0, -1);
}

/**
 * Converts a timestamp to a formatted string
 *
 * @param ts - the timestamp
 * @param format - e.g. "#DD.MM.YYYY# hh:mm:ss.ms". The part between two # is replaced with "Today" or "Yesterday" if this is activated.
 * @param options - texts for today and yesterday
 */
export function tsToDateString(ts: number, format: string, options: DateStringOptions): string {
    const date = new Date(ts);
    const iso = dateToLocalIsoString(date); // like: '2020-02-20T19:52:13.634'
    let result = format;

    if (options.replaceToday) {
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        const day = date.toLocaleDateString();

        if (day === new Date().toLocaleDateString()) {
            result = result.replace(/#.*?#/, isLikeEmpty(options.txtToday) ? 'Today' : options.txtToday);
        } else if (day === yesterday.toLocaleDateString()) {
            result = result.replace(/#.*?#/, isLikeEmpty(options.txtYesterday) ? 'Yesterday' : options.txtYesterday);
        } else {
            result = result.replace(/#/g, '');
        }
    } else {
        result = result.replace(/#/g, '');
    }

    return result
        .replace('YYYY', iso.substring(0, 4))
        .replace('YY', iso.substring(2, 4))
        .replace('MM', iso.substring(5, 7))
        .replace('DD', iso.substring(8, 10))
        .replace('hh', iso.substring(11, 13))
        .replace('mm', iso.substring(14, 16))
        .replace('ss', iso.substring(17, 19))
        .replace('ms', iso.substring(20, 23));
}

/**
 * Checks if a log has to be emptied on this day: on the 1st of the month and then every x days,
 * like the cron expression `0 0 *\/x * *`
 *
 * @param date - the day
 * @param days - interval in days
 */
export function isPurgeDay(date: Date, days: number): boolean {
    return Number.isInteger(days) && days > 0 && (date.getDate() - 1) % days === 0;
}

/**
 * Converts a time of the settings to the minute of the day
 *
 * @param time - "hh:mm"
 * @param emptyValue - result if the time is empty
 * @returns minutes since midnight, or undefined if the time is invalid
 */
export function parseTime(time: string | undefined, emptyValue: number): number | undefined {
    if (!time?.trim()) {
        return emptyValue;
    }
    const parts = time.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    return parts ? parseInt(parts[1], 10) * 60 + parseInt(parts[2], 10) : undefined;
}

/**
 * Checks if the local time of a date is within a time span. Both ends belong to it.
 *
 * @param date - the date
 * @param from - first minute of the day
 * @param to - last minute of the day. If it is less than `from`, the time span goes past midnight.
 */
export function isInTimeSpan(date: Date, from: number, to: number): boolean {
    const minute = date.getHours() * 60 + date.getMinutes();
    return from <= to ? minute >= from && minute <= to : minute >= from || minute <= to;
}

/**
 * Converts collected log lines to the content of a text file, the oldest first like in the log files of ioBroker
 *
 * @param logs - the log lines, the newest first
 * @returns lines like "2026-12-23 14:05:12.345 - warn: hm-rpc.0 The message"
 */
export function logsToText(logs: JsonLogEntry[]): string {
    return logs
        .map(entry => {
            const [severity, from, message] = [entry.severity, entry.from, entry.message].map(text =>
                String(text ?? '')
                    .replace(/^<span class='log[^']*'>([\s\S]*)<\/span>$/, '$1') // CSS classes of the settings
                    .replace(/\s+/g, ' '),
            );
            return `${dateToLocalIsoString(new Date(entry.ts)).replace('T', ' ')} - ${severity}: ${from} ${message}\n`;
        })
        .reverse()
        .join('');
}

/**
 * Builds the name of the text file for the export of a filter
 *
 * @param filterName - name of the filter. It may contain characters which are not possible in file names or URLs.
 */
export function getFilterFileName(filterName: string): string {
    return `filters/${filterName.replace(/[/:|#%&]/g, '_')}.txt`;
}
