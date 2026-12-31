import * as utils from '@iobroker/adapter-core';
import { getParentObjectDefinitions, getStateDefinitions } from './lib/objects';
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
} from './lib/tools';
import type {
    BlacklistCheck,
    BlacklistEntry,
    JsonLogEntry,
    LogObject,
    ParserRule,
    Severity,
    UpdateTargets,
} from './lib/types';

const FORBIDDEN_CHARS_TEXT = /[\][*,;'"`<>\\?]/g; // Several chars but allows spaces
const FORBIDDEN_CHARS_NAME = /[\][*,;'"`<>\\\s?]/g; // Several chars and no spaces allowed
const SEVERITIES = ['debug', 'info', 'warn', 'error'];
const MIN_UPDATE_INTERVAL = 2; // seconds
const DEFAULT_UPDATE_INTERVAL = 20; // seconds

class LogParser extends utils.Adapter {
    /** The active entries of the global blacklist */
    private globalBlacklist: BlacklistCheck[] = [];
    /** Names of all active parser rules */
    private activeFilters: string[] = [];
    /** Selected filter of each visualization table: visualization.table0 = index 0, etc. */
    private tableFilters: string[] = [];
    /** Keys of the JSON entries in the order of the settings. "ts" is always added. */
    private jsonKeys: string[] = [];
    /** All collected logs per filter, the newest first */
    private allLogs: Record<string, JsonLogEntry[]> = {};
    /** Interval in days for emptying the log of a filter */
    private purgeIntervals: Record<string, number> = {};
    private timerMidnight: ioBroker.Timeout | undefined;
    private timerUpdateStates: ioBroker.Timeout | undefined;
    private unloaded = false;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'logparser',
        });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    /**
     * Is called when databases are connected and adapter received configuration.
     */
    private async onReady(): Promise<void> {
        if (this.config.dateFormat === undefined || this.config.dateFormat === '') {
            this.log.warn('Configuration corrected: No dateformat selected. Corrected it to #DD.MM.# hh:mm.');
            this.config.dateFormat = '#DD.MM.# hh:mm';
        }

        await this.main();
        await this.refreshData();
    }

    /**
     * Updates the states and schedules the next update
     */
    private async refreshData(): Promise<void> {
        if (this.unloaded) {
            return;
        }

        const nextTimeout = this.config.updateInterval * 1000;
        this.log.debug(`State updates scheduled... Interval: ${nextTimeout} milliseconds.`);

        await this.updateRecentLogs();

        this.clearTimeout(this.timerUpdateStates);
        this.timerUpdateStates = this.setTimeout(() => {
            this.log.debug('Updating Data');
            return this.refreshData();
        }, nextTimeout);
    }

    /**
     * Prepares the objects, loads the previous logs and starts listening to new ones
     */
    private async main(): Promise<void> {
        if (!this.initializeConfigValues()) {
            this.log.error('Adapter not initialized due to user configuration error(s).');
            return;
        }

        await this.syncObjects();
        await this.loadPreviousLogs();

        await this.subscribeToAdapterLogs();
        this.log.debug('Subscribing to new logs coming in from all adapters.');

        await this.subscribeStatesAsync('filters*.emptyJson');
        await this.subscribeStatesAsync('filters*.exportTxt');
        await this.subscribeStatesAsync('emptyAllJson');
        await this.subscribeStatesAsync('forceUpdate');
        if (this.config.visTables > 0) {
            await this.subscribeStatesAsync('visualization.table*.selection');
            await this.subscribeStatesAsync('visualization.table*.emptyJson');
            await this.subscribeStatesAsync('visualization.table*.exportTxt');
        }
        this.log.debug('Subscribing to certain adapter states.');

        this.callAtMidnight();
        this.log.debug('Update of "Today/Yesterday" in JSON scheduled for every midnight.');

        await this.updateTodayYesterday();

        for (const tableNum of this.getVisTableNums()) {
            const state = await this.getStateAsync(`visualization.table${tableNum}.selection`);
            this.tableFilters[tableNum] = state && !isLikeEmpty(state.val) ? String(state.val) : '';
        }
    }

    /**
     * Loads the logs of the last run from the states into `allLogs`
     */
    private async loadPreviousLogs(): Promise<void> {
        for (const filterName of this.activeFilters) {
            const state = await this.getStateAsync(`filters.${filterName}.json`);
            if (state && !isLikeEmpty(state.val)) {
                const logs = JSON.parse(state.val as string) as JsonLogEntry[];
                // If it is sorted ascending, convert to descending
                if (logs.length >= 2 && logs[0].ts < logs[logs.length - 1].ts) {
                    logs.reverse();
                }
                this.allLogs[filterName] = logs;
            }
        }
    }

    /**
     * Empties logs and updates "Today" and "Yesterday" every midnight
     */
    private callAtMidnight(): void {
        this.clearTimeout(this.timerMidnight);

        const now = new Date();
        // one second after midnight, just in case
        const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
        const msToMidnight = midnight.getTime() - now.getTime();

        this.log.debug(`Next update of "Today/Yesterday" at 00:00:01, which is in ${msToMidnight}ms.`);
        this.timerMidnight = this.setTimeout(async () => {
            this.log.debug('It is midnight: update "Today/Yesterday"');
            await this.purgeLogs(midnight);
            await this.updateTodayYesterday();
            this.callAtMidnight(); // Set again for the next midnight
        }, msToMidnight);
    }

    /**
     * Updates the date in all collected logs and writes them into the states
     */
    private async updateTodayYesterday(): Promise<void> {
        try {
            for (const filterName of this.activeFilters) {
                for (const entry of this.allLogs[filterName]) {
                    entry.date = this.getDateString(entry.ts);
                    if (this.config.cssDate) {
                        // The severity may be wrapped in <span class='logWarn logSeverity'>
                        const severity = ['warn', 'info', 'error', 'silly', 'debug'].find(level =>
                            entry.severity.includes(level),
                        );
                        entry.date = this.addCss(entry.date, severity, 'logDate');
                    }
                }
                await this.updateJsonStates(filterName, { updateFilters: true, tableNum: this.getVisTableNums() });

                this.log.debug(
                    `updateTodayYesterday() : Filter '${filterName}', updated ${this.allLogs[filterName].length} logs.`,
                );
            }
        } catch (error) {
            this.log.warn(`Error at [updateTodayYesterday]: ${error.message}`);
        }
    }

    /**
     * Updates the states of all filters which got new logs since the last call
     */
    private async updateRecentLogs(): Promise<void> {
        this.log.debug('Updating states per schedule...');

        for (const filterName of this.activeFilters) {
            const logs = this.allLogs[filterName];
            if (!logs.length) {
                this.log.debug(`Filter ${filterName}: No logs so far.`);
                continue;
            }
            const tsNewest = logs[0].ts;
            const newest = dateToLocalIsoString(new Date(tsNewest));
            const buffer = 2000; // to make sure we catch new logs
            if (tsNewest + this.config.updateInterval * 1000 + buffer < Date.now()) {
                this.log.debug(`Filter ${filterName}: No recent log update, last log line was on: ${newest}`);
            } else {
                this.log.debug(`Filter ${filterName}: JSON states updated, most recent log from: ${newest}`);
                await this.updateJsonStates(filterName, { updateFilters: true, tableNum: this.getVisTableNums() });
            }
        }
        await this.setStateChangedAsync('lastTimeUpdated', { val: Date.now(), ack: true });
    }

    /**
     * Subscribes to new logs coming in from all adapters
     * See: https://github.com/ioBroker/ioBroker.js-controller/blob/master/doc/LOGGING.md
     */
    private async subscribeToAdapterLogs(): Promise<void> {
        this.on('log', obj => {
            const logObject = this.prepareNewLogObject(obj);
            if (logObject.message !== '') {
                for (const filterName of this.activeFilters) {
                    this.addNewLog(filterName, logObject);
                }
            }
        });
        await this.requireLog?.(true);
    }

    /**
     * Writes the collected logs of a filter into the JSON states
     *
     * @param filterName - name of the filter
     * @param targets - which states have to be updated
     */
    private async updateJsonStates(filterName: string, targets: UpdateTargets): Promise<void> {
        try {
            const logs = [...this.allLogs[filterName]]; // copy, as reverse() changes the original array
            const mostRecentLogTime = logs.length ? logs[0].ts : 0;
            if (!this.config.sortDescending) {
                logs.reverse();
            }

            // Only the tables which have this filter selected
            const paths = targets.tableNum
                .filter(tableNum => this.tableFilters[tableNum] === filterName)
                .map(tableNum => `visualization.table${tableNum}`);

            if (targets.updateFilters && logs.length) {
                paths.push(`filters.${filterName}`);
            }
            for (const path of paths) {
                await this.writeJsonStates(path, JSON.stringify(logs), logs.length, mostRecentLogTime);
            }
        } catch (error) {
            this.log.warn(`Error at [updateJsonStates]: ${error.message}`);
        }
    }

    private async writeJsonStates(path: string, json: string, count: number, mostRecentLogTime: number): Promise<void> {
        await this.setStateChangedAsync(`${path}.json`, { val: json, ack: true });
        await this.setStateChangedAsync(`${path}.jsonCount`, { val: count, ack: true });
        await this.setStateChangedAsync(`${path}.mostRecentLogTime`, { val: mostRecentLogTime, ack: true });
    }

    /**
     * Adds a new log line to `allLogs`, if it passes all checks of the filter
     *
     * @param filterName - name of the filter
     * @param logObject - the prepared log line
     */
    private addNewLog(filterName: string, logObject: LogObject): void {
        const rule = this.config.parserRules.find(r => r.name === filterName);
        if (!rule?.active || !this.isLogWanted(rule, logObject)) {
            return;
        }

        const newLog: LogObject = { ...logObject }; // the same object is used for all filters

        // Clean: remove string portions from log message
        for (const item of this.getRegexList(filterName, 'Clean', rule.clean, true)) {
            newLog.message = newLog.message.replace(item, '');
        }

        // Remove adapter instance from log message, like: 'test.0 adapter disabled' -> 'adapter disabled'
        if (newLog.message.startsWith(newLog.from)) {
            newLog.message = newLog.message.substring(newLog.from.length + 1);
        }

        newLog.date = this.getDateString(newLog.ts);

        // Support individual items in column provided through log
        // Syntax: 'This is a log message ##{"message":"Individual msg", "from":"other source"}##'
        const individual = newLog.message.match(/##(\{\s?".*"\s?\})##/);
        if (individual) {
            try {
                const replacer = JSON.parse(individual[1]) as Partial<LogObject>;
                newLog.date = replacer.date ?? newLog.date;
                newLog.severity = replacer.severity ?? newLog.severity;
                newLog.from = replacer.from ?? newLog.from;
                newLog.message = replacer.message ?? newLog.message;
            } catch (error) {
                this.log.debug(`Filter ${filterName}: message is used as it is, no valid JSON: ${error.message}`);
            }
        }

        const maxLength = parseInt(String(rule.maxLength), 10);
        if (maxLength > 3) {
            newLog.message = newLog.message.substring(0, maxLength);
        }

        if (rule.merge) {
            this.mergeWithFormerLog(filterName, newLog);
        }

        this.allLogs[filterName].unshift(this.toJsonEntry(newLog));
        this.allLogs[filterName] = this.allLogs[filterName].slice(0, this.config.maxLogs); // limit number of items
    }

    /**
     * Checks a log line against severity, whitelists and blacklist of a rule
     *
     * @param rule - the parser rule
     * @param logObject - the prepared log line
     */
    private isLogWanted(rule: ParserRule, logObject: LogObject): boolean {
        const whitelistAnd = this.getRegexList(rule.name, 'Whitelist AND', rule.whitelistAnd);
        const whitelistOr = this.getRegexList(rule.name, 'Whitelist OR', rule.whitelistOr);
        const blacklist = this.getRegexList(rule.name, 'Blacklist', rule.blacklist);

        return (
            rule[logObject.severity as Severity] &&
            (isWildcard(whitelistAnd) || stringMatchesList(logObject.message, whitelistAnd, true)) &&
            (isWildcard(whitelistOr) || stringMatchesList(logObject.message, whitelistOr, false)) &&
            !stringMatchesList(logObject.message, blacklist, false)
        );
    }

    private getRegexList(filterName: string, optionTitle: string, input: string, addGlobal = false): RegExp[] {
        const { list, errors } = stringConfigListToArray(input, addGlobal);
        for (const error of errors) {
            this.log.warn(`Filter "${filterName}", option "${optionTitle}":${error}`);
            this.log.warn(`Therefore, regex in filter "${filterName}", option "${optionTitle}" will be ignored.`);
        }
        return list;
    }

    /**
     * Removes the former log line with the same message and adds the number of entries to the new one
     *
     * @param filterName - name of the filter
     * @param newLog - the new log line, its message is changed
     */
    private mergeWithFormerLog(filterName: string, newLog: LogObject): void {
        const logs = this.allLogs[filterName];
        const position = logs.findIndex(item => item.message.includes(newLog.message));
        if (position === -1) {
            return;
        }
        const formerNumber = getMergeNumber(logs[position].message, this.config.txtMerge);
        // Without a number there was one line before, so together with the new one there are 2
        const mergeNumber = formerNumber === -1 ? 2 : formerNumber + 1;
        newLog.message = this.config.txtMerge.replace('#', String(mergeNumber)) + newLog.message;
        logs.splice(position, 1);
    }

    /**
     * Builds the JSON entry with the keys in the order of the settings and adds the CSS classes
     *
     * @param newLog - the log line
     */
    private toJsonEntry(newLog: LogObject): JsonLogEntry {
        const entry: Record<string, any> = {};
        for (const key of this.jsonKeys) {
            entry[key] = newLog[key as keyof LogObject];
        }
        entry.ts = newLog.ts; // always the last key, which will also end up in the last column of the table

        if (this.config.cssDate) {
            entry.date = this.addCss(newLog.date, newLog.severity, 'logDate');
        }
        if (this.config.cssSeverity) {
            entry.severity = this.addCss(newLog.severity, newLog.severity, 'logSeverity');
        }
        if (this.config.cssMessage) {
            entry.message = this.addCss(newLog.message, newLog.severity, 'logMessage');
        }
        if (this.config.cssFrom) {
            entry.from = this.addCss(newLog.from, newLog.severity, 'logFrom');
        }
        return entry as JsonLogEntry;
    }

    /**
     * Wraps a text, like <span class='logWarn logSeverity'>warn</span>
     *
     * @param text - the text
     * @param severity - log level
     * @param cssClass - CSS class of the column
     */
    private addCss(text: string | undefined, severity: string | undefined, cssClass: string): string {
        const level = severity && severity.charAt(0).toUpperCase() + severity.slice(1);
        return `<span class='log${level} ${cssClass}'>${text}</span>`;
    }

    private getDateString(ts: number): string {
        return tsToDateString(ts, this.config.dateFormat, {
            replaceToday: this.config.textReplaceDate,
            txtToday: this.config.txtToday,
            txtYesterday: this.config.txtYesterday,
        });
    }

    /**
     * Prepares a new log line for all filters
     *
     * @param logObject - the log line from js-controller
     * @returns the log line with a cleaned message. The message is empty if the line must be ignored.
     */
    private prepareNewLogObject(logObject: LogObject): LogObject {
        let msg = isLikeEmpty(logObject.message) ? '' : logObject.message;
        msg = msg.replace(/\s+/g, ' '); // Remove multiple white-spaces, tabs and new line from log message

        if (
            logObject.from === this.namespace || // never handle own logs to avoid endless loops
            isLikeEmpty(logObject.from) ||
            !SEVERITIES.includes(logObject.severity) ||
            this.isGloballyBlacklisted(msg, logObject.ts)
        ) {
            msg = '';
        }

        if (msg !== '') {
            if (this.config.removePid) {
                msg = removePid(msg);
            }

            // Remove (COMPACT)
            if (this.config.removeCompact) {
                msg = msg.replace(/(\(COMPACT)\) /, '');
            }

            // Remove 'script.js.Script_Name: '
            if (msg.includes('script.js', 0) && this.config.removeScriptJs) {
                msg = msg.replace(/script\.js\.[^:]*: /, '');
            }

            // Remove 'script.js.Folder.', but keep 'Script_Name: '
            if (this.config.removeOnlyScriptJs) {
                msg = removeScriptPath(msg);
            }
        }

        logObject.message = msg;

        return logObject;
    }

    /**
     * Checks the adapter settings and corrects them if possible
     *
     * @returns false if the adapter cannot work with these settings
     */
    private initializeConfigValues(): boolean {
        this.config.txtToday = this.checkText('txtToday', 'Today');
        this.config.txtYesterday = this.checkText('txtYesterday', 'Yesterday');

        const errors = this.initializeParserRules();

        if (!isLikeEmpty(this.config.jsonColumns)) {
            this.jsonKeys = this.config.jsonColumns.split(',');
        } else {
            this.jsonKeys = ['date', 'severity', 'from', 'message'];
            this.config.jsonColumns = 'date,severity,from,message';
            this.log.warn(
                'No column order in adapter configuration chosen, so we set to "date, severity, from, message"',
            );
        }

        if (isLikeEmpty(this.config.visTables)) {
            this.config.visTables = 0;
            this.log.warn('No VIS view number provided in settings, so set to 0.');
        } else if (this.config.visTables > 50) {
            this.config.visTables = 50;
            this.log.warn('Configuration corrected: More than 50 VIS views is not allowed, so set to 50.');
        } else if (this.config.visTables < 0) {
            this.config.visTables = 0;
            this.log.warn('Configuration corrected: Less than 0 VIS views is not allowed, so set to 0.');
        }

        if (isLikeEmpty(this.config.updateInterval)) {
            this.config.updateInterval = DEFAULT_UPDATE_INTERVAL;
            this.log.warn('No update interval was provided in settings, so set to 20 seconds.');
        } else if (this.config.updateInterval < MIN_UPDATE_INTERVAL) {
            this.config.updateInterval = MIN_UPDATE_INTERVAL;
            this.log.warn(
                `Configuration corrected: Update interval < ${MIN_UPDATE_INTERVAL} seconds is not allowed, so set to ${MIN_UPDATE_INTERVAL} seconds.`,
            );
        }

        if (isLikeEmpty(this.config.maxLogs)) {
            this.config.maxLogs = 100;
            this.log.warn('No maxLogs number was provided in settings, so set to 100.');
        } else if (this.config.maxLogs < 1) {
            this.config.maxLogs = 1;
            this.log.warn('Configuration corrected: maxLogs < 1 is not allowed, so set to 1.');
        } else if (this.config.maxLogs > 500) {
            this.config.maxLogs = 500;
            this.log.warn('Configuration corrected: maxLogs > 500 is not allowed, so set to 500');
        }

        for (const entry of this.config.globalBlacklist || []) {
            if (entry.active && !isLikeEmpty(entry.item)) {
                this.addToGlobalBlacklist(entry);
            }
        }

        if (errors.length) {
            this.log.warn(`${errors.length} configuration error(s): ${errors.join('; ')}`);
            return false;
        }
        return true;
    }

    private addToGlobalBlacklist(entry: BlacklistEntry): void {
        const from = parseTime(entry.timeFrom, 0);
        const to = parseTime(entry.timeTo, 24 * 60 - 1);
        if (from === undefined || to === undefined) {
            // Rather show too many logs than hide them at the wrong time
            this.log.warn(
                `Global blacklist: "${entry.item}" is ignored, as the time "${entry.timeFrom || ''}" - "${entry.timeTo || ''}" is invalid. Use the format hh:mm.`,
            );
            return;
        }
        this.globalBlacklist.push({ expression: convertRegexpString(entry.item), from, to });
    }

    /**
     * Checks a message against the entries of the global blacklist which are valid at the time of the log line
     *
     * @param msg - the log message
     * @param ts - timestamp of the log line
     */
    private isGloballyBlacklisted(msg: string, ts: number): boolean {
        const date = new Date(ts);
        const expressions = this.globalBlacklist
            .filter(entry => isInTimeSpan(date, entry.from, entry.to))
            .map(entry => entry.expression);
        return stringMatchesList(msg, expressions, false);
    }

    private checkText(option: 'txtToday' | 'txtYesterday', defaultText: string): string {
        const text = this.config[option];
        const corrected = isLikeEmpty(text) ? '' : text.replace(FORBIDDEN_CHARS_TEXT, '').trim();
        if (corrected === '') {
            this.log.debug(`Corrected ${option} option and set to "${defaultText}"`);
            return defaultText;
        }
        return corrected;
    }

    /**
     * Fills `activeFilters` from the parser rules
     *
     * @returns configuration errors
     */
    private initializeParserRules(): string[] {
        if (isLikeEmpty(this.config.parserRules)) {
            return ['No filters (parser rules) defined in the adapter configuration.'];
        }
        const activeRules = this.config.parserRules.filter(rule => rule.active);
        if (!activeRules.length) {
            return ['No active filters (parser rules) defined in the adapter configuration.'];
        }

        const errors: string[] = [];
        for (const rule of activeRules) {
            const name = rule.name.replace(FORBIDDEN_CHARS_NAME, '');
            if (name) {
                rule.name = name;
                this.activeFilters.push(name);
                this.allLogs[name] = [];
            } else {
                errors.push('Removed forbidden chars of filter name, and name now results in length = 0.');
            }
            if (rule.scheduleDays) {
                this.log.debug(`Found time for delete ${name} log after ${rule.scheduleDays} day(s).`);
                this.purgeIntervals[name] = rule.scheduleDays;
            }
        }
        return errors;
    }

    /**
     * Creates the needed objects and deletes the ones which are no longer used
     */
    private async syncObjects(): Promise<void> {
        const parents = getParentObjectDefinitions(this.activeFilters, this.config.visTables);
        const states = getStateDefinitions(this.activeFilters, this.config.visTables);
        const usedIds = new Set(states.map(state => `${this.namespace}.${state.id}`));
        const usedParentIds = new Set(parents.map(parent => `${this.namespace}.${parent.id}`));

        for (const { id, type, common } of parents) {
            await this.setObjectNotExistsAsync(id, { type, common, native: {} });
        }

        for (const { _id: id } of await this.getStatesOfAsync()) {
            if (!usedIds.has(id)) {
                this.log.info(`Delete state [${id}], since it is no longer used.`);
                await this.delObjectAsync(id);
            }
        }

        for (const { id, force, common } of states) {
            const obj: ioBroker.SettableStateObject = { type: 'state', common, native: {} };
            if (force) {
                await this.setObjectAsync(id, obj);
            } else {
                await this.setObjectNotExistsAsync(id, obj);
            }
        }

        const adapterObjects = await this.getAdapterObjectsAsync();
        const unusedParents = Object.values(adapterObjects)
            .filter(
                obj =>
                    (obj.type === 'channel' || obj.type === 'folder') &&
                    (obj._id.startsWith(`${this.namespace}.filters`) ||
                        obj._id.startsWith(`${this.namespace}.visualization`)) &&
                    !usedParentIds.has(obj._id),
            )
            .sort((a, b) => b._id.length - a._id.length);

        for (const obj of unusedParents) {
            this.log.info(`Delete object [${obj._id}], since it is no longer used.`);
            await this.delObjectAsync(obj._id);
        }
    }

    /**
     * Numbers of all visualization tables
     */
    private getVisTableNums(): number[] {
        return Array.from({ length: this.config.visTables }, (_, i) => i);
    }

    /**
     * Empties the logs of all filters whose interval has elapsed
     *
     * @param date - the day which has just begun
     */
    private async purgeLogs(date: Date): Promise<void> {
        for (const [filterName, days] of Object.entries(this.purgeIntervals)) {
            if (isPurgeDay(date, days)) {
                this.log.info(`Reached ${days} day(s) to delete ${filterName} log`);
                await this.emptyJson(filterName);
            }
        }
    }

    /**
     * Empties the log of a filter, its states and the visualization tables which show it
     *
     * @param filterName - name of the filter
     */
    private async emptyJson(filterName: string): Promise<void> {
        this.allLogs[filterName] = [];

        await this.writeJsonStates(`filters.${filterName}`, '[]', 0, 0);
        for (const tableNum of this.getVisTableNums()) {
            if (this.tableFilters[tableNum] === filterName) {
                await this.writeJsonStates(`visualization.table${tableNum}`, '[]', 0, 0);
            }
        }
    }

    /**
     * Writes the collected logs of a filter to a text file in the file storage of the instance
     *
     * @param filterName - name of the filter
     * @param fileName - path of the file, an existing file is overwritten
     * @returns true if the file was written
     */
    private async exportLogs(filterName: string, fileName: string): Promise<boolean> {
        const logs = this.allLogs[filterName];
        try {
            await this.writeFileAsync(this.namespace, fileName, logsToText(logs));
            this.log.info(`Filter ${filterName}: ${logs.length} log lines exported to ${this.namespace}/${fileName}`);
            return true;
        } catch (error) {
            this.log.error(`Filter ${filterName}: cannot write ${this.namespace}/${fileName}: ${error.message}`);
            return false;
        }
    }

    /**
     * Is called if a subscribed state changes
     *
     * @param id - state ID
     * @param state - state object
     */
    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (!state?.val || state.ack) {
            return;
        }

        // e.g. logparser.0.filters.WarnAndError.emptyJson or logparser.0.visualization.table1.selection
        const [group, name, command] = id.split('.').slice(-3);

        if (command === 'emptyAllJson') {
            for (const filterName of this.activeFilters) {
                await this.emptyJson(filterName);
            }
            await this.setStateChangedAsync(id, { val: false, ack: true });
        } else if (command === 'forceUpdate') {
            for (const filterName of this.activeFilters) {
                await this.updateJsonStates(filterName, { updateFilters: true, tableNum: this.getVisTableNums() });
            }
            await this.setStateChangedAsync(id, { val: false, ack: true });
            await this.setStateChangedAsync('lastTimeUpdated', { val: Date.now(), ack: true });
        } else if (group === 'filters' && command === 'emptyJson') {
            await this.emptyJson(name);
            await this.setStateChangedAsync(id, { val: false, ack: true });
        } else if (group === 'filters' && command === 'exportTxt') {
            if (this.activeFilters.includes(name) && (await this.exportLogs(name, getFilterFileName(name)))) {
                await this.setStateChangedAsync(id, { val: false, ack: true });
            }
        } else if (group === 'visualization' && command === 'selection') {
            const filterName = String(state.val);
            const tableNum = name.match(/\d+$/);
            if (tableNum && this.activeFilters.includes(filterName)) {
                const number = parseInt(tableNum[0], 10);
                this.tableFilters[number] = filterName;
                await this.updateJsonStates(filterName, { updateFilters: false, tableNum: [number] });
            }
        } else if (group === 'visualization' && command === 'emptyJson') {
            const selection = await this.getStateAsync(`visualization.${name}.selection`);
            const filterName = String(selection?.val);
            if (this.activeFilters.includes(filterName)) {
                await this.emptyJson(filterName);
                await this.setStateChangedAsync(id, { val: false, ack: true });
            }
        } else if (group === 'visualization' && command === 'exportTxt') {
            const selection = await this.getStateAsync(`visualization.${name}.selection`);
            const filterName = String(selection?.val);
            if (!this.activeFilters.includes(filterName)) {
                this.log.warn(`Nothing exported, as no filter is selected in visualization.${name}.selection`);
            } else if (await this.exportLogs(filterName, `visualization/${name}.txt`)) {
                await this.setStateChangedAsync(id, { val: false, ack: true });
            }
        }
    }

    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     *
     * @param callback - callback function
     */
    private onUnload(callback: () => void): void {
        this.unloaded = true;

        try {
            this.clearTimeout(this.timerUpdateStates);
            this.clearTimeout(this.timerMidnight);
            this.log.info('cleaned everything up...');
        } finally {
            callback();
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new LogParser(options);
} else {
    // otherwise start the instance directly
    (() => new LogParser())();
}
