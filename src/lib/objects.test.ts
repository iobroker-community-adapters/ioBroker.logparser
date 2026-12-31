import assert from 'node:assert/strict';
import { getParentObjectDefinitions, getStateDefinitions } from './objects';

describe('getStateDefinitions', () => {
    // Users and visualizations depend on these IDs, so they must never change
    it('creates the states of filters, tables and the common ones', () => {
        assert.deepEqual(
            getStateDefinitions(['Info'], 1).map(state => state.id),
            [
                'filters.Info.name',
                'filters.Info.json',
                'filters.Info.jsonCount',
                'filters.Info.emptyJson',
                'filters.Info.exportTxt',
                'filters.Info.mostRecentLogTime',
                'emptyAllJson',
                'forceUpdate',
                'lastTimeUpdated',
                'visualization.table0.selection',
                'visualization.table0.json',
                'visualization.table0.jsonCount',
                'visualization.table0.mostRecentLogTime',
                'visualization.table0.emptyJson',
                'visualization.table0.exportTxt',
            ],
        );
    });
    it('offers all filters in the selection and always rewrites it', () => {
        const selection = getStateDefinitions(['Info', 'Warn'], 2).find(
            state => state.id === 'visualization.table1.selection',
        );
        assert.equal(selection?.force, true);
        assert.deepEqual(selection?.common.states, { Info: 'Info', Warn: 'Warn' });
        assert.equal(selection?.common.def, 'Info');
    });
    it('creates no tables if there are none', () => {
        assert.equal(
            getStateDefinitions(['Info'], 0).some(state => state.id.startsWith('visualization')),
            false,
        );
    });
});

describe('getParentObjectDefinitions', () => {
    it('creates the folders and channels of filters and tables', () => {
        assert.deepEqual(getParentObjectDefinitions(['Info', 'Warn'], 1), [
            { id: 'filters', type: 'folder', common: { name: 'Filters' } },
            { id: 'filters.Info', type: 'channel', common: { name: 'Info' } },
            { id: 'filters.Warn', type: 'channel', common: { name: 'Warn' } },
            { id: 'visualization', type: 'folder', common: { name: 'Visualization' } },
            { id: 'visualization.table0', type: 'channel', common: { name: 'table0' } },
        ]);
    });
    it('creates no parents if there are no filters and no tables', () => {
        assert.deepEqual(getParentObjectDefinitions([], 0), []);
    });
});
