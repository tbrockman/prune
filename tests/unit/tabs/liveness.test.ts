import { assert } from 'chai';

import { formatAge, isWebUrl, parseUrl, resolveTabAge } from '../../../src/tab/liveness';

const chrome = require('sinon-chrome/extensions');
declare var global: any;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('liveness', () => {
	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	afterEach(() => {
		global.chrome.flush();
	});

	describe('resolveTabAge', () => {
		const now = 1700000000000;

		it('should prefer the browser timestamp over the ledger', () => {
			const browserAt = now - 3 * DAY;
			const ledgerAt = now - HOUR;
			const age = resolveTabAge({ lastAccessed: browserAt }, ledgerAt, now);

			assert.equal(age.source, 'browser');
			assert.equal(age.at, browserAt);
			assert.equal(age.ageMs, 3 * DAY);
		});

		it('should fall back to the ledger when lastAccessed is undefined', () => {
			const ledgerAt = now - 5 * HOUR;
			const age = resolveTabAge({}, ledgerAt, now);

			assert.equal(age.source, 'ledger');
			assert.equal(age.at, ledgerAt);
			assert.equal(age.ageMs, 5 * HOUR);
		});

		it('should fall back to the ledger when the tab is undefined', () => {
			const age = resolveTabAge(undefined, now - MINUTE, now);

			assert.equal(age.source, 'ledger');
			assert.equal(age.ageMs, MINUTE);
		});

		it('should treat lastAccessed 0 as unknown and use the ledger', () => {
			const age = resolveTabAge({ lastAccessed: 0 }, now - 2 * HOUR, now);

			assert.equal(age.source, 'ledger');
			assert.equal(age.at, now - 2 * HOUR);
		});

		it('should report a brand new tab for lastAccessed 0 with no ledger entry', () => {
			const age = resolveTabAge({ lastAccessed: 0 }, undefined, now);

			assert.equal(age.source, 'first-seen');
			assert.equal(age.at, now);
			assert.equal(age.ageMs, 0);
		});

		it('should report a brand new tab for a negative lastAccessed', () => {
			const age = resolveTabAge({ lastAccessed: -12345 }, undefined, now);

			assert.equal(age.source, 'first-seen');
			assert.equal(age.at, now);
			assert.equal(age.ageMs, 0);
		});

		it('should report a brand new tab for a NaN lastAccessed', () => {
			const age = resolveTabAge({ lastAccessed: NaN }, undefined, now);

			assert.equal(age.source, 'first-seen');
			assert.equal(age.at, now);
			assert.equal(age.ageMs, 0);
		});

		it('should report a brand new tab when lastAccessed is missing entirely', () => {
			const age = resolveTabAge({}, undefined, now);

			assert.equal(age.source, 'first-seen');
			assert.equal(age.at, now);
			assert.equal(age.ageMs, 0);
		});

		it('should ignore an unusable ledger timestamp', () => {
			assert.equal(resolveTabAge({}, 0, now).source, 'first-seen');
			assert.equal(resolveTabAge({}, -1, now).source, 'first-seen');
			assert.equal(resolveTabAge({}, NaN, now).source, 'first-seen');
		});

		it('should never report a negative age when the clock moved backwards', () => {
			const at = now + 10 * MINUTE;
			const age = resolveTabAge({ lastAccessed: at }, undefined, now);

			assert.equal(age.at, at);
			assert.equal(age.source, 'browser');
			assert.equal(age.ageMs, 0);
		});

		it('should clamp a backwards ledger age to zero as well', () => {
			const age = resolveTabAge({}, now + 1000, now);

			assert.equal(age.at, now + 1000);
			assert.equal(age.ageMs, 0);
		});

		it('should coerce a non-finite now to the real clock', () => {
			const at = 1600000000000;
			const age = resolveTabAge({ lastAccessed: at }, undefined, NaN);

			assert.equal(age.at, at);
			assert.isTrue(Number.isFinite(age.at));
			assert.isTrue(Number.isFinite(age.ageMs));
			assert.isAtLeast(age.ageMs, 0);
			assert.isAbove(age.ageMs, 0);
		});

		it('should expose a finite positive at and a zero age for first-seen', () => {
			const age = resolveTabAge(undefined, undefined, now);

			assert.isTrue(Number.isFinite(age.at));
			assert.isAbove(age.at, 0);
			assert.equal(age.ageMs, 0);
		});
	});

	describe('isWebUrl', () => {
		it('should accept http and https', () => {
			assert.isTrue(isWebUrl('http://example.com'));
			assert.isTrue(isWebUrl('https://example.com/a/b?c=d#e'));
			assert.isTrue(isWebUrl('HTTPS://EXAMPLE.COM'));
		});

		it('should reject chrome:// urls', () => {
			assert.isFalse(isWebUrl('chrome://extensions'));
			assert.isFalse(isWebUrl('chrome-extension://abcdef/page.html'));
		});

		it('should reject other browser schemes', () => {
			assert.isFalse(isWebUrl('edge://settings'));
			assert.isFalse(isWebUrl('devtools://devtools/bundled/inspector.html'));
			assert.isFalse(isWebUrl('about:blank'));
			assert.isFalse(isWebUrl('file:///C:/tmp/a.html'));
			assert.isFalse(isWebUrl('data:text/html,<p>hi</p>'));
			assert.isFalse(isWebUrl('blob:https://example.com/1234'));
			assert.isFalse(isWebUrl('view-source:https://example.com'));
		});

		it('should reject missing and unparseable urls', () => {
			assert.isFalse(isWebUrl(undefined));
			assert.isFalse(isWebUrl(''));
			assert.isFalse(isWebUrl('not a url'));
			assert.isFalse(isWebUrl('example.com'));
		});
	});

	describe('parseUrl', () => {
		it('should parse a web url', () => {
			const url = parseUrl('https://example.com/path');

			assert.isNotNull(url);
			assert.equal(url.protocol, 'https:');
			assert.equal(url.hostname, 'example.com');
		});

		it('should return null for missing input', () => {
			assert.isNull(parseUrl(undefined));
			assert.isNull(parseUrl(''));
		});

		it('should not throw on garbage', () => {
			assert.doesNotThrow(() => parseUrl('%%% not a url %%%'));
			assert.doesNotThrow(() => parseUrl('https://'));
			assert.doesNotThrow(() => parseUrl('://'));
			assert.isNull(parseUrl('%%% not a url %%%'));
		});
	});

	describe('formatAge', () => {
		it('should say "just now" under a minute', () => {
			assert.equal(formatAge(0), 'just now');
			assert.equal(formatAge(30 * 1000), 'just now');
			assert.equal(formatAge(MINUTE - 1), 'just now');
		});

		it('should say "just now" for a negative or unusable age', () => {
			assert.equal(formatAge(-5 * MINUTE), 'just now');
			assert.equal(formatAge(NaN), 'just now');
		});

		it('should format minutes', () => {
			assert.equal(formatAge(MINUTE), '1m');
			assert.equal(formatAge(12 * MINUTE), '12m');
			assert.equal(formatAge(HOUR - 1), '59m');
		});

		it('should format hours', () => {
			assert.equal(formatAge(HOUR), '1h');
			assert.equal(formatAge(5 * HOUR), '5h');
			assert.equal(formatAge(90 * MINUTE), '1h');
			assert.equal(formatAge(DAY - 1), '23h');
		});

		it('should format days', () => {
			assert.equal(formatAge(DAY), '1d');
			assert.equal(formatAge(3 * DAY), '3d');
			assert.equal(formatAge(400 * DAY), '400d');
		});
	});
});
