import type { ParentObjectDefinition, StateDefinition } from './types';

function jsonState(id: string, name: string): StateDefinition {
    return { id, force: false, common: { name, type: 'string', read: true, write: false, role: 'json', def: '[]' } };
}

function countState(id: string, name: string): StateDefinition {
    return { id, force: false, common: { name, type: 'number', read: true, write: false, role: 'value', def: 0 } };
}

function timeState(id: string, name: string): StateDefinition {
    return { id, force: false, common: { name, type: 'number', read: true, write: false, role: 'value.time', def: 0 } };
}

function buttonState(id: string, name: string): StateDefinition {
    return {
        id,
        force: false,
        common: { name, type: 'boolean', read: false, write: true, role: 'button', def: false },
    };
}

/**
 * Builds the definitions of all states the adapter needs
 *
 * @param filterNames - names of the active parser rules
 * @param visTables - number of the visualization tables
 */
export function getStateDefinitions(filterNames: string[], visTables: number): StateDefinition[] {
    const states: StateDefinition[] = [];

    for (const name of filterNames) {
        const path = `filters.${name}`;
        states.push(
            {
                id: `${path}.name`,
                force: false,
                common: { name: 'Name', type: 'string', read: true, write: false, role: 'text', def: name },
            },
            jsonState(`${path}.json`, 'JSON'),
            countState(`${path}.jsonCount`, 'Number of log lines in json'),
            buttonState(`${path}.emptyJson`, 'Empty the json state'),
            buttonState(`${path}.exportTxt`, 'Export the log lines to a text file'),
            timeState(`${path}.mostRecentLogTime`, 'Date/time of most recent log (timestamp)'),
        );
    }

    states.push(
        buttonState('emptyAllJson', 'Empty all json states'),
        buttonState('forceUpdate', 'Force updating all states immediately'),
        timeState('lastTimeUpdated', 'Date/time of last update (timestamp)'),
    );

    for (let i = 0; i < visTables; i++) {
        const path = `visualization.table${i}`;
        states.push(
            {
                id: `${path}.selection`,
                force: true, // the list of the filters may have changed
                common: {
                    name: 'Selected log filter',
                    type: 'string',
                    read: false,
                    write: true,
                    role: 'value',
                    states: Object.fromEntries(filterNames.map(name => [name, name])),
                    def: filterNames[0],
                },
            },
            jsonState(`${path}.json`, 'JSON of selection'),
            countState(`${path}.jsonCount`, 'Number of log lines in json of selection'),
            timeState(`${path}.mostRecentLogTime`, 'Date/time of most recent log of selection'),
            buttonState(`${path}.emptyJson`, 'Empty the json state of selection'),
            buttonState(`${path}.exportTxt`, 'Export the log lines of selection to a text file'),
        );
    }

    return states;
}

/**
 * Builds the folder and channel objects that must exist above the states
 *
 * @param filterNames - names of the active parser rules
 * @param visTables - number of the visualization tables
 */
export function getParentObjectDefinitions(filterNames: string[], visTables: number): ParentObjectDefinition[] {
    const parents: ParentObjectDefinition[] = [];

    if (filterNames.length > 0) {
        parents.push({ id: 'filters', type: 'folder', common: { name: 'Filters' } });
        for (const name of filterNames) {
            parents.push({ id: `filters.${name}`, type: 'channel', common: { name } });
        }
    }

    if (visTables > 0) {
        parents.push({ id: 'visualization', type: 'folder', common: { name: 'Visualization' } });
        for (let i = 0; i < visTables; i++) {
            parents.push({ id: `visualization.table${i}`, type: 'channel', common: { name: `table${i}` } });
        }
    }

    return parents;
}
