import { assert } from 'chai';
import sinon from 'sinon';

const chrome = require('sinon-chrome/extensions');
const proxyquire = require('proxyquire').noCallThru();

declare var global: any;

/**
 * The listener is wiring only: it reads settings, builds the dedupe context and
 * hands the tab to the deduplicator. What the context *does* is the
 * deduplicator's job, tested in tests/unit/tabs/tab-deduplicator.test.ts.
 */
describe('tab updated listener', () => {
	let deduplicateTab: sinon.SinonStub;
	let DedupStub: any;
	let managedGroupIds: Set<number>;

	const loadListener = (options: Record<string, any>) => {
		deduplicateTab = sinon.stub().resolves(false);
		DedupStub = sinon.stub();
		DedupStub.prototype.deduplicateTab = deduplicateTab;

		const mod = proxyquire('../../../src/listeners/tab-updated', {
			'~util/storage': { getSyncStorage: async () => options },
			// __esModule marks this as an ESM-shaped stub: without it the
			// transpiled default import unwraps to the whole module object.
			'~tab/deduplicator': { __esModule: true, default: DedupStub },
			'~tab/ledger': { recordTabVisit: async () => {} },
			'~tab/sweep': { findManagedGroupIds: async () => managedGroupIds },
		});

		return mod.createListener(new Set());
	};

	const tab = (over: Record<string, any> = {}) => ({
		id: 1,
		url: 'https://example.com/a',
		title: 'a',
		windowId: 1,
		index: 0,
		groupId: -1,
		active: true,
		pinned: false,
		audible: false,
		status: 'complete',
		...over,
	});

	const baseOptions = {
		'auto-deduplicate': true,
		'auto-deduplicate-close': true,
		'deduplicate-across-containers': true,
		'dedupe-exempt-pages': ['youtube.com'],
		'auto-group-name': '🕒 old tabs',
		'skip-exempt-pages': false,
	};

	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	beforeEach(() => {
		global.chrome = chrome;
		managedGroupIds = new Set([3]);
		chrome.tabs.query.resolves([]);
	});

	afterEach(() => {
		global.chrome.flush();
	});

	it('hands the deduplicator an exemption matcher and the sweep group ids', async () => {
		const listener = loadListener(baseOptions);

		await listener(1, { status: 'complete' }, tab());

		assert.equal(DedupStub.callCount, 1);
		const context = DedupStub.getCall(0).args[4];

		assert(context, 'the deduplicator must receive a dedupe context');
		assert.equal(context.isExempt('https://www.youtube.com/watch?v=1'), true);
		assert.equal(context.isExempt('https://example.com/a'), false);
		assert.deepEqual([...context.managedGroupIds], [3]);
	});

	it('does not treat a site as exempt when the list is empty', async () => {
		const listener = loadListener({ ...baseOptions, 'dedupe-exempt-pages': [] });

		await listener(1, { status: 'complete' }, tab({ url: 'https://www.youtube.com/watch?v=1' }));

		const context = DedupStub.getCall(0).args[4];
		assert.equal(context.isExempt('https://www.youtube.com/watch?v=1'), false);
	});

	it('does not construct a deduplicator when deduplication is off', async () => {
		const listener = loadListener({ ...baseOptions, 'auto-deduplicate': false });

		await listener(1, { status: 'complete' }, tab());

		assert(DedupStub.notCalled);
	});

	it('ignores an event that neither navigated nor finished loading', async () => {
		const listener = loadListener(baseOptions);

		await listener(1, {}, tab({ status: 'loading' }));

		assert(DedupStub.notCalled);
	});

	it('passes the close and container settings through', async () => {
		const listener = loadListener({
			...baseOptions,
			'auto-deduplicate-close': false,
			'deduplicate-across-containers': false,
		});

		await listener(1, { status: 'complete' }, tab());

		const args = DedupStub.getCall(0).args;
		assert.equal(args[2], false);
		assert.equal(args[3], false);
	});
});
