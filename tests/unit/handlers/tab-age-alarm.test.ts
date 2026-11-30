import { assert } from 'chai';
import sinon from 'sinon';

import { createListener } from '../../../src/listeners/tab-age-alarm';
import { TAB_AGE_ALARM_NAME } from '../../../src/constants';

const chrome = require('sinon-chrome/extensions');

declare var global: any;

describe('tab age alarm listener', () => {
	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	beforeEach(() => {
		global.chrome = chrome;
		chrome.storage.sync.get.resolves({});
	});

	afterEach(() => {
		global.chrome.flush();
	});

	it('ignores alarms that are not the tab age alarm', async () => {
		await createListener()({ name: 'some-other-alarm' } as chrome.alarms.Alarm);

		sinon.assert.notCalled(chrome.storage.sync.get);
	});

	it('runs an age check for the tab age alarm', async () => {
		await createListener()({ name: TAB_AGE_ALARM_NAME } as chrome.alarms.Alarm);

		sinon.assert.called(chrome.storage.sync.get);
	});

	it('does not throw when the sweep cannot read its settings', async () => {
		chrome.storage.sync.get.rejects(new Error('storage is unavailable'));

		await createListener()({ name: TAB_AGE_ALARM_NAME } as chrome.alarms.Alarm);
	});

	it('ignores a missing alarm object', async () => {
		await createListener()(undefined);

		sinon.assert.notCalled(chrome.storage.sync.get);
	});

	it('exposes the alarm name it reacts to', () => {
		assert.equal(TAB_AGE_ALARM_NAME, 'check-tab-age');
	});
});
