import { assert } from 'chai';
import sinon from 'sinon';

import {
	LEDGER_MAX_ENTRIES,
	LEDGER_STORAGE_KEY,
	clearLedger,
	flushLedgerForTests,
	getLedger,
	getLedgerEntry,
	recordTabVisit,
	recordTabVisits,
	resetLedgerForTests,
	rollLedger,
} from '../../../src/tab/ledger';

const chrome = require('sinon-chrome/extensions');
declare var global: any;

describe('tab ledger', () => {
	let store: Record<string, any>;
	let getStub: any;
	let setStub: any;

	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	beforeEach(() => {
		resetLedgerForTests();
		store = {};
		getStub = sinon.stub().callsFake(async (key: string) => ({ [key]: store[key] }));
		setStub = sinon.stub().callsFake(async (items: Record<string, any>) => {
			Object.assign(store, items);
		});
		global.chrome.storage.session = { get: getStub, set: setStub };
	});

	afterEach(() => {
		resetLedgerForTests();
		global.chrome.flush();
	});

	function storedTabs(): Record<string, { at: number; url?: string }> {
		return (store[LEDGER_STORAGE_KEY] || {}).tabs || {};
	}

	it('should record a visit by tab id', async () => {
		await recordTabVisit({ id: 11, url: 'https://example.com/a', lastAccessed: 1000 });
		await flushLedgerForTests();

		assert.deepEqual(storedTabs(), { '11': { at: 1000, url: 'https://example.com/a' } });
		assert.equal(await getLedgerEntry(11), 1000);
	});

	it('should keep two tabs on the same url independent', async () => {
		await recordTabVisits([
			{ id: 1, url: 'https://example.com/same', lastAccessed: 1000 },
			{ id: 2, url: 'https://example.com/same', lastAccessed: 2000 },
		]);
		await flushLedgerForTests();

		assert.equal(await getLedgerEntry(1), 1000);
		assert.equal(await getLedgerEntry(2), 2000);
		assert.deepEqual(Object.keys(await getLedger()).sort(), ['1', '2']);

		// recording tab 2 again must not disturb tab 1
		await recordTabVisit({ id: 2, url: 'https://example.com/same', lastAccessed: 3000 });
		await flushLedgerForTests();

		assert.equal(await getLedgerEntry(1), 1000);
		assert.equal(await getLedgerEntry(2), 3000);
	});

	it('should not overwrite a newer timestamp with an older one', async () => {
		await recordTabVisit({ id: 5, url: 'https://example.com/', lastAccessed: 5000 });
		await flushLedgerForTests();
		await recordTabVisit({ id: 5, url: 'https://example.com/', lastAccessed: 1000 });
		await flushLedgerForTests();

		assert.equal(await getLedgerEntry(5), 5000);
	});

	it('should not overwrite a newer timestamp within one buffered batch', async () => {
		await recordTabVisits([
			{ id: 6, url: 'https://example.com/', lastAccessed: 9000 },
			{ id: 6, url: 'https://example.com/', lastAccessed: 2000 },
		]);
		await flushLedgerForTests();

		assert.equal(await getLedgerEntry(6), 9000);
	});

	it('should record visits that have not been flushed yet', async () => {
		await recordTabVisit({ id: 8, url: 'https://example.com/', lastAccessed: 1234 });

		// read-your-writes without waiting for the debounce
		assert.equal(await getLedgerEntry(8), 1234);
		assert.equal((await getLedger())['8'].at, 1234);
	});

	it('should fall back to now when lastAccessed is missing', async () => {
		const before = Date.now();
		await recordTabVisit({ id: 9, url: 'https://example.com/' });
		await flushLedgerForTests();
		const at = await getLedgerEntry(9);

		assert.isDefined(at);
		assert.isAtLeast(at as number, before);
		assert.isAtMost(at as number, Date.now());
	});

	it('should ignore tabs without an id', async () => {
		await recordTabVisit({ url: 'https://example.com/' });
		await flushLedgerForTests();

		assert.deepEqual(await getLedger(), {});
	});

	it('should return undefined for an unknown or missing tab id', async () => {
		await recordTabVisit({ id: 1, url: 'https://example.com/', lastAccessed: 1000 });
		await flushLedgerForTests();

		assert.isUndefined(await getLedgerEntry(404));
		assert.isUndefined(await getLedgerEntry(undefined));
	});

	it('should drop ids that are no longer open when rolling', async () => {
		await recordTabVisits([
			{ id: 1, url: 'https://a.com/', lastAccessed: 1000 },
			{ id: 2, url: 'https://b.com/', lastAccessed: 2000 },
			{ id: 3, url: 'https://c.com/', lastAccessed: 3000 },
		]);
		await flushLedgerForTests();
		await rollLedger(new Set([1, 3]));

		assert.deepEqual(Object.keys(await getLedger()).sort(), ['1', '3']);
		assert.isUndefined(await getLedgerEntry(2));
		assert.equal(await getLedgerEntry(1), 1000);
		assert.equal(await getLedgerEntry(3), 3000);
	});

	it('should keep a just-recorded visit that is still open when rolling', async () => {
		await recordTabVisit({ id: 4, url: 'https://d.com/', lastAccessed: 4000 });
		await rollLedger(new Set([4]));

		assert.equal(await getLedgerEntry(4), 4000);
	});

	it('should clear everything', async () => {
		await recordTabVisit({ id: 1, url: 'https://a.com/', lastAccessed: 1000 });
		await flushLedgerForTests();
		await clearLedger();

		assert.deepEqual(await getLedger(), {});
		assert.isUndefined(await getLedgerEntry(1));
		assert.deepEqual(storedTabs(), {});
	});

	it('should write once per debounce window', async () => {
		await recordTabVisits([
			{ id: 1, url: 'https://a.com/', lastAccessed: 1000 },
			{ id: 2, url: 'https://b.com/', lastAccessed: 2000 },
		]);
		await recordTabVisit({ id: 3, url: 'https://c.com/', lastAccessed: 3000 });
		await flushLedgerForTests();

		assert.equal(setStub.callCount, 1);
		assert.deepEqual(Object.keys(storedTabs()).sort(), ['1', '2', '3']);
	});

	it(`should cap the ledger at ${LEDGER_MAX_ENTRIES} entries, dropping the oldest`, async () => {
		const total = LEDGER_MAX_ENTRIES + 10;
		const tabs = [];
		for (let id = 1; id <= total; id++) {
			tabs.push({ id, url: `https://example.com/${id}`, lastAccessed: 1000 + id });
		}
		await recordTabVisits(tabs);
		await flushLedgerForTests();

		const ledger = await getLedger();
		assert.equal(Object.keys(ledger).length, LEDGER_MAX_ENTRIES);
		assert.isUndefined(ledger['1']);
		assert.isUndefined(ledger['10']);
		assert.isDefined(ledger['11']);
		assert.isDefined(ledger[String(total)]);
	});

	it('should not throw when chrome.storage rejects', async () => {
		global.chrome.storage.session = {
			get: async () => {
				throw new Error('get failed');
			},
			set: async () => {
				throw new Error('set failed');
			},
		};

		await recordTabVisit({ id: 1, url: 'https://a.com/', lastAccessed: 1000 });
		await flushLedgerForTests();
		assert.deepEqual(await getLedger(), {});
		assert.isUndefined(await getLedgerEntry(1));
		await rollLedger(new Set([1]));
		await clearLedger();
	});

	it('should not throw when chrome.storage.session is missing', async () => {
		delete global.chrome.storage.session;
		global.chrome.storage.local.get = undefined;
		global.chrome.storage.local.set = undefined;

		await recordTabVisit({ id: 1, url: 'https://a.com/', lastAccessed: 1000 });
		await flushLedgerForTests();
		assert.deepEqual(await getLedger(), {});
		assert.isUndefined(await getLedgerEntry(1));
	});

	it('should ignore a corrupt stored value', async () => {
		store[LEDGER_STORAGE_KEY] = { v: 1, tabs: { nope: 'garbage', '2': { at: 'x' } } };
		assert.deepEqual(await getLedger(), {});

		store[LEDGER_STORAGE_KEY] = 'not even an object';
		assert.deepEqual(await getLedger(), {});
	});
});
