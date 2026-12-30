/** Log levels which can be selected in a parser rule */
export type Severity = 'debug' | 'info' | 'warn' | 'error';

/** One row of the table "Parser rules" in the adapter settings */
export interface ParserRule extends Record<Severity, boolean> {
    /** Inactive rules are ignored */
    active: boolean;
    /** Name of the filter, used in the state IDs */
    name: string;
    /** Comma-separated list, all expressions must match. "*" allows everything. */
    whitelistAnd: string;
    /** Comma-separated list, at least one expression must match. "*" allows everything. */
    whitelistOr: string;
    /** Comma-separated list, no expression may match */
    blacklist: string;
    /** Maximal length of the message. It is not shortened if the value is empty or less than 4. */
    maxLength: number | string;
    /** Comma-separated list of expressions, which are removed from the message */
    clean: string;
    /** Merge log lines with the same message */
    merge: boolean;
    /** Empty the log every x days, 0 = never */
    scheduleDays: number;
}

/** One row of the table "Global blacklist" in the adapter settings */
export interface BlacklistEntry {
    /** Inactive entries are ignored */
    active: boolean;
    /** Plain string or regular expression */
    item: string;
    /** Only for the user */
    comment: string;
    /** The entry is only used from this time on, "hh:mm". Empty: from the beginning of the day. */
    timeFrom?: string;
    /** The entry is only used until the end of this minute, "hh:mm". Empty: until the end of the day. */
    timeTo?: string;
}

/** Entry of the global blacklist, prepared for the check of log lines */
export interface BlacklistCheck {
    /** The converted expression */
    expression: RegExp | string;
    /** First minute of the day at which the entry is used */
    from: number;
    /** Last minute of the day at which the entry is used. Less than `from`: the time goes past midnight. */
    to: number;
}

/**
 * Log line as delivered by js-controller, e.g.
 * `{from: 'test.0', message: 'test.0 (12504) adapter disabled', severity: 'error', ts: 1585413238439}`
 */
export interface LogObject {
    /** Source of the log line, e.g. "test.0" */
    from: string;
    /** The text */
    message: string;
    /** Log level */
    severity: string;
    /** Timestamp */
    ts: number;
    /** Formatted date */
    date?: string;
}

/** Log line in the JSON states. The order of the keys follows the setting `jsonColumns`, `ts` is always the last one. */
export type JsonLogEntry = Record<string, any> & { ts: number };

/** Which JSON states have to be updated */
export interface UpdateTargets {
    /** Update the states under `filters` too */
    updateFilters: boolean;
    /** Numbers of the visualization tables */
    tableNum: number[];
}

/** Definition of a state the adapter needs */
export interface StateDefinition {
    /** ID without namespace */
    id: string;
    /** true: the object is written on every start, false: only if it does not exist */
    force: boolean;
    /** Common part of the object */
    common: ioBroker.StateCommon;
}

/** Definition of a folder or channel above the states */
export interface ParentObjectDefinition {
    /** ID without namespace */
    id: string;
    /** Object type */
    type: 'channel' | 'folder';
    /** Common part of the object */
    common: {
        /** Display name */
        name: string;
    };
}
