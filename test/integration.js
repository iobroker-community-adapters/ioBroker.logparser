const assert = require('node:assert/strict');
const path = require('node:path');
const { tests } = require('@iobroker/testing');

const NAMESPACE = 'logparser.0';

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Export to a text file', getHarness => {
            let harness;

            /** Presses a button and waits until the adapter has confirmed it */
            async function pressButton(id) {
                await harness.states.setStateAsync(id, { val: true, ack: false });
                for (let i = 0; i < 50; i++) {
                    const state = await harness.states.getStateAsync(id);
                    if (state?.ack) {
                        return;
                    }
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                throw new Error(`${id} was not confirmed`);
            }

            function readText(fileName) {
                return new Promise((resolve, reject) => {
                    harness.objects.readFile(NAMESPACE, fileName, null, (err, data) =>
                        err ? reject(err) : resolve(data.toString()),
                    );
                });
            }

            before(async function () {
                this.timeout(60000);
                harness = getHarness();
                const rule = { active: true, whitelistAnd: '', whitelistOr: '', blacklist: '', warn: true, clean: '' };
                await harness.changeAdapterConfig('logparser', {
                    native: {
                        visTables: 1,
                        parserRules: [
                            { ...rule, name: 'Warnings' },
                            { ...rule, name: 'Empty' },
                        ],
                    },
                });
                const ts = new Date(2026, 11, 23, 14, 5, 6, 789).getTime();
                const logs = [
                    { date: '', severity: 'warn', from: 'b.0', message: 'zweite Meldung ä', ts: ts + 1000 },
                    { date: '', severity: 'warn', from: 'a.0', message: 'erste Meldung', ts },
                ];
                await harness.states.setStateAsync(`${NAMESPACE}.filters.Warnings.json`, {
                    val: JSON.stringify(logs),
                    ack: true,
                });
                await harness.startAdapterAndWait();
                // The buttons are subscribed before the first update of the states
                for (let i = 0; !(await harness.states.getStateAsync(`${NAMESPACE}.lastTimeUpdated`))?.val; i++) {
                    assert.ok(i < 200, 'the adapter did not update its states');
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            });

            const expected =
                '2026-12-23 14:05:06.789 - warn: a.0 erste Meldung\n2026-12-23 14:05:07.789 - warn: b.0 zweite Meldung ä\n';

            it('exports a filter', async function () {
                this.timeout(10000);
                await pressButton(`${NAMESPACE}.filters.Warnings.exportTxt`);
                assert.equal(await readText('filters/Warnings.txt'), expected);
            });

            it('exports the selected filter of a visualization table', async function () {
                this.timeout(10000);
                await pressButton(`${NAMESPACE}.visualization.table0.exportTxt`);
                assert.equal(await readText('visualization/table0.txt'), expected);
            });

            it('writes an empty file if there are no logs', async function () {
                this.timeout(10000);
                await pressButton(`${NAMESPACE}.filters.Empty.exportTxt`);
                assert.equal(await readText('filters/Empty.txt'), '');
            });
        });
    },
});
