import { assert } from 'chai';

import type { TabAge } from '../../../src/tab/liveness';
import type { ProtectionContext } from '../../../src/tab/protection';
import {
	RECENCY_GRACE_MS,
	buildProtectionContext,
	protectionReason,
} from '../../../src/tab/protection';

const chrome = require('sinon-chrome/extensions');
declare var global: any;

const MINUTE = 60 * 1000;

function makeTab(partial: Partial<chrome.tabs.Tab> = {}): chrome.tabs.Tab {
	return {
		active: false,
		audible: false,
		highlighted: false,
		incognito: false,
		index: 0,
		pinned: false,
		selected: false,
		windowId: 1,
		groupId: -1,
		url: 'https://example.com/page',
		...partial,
	} as chrome.tabs.Tab;
}

function ageOf(ageMs: number): TabAge {
	return { at: 1700000000000 - ageMs, source: 'browser', ageMs };
}

/** An age past the default grace window, i.e. a stale tab. */
const STALE = ageOf(60 * 60 * 1000);

function ctx(overrides: Partial<ProtectionContext> = {}): ProtectionContext {
	return buildProtectionContext({ now: 1700000000000, ...overrides });
}

describe('protection', () => {
	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	afterEach(() => {
		global.chrome.flush();
	});

	describe('protectionReason', () => {
		it('should allow a stale, unremarkable web tab', () => {
			assert.isNull(protectionReason(makeTab(), STALE, ctx()));
		});

		it('should reject a tab with no url', () => {
			assert.equal(protectionReason(makeTab({ url: undefined }), STALE, ctx()), 'no-url');
			assert.equal(protectionReason(makeTab({ url: '' }), STALE, ctx()), 'no-url');
		});

		it('should reject a chrome:// tab', () => {
			assert.equal(
				protectionReason(makeTab({ url: 'chrome://settings' }), STALE, ctx()),
				'unsupported-scheme',
			);
		});

		it('should reject other non-web schemes', () => {
			const schemes = [
				'chrome-extension://abcdef/page.html',
				'edge://settings',
				'about:blank',
				'file:///C:/tmp/a.html',
				'data:text/html,<p>hi</p>',
				'blob:https://example.com/1234',
				'view-source:https://example.com',
				'devtools://devtools/bundled/inspector.html',
			];

			for (const url of schemes) {
				assert.equal(
					protectionReason(makeTab({ url }), STALE, ctx()),
					'unsupported-scheme',
					url,
				);
			}
		});

		it('should reject an unparseable url', () => {
			assert.equal(
				protectionReason(makeTab({ url: 'not a url' }), STALE, ctx()),
				'unsupported-scheme',
			);
		});

		it('should reject the active tab found via activeTabIds', () => {
			const context = ctx({ activeTabIds: new Set([42]) });

			assert.equal(protectionReason(makeTab({ id: 42 }), STALE, context), 'active');
		});

		it('should reject the active tab found via tab.active', () => {
			assert.equal(protectionReason(makeTab({ id: 7, active: true }), STALE, ctx()), 'active');
		});

		it('should reject a pinned tab', () => {
			assert.equal(protectionReason(makeTab({ pinned: true }), STALE, ctx()), 'pinned');
		});

		it('should reject an audible tab', () => {
			assert.equal(protectionReason(makeTab({ audible: true }), STALE, ctx()), 'audible');
		});

		it('should reject a tab the user grouped themselves', () => {
			const context = ctx({ managedGroupIds: new Set([7]) });

			assert.equal(protectionReason(makeTab({ groupId: 4 }), STALE, context), 'user-group');
		});

		it('should allow a tab in a managed group', () => {
			const context = ctx({ managedGroupIds: new Set([7]) });

			assert.isNull(protectionReason(makeTab({ groupId: 7 }), STALE, context));
		});

		it('should treat groupId 0 as a real group', () => {
			assert.equal(
				protectionReason(makeTab({ groupId: 0 }), STALE, ctx({ managedGroupIds: new Set([7]) })),
				'user-group',
			);
			assert.isNull(
				protectionReason(makeTab({ groupId: 0 }), STALE, ctx({ managedGroupIds: new Set([0]) })),
			);
		});

		it('should allow an ungrouped tab', () => {
			const context = ctx({ managedGroupIds: new Set([7]) });

			assert.isNull(protectionReason(makeTab({ groupId: -1 }), STALE, context));
			assert.isNull(protectionReason(makeTab({ groupId: undefined }), STALE, context));
		});

		it('should reject an exempt url', () => {
			const context = ctx({ exempt: (url) => url === 'https://example.com/page' });

			assert.equal(protectionReason(makeTab(), STALE, context), 'exempt');
		});

		it('should not exempt another url', () => {
			const context = ctx({ exempt: (url) => url === 'https://other.com/' });

			assert.isNull(protectionReason(makeTab(), STALE, context));
		});

		it('should treat a throwing exempt matcher as exempt', () => {
			const context = ctx({
				exempt: () => {
					throw new Error('boom');
				},
			});

			assert.doesNotThrow(() => protectionReason(makeTab(), STALE, context));
			assert.equal(protectionReason(makeTab(), STALE, context), 'exempt');
		});

		it('should reject a recently used tab', () => {
			assert.equal(protectionReason(makeTab(), ageOf(5 * MINUTE), ctx()), 'recently-used');
		});

		it('should treat exactly graceMs of age as stale', () => {
			const context = ctx({ graceMs: 1000 });

			assert.equal(protectionReason(makeTab(), ageOf(999), context), 'recently-used');
			assert.isNull(protectionReason(makeTab(), ageOf(1000), context));
		});

		it('should apply the checks in the documented order', () => {
			// scheme problems win over every other signal
			assert.equal(
				protectionReason(
					makeTab({ url: 'chrome://settings', pinned: true, active: true }),
					STALE,
					ctx(),
				),
				'unsupported-scheme',
			);
			// active wins over pinned, group and exemption
			assert.equal(
				protectionReason(
					makeTab({ id: 1, active: true, pinned: true, groupId: 4 }),
					STALE,
					ctx({ managedGroupIds: new Set([7]), exempt: () => true }),
				),
				'active',
			);
			// a foreign group wins over an exemption
			assert.equal(
				protectionReason(
					makeTab({ groupId: 4 }),
					STALE,
					ctx({ managedGroupIds: new Set([7]), exempt: () => true }),
				),
				'user-group',
			);
			// an exemption wins over recency
			assert.equal(
				protectionReason(makeTab(), ageOf(1), ctx({ exempt: () => true })),
				'exempt',
			);
		});
	});

	describe('buildProtectionContext', () => {
		it('should default to the recency grace window', () => {
			assert.equal(buildProtectionContext().graceMs, RECENCY_GRACE_MS);
			assert.equal(RECENCY_GRACE_MS, 15 * 60 * 1000);
		});

		it('should default to empty sets, no exemptions and the real clock', () => {
			const context = buildProtectionContext();

			assert.instanceOf(context.managedGroupIds, Set);
			assert.instanceOf(context.activeTabIds, Set);
			assert.equal(context.managedGroupIds.size, 0);
			assert.equal(context.activeTabIds.size, 0);
			assert.isFalse(context.exempt('https://example.com/'));
			assert.isAbove(context.now, 0);
		});

		it('should keep what the caller passes', () => {
			const exempt = (url: string) => url === 'x';
			const context = buildProtectionContext({
				now: 5,
				graceMs: 7,
				exempt,
				managedGroupIds: new Set([3]),
				activeTabIds: new Set([9]),
			});

			assert.equal(context.now, 5);
			assert.equal(context.graceMs, 7);
			assert.equal(context.exempt, exempt);
			assert.isTrue(context.managedGroupIds.has(3));
			assert.isTrue(context.activeTabIds.has(9));
		});

		it('should treat an unknown age as recent rather than ancient', () => {
			const broken = { at: 1, source: 'browser', ageMs: NaN } as TabAge;

			assert.equal(protectionReason(makeTab(), broken, ctx()), 'recently-used');
		});
	});
});
