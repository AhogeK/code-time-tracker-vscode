import './settings.css';
import {
	DEFAULT_SETTINGS,
	STATUS_BAR_PERIODS,
	type ExtensionSettings,
	type StatusBarPeriod,
} from '../common/settings';
import {
	INVALID_SERVER_URL_MESSAGE,
	PASTE_API_KEY_FIRST_MESSAGE,
	validateSettingsDraft,
} from '../ui/settings-actions';
import {
	parseSettingsExtensionMessage,
	type SettingsAction,
	type SettingsExtensionMessage,
	type SettingsStatePayload,
} from './settings-protocol';
import {
	SETTINGS_LABELS,
	TransientStatusTimer,
	buildDevicePill,
	buildPeriodOptions,
	buildSyncStatusRow,
	formatApiKeyStatus,
	formatResultText,
	reconcilePersistedSyncEnabled,
	shouldPopulateForm,
	type StatusTimerScheduler,
} from './settings-render-model';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscodeApi = acquireVsCodeApi();

const ID_PREFIX = 'ctt-settings';
const SERVER_URL_ID = `${ID_PREFIX}-server-url`;
const SYNC_ENABLED_ID = `${ID_PREFIX}-sync-enabled`;
const API_KEY_INPUT_ID = `${ID_PREFIX}-api-key`;
const SYNC_INTERVAL_ID = `${ID_PREFIX}-sync-interval`;
const IDLE_THRESHOLD_ID = `${ID_PREFIX}-idle-threshold`;
const PERIOD_ID = `${ID_PREFIX}-period`;
const PROJECT_ONLY_ID = `${ID_PREFIX}-project-only`;
const TEST_RESULT_ID = `${ID_PREFIX}-test-result`;
const ACTION_RESULT_ID = `${ID_PREFIX}-action-result`;
const SYNC_STATUS_ID = `${ID_PREFIX}-sync-status`;
const API_KEY_STATUS_ID = `${ID_PREFIX}-api-key-status`;
const DEVICE_PILL_ID = `${ID_PREFIX}-device-pill`;

const MAX_API_KEY_INPUT_LENGTH = 512;

const windowTimerScheduler: StatusTimerScheduler = {
	setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
	clearTimeout: (handle) => {
		window.clearTimeout(handle as number);
	},
};

function element<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className !== undefined) {
		node.className = className;
	}
	if (text !== undefined) {
		node.textContent = text;
	}
	return node;
}

function button(label: string, className: string): HTMLButtonElement {
	const node = element('button', className, label);
	node.type = 'button';
	return node;
}

function fieldLabel(text: string, forId: string): HTMLLabelElement {
	const label = element('label', 'field-label', text);
	label.htmlFor = forId;
	return label;
}

function checkbox(container: HTMLElement, id: string, labelText: string): HTMLInputElement {
	const input = element('input');
	input.id = id;
	input.type = 'checkbox';
	const label = element('label', 'checkbox-label', labelText);
	label.htmlFor = id;
	container.append(input, label);
	return input;
}

function textInput(id: string, type: string): HTMLInputElement {
	const input = element('input', 'text-input');
	input.id = id;
	input.type = type;
	input.autocomplete = 'off';
	input.spellcheck = false;
	return input;
}

function numberInput(id: string): HTMLInputElement {
	const input = textInput(id, 'number');
	input.step = '1';
	input.inputMode = 'numeric';
	return input;
}

function readNumberInput(input: HTMLInputElement): number {
	const trimmed = input.value.trim();
	return trimmed.length === 0 ? Number.NaN : Number(trimmed);
}

function readSelectedPeriod(select: HTMLSelectElement): StatusBarPeriod {
	for (const period of STATUS_BAR_PERIODS) {
		if (period === select.value) {
			return period;
		}
	}
	return DEFAULT_SETTINGS.statusBarPeriod;
}

function init(root: HTMLElement): void {
	root.replaceChildren();

	const header = element('header', 'settings-header');
	header.append(element('h1', undefined, SETTINGS_LABELS.title));
	root.append(header);

	const timer = new TransientStatusTimer(windowTimerScheduler);

	// Sync card.
	const syncCard = element('section', 'card');
	syncCard.setAttribute('aria-labelledby', `${ID_PREFIX}-sync-heading`);
	const syncHeading = element('h2', undefined, SETTINGS_LABELS.syncHeading);
	syncHeading.id = `${ID_PREFIX}-sync-heading`;
	syncCard.append(syncHeading);

	const serverField = element('div', 'field');
	const serverInput = textInput(SERVER_URL_ID, 'text');
	serverInput.setAttribute('aria-describedby', TEST_RESULT_ID);
	const testButton = button(SETTINGS_LABELS.testConnectionButton, 'secondary-button');
	const serverRow = element('div', 'row');
	serverRow.append(serverInput, testButton);
	const testResult = element('p', 'inline-result');
	testResult.id = TEST_RESULT_ID;
	testResult.setAttribute('role', 'status');
	testResult.setAttribute('aria-live', 'polite');
	serverField.append(fieldLabel(SETTINGS_LABELS.serverAddress, SERVER_URL_ID), serverRow, testResult);
	syncCard.append(serverField);

	const enableRow = element('div', 'checkbox-row');
	const syncEnabledInput = checkbox(
		enableRow,
		SYNC_ENABLED_ID,
		SETTINGS_LABELS.enableSynchronization,
	);
	syncCard.append(enableRow);

	const apiKeyRow = element('div', 'status-row');
	const apiKeyStatus = element('span', 'api-key-status');
	apiKeyStatus.id = API_KEY_STATUS_ID;
	apiKeyStatus.setAttribute('aria-live', 'polite');
	const devicePill = element('span', 'device-pill');
	devicePill.id = DEVICE_PILL_ID;
	apiKeyRow.append(element('span', 'field-label', SETTINGS_LABELS.apiKey), apiKeyStatus, devicePill);
	syncCard.append(apiKeyRow);

	const getKeyButton = button(SETTINGS_LABELS.getApiKeyButton, 'secondary-button');
	const getKeyRow = element('div', 'row');
	getKeyRow.append(getKeyButton);
	syncCard.append(getKeyRow);

	const apiKeyField = element('div', 'field paste-key-field');
	const apiKeyInput = textInput(API_KEY_INPUT_ID, 'password');
	apiKeyInput.maxLength = MAX_API_KEY_INPUT_LENGTH;
	const keyRow = element('div', 'row');
	const bindButton = button(SETTINGS_LABELS.bindButton, 'secondary-button');
	const unbindButton = button(SETTINGS_LABELS.unbindButton, 'secondary-button');
	keyRow.append(apiKeyInput, bindButton, unbindButton);
	apiKeyField.append(
		fieldLabel(SETTINGS_LABELS.pasteApiKey, API_KEY_INPUT_ID),
		keyRow,
		element('p', 'help-note', SETTINGS_LABELS.helpNote),
	);
	syncCard.append(apiKeyField);

	const intervalField = element('div', 'field');
	const syncIntervalInput = numberInput(SYNC_INTERVAL_ID);
	const syncNowButton = button(SETTINGS_LABELS.syncNowButton, 'secondary-button');
	const intervalRow = element('div', 'row');
	intervalRow.append(syncIntervalInput, syncNowButton);
	intervalField.append(
		fieldLabel(SETTINGS_LABELS.syncInterval, SYNC_INTERVAL_ID),
		intervalRow,
	);
	syncCard.append(intervalField);

	const syncStatusRow = element('p', 'sync-status');
	syncStatusRow.id = SYNC_STATUS_ID;
	syncStatusRow.setAttribute('aria-live', 'polite');
	syncCard.append(syncStatusRow);

	const actionStatus = element('p', 'inline-result');
	actionStatus.id = ACTION_RESULT_ID;
	actionStatus.setAttribute('role', 'status');
	actionStatus.setAttribute('aria-live', 'polite');
	syncCard.append(actionStatus);
	root.append(syncCard);

	// Tracking card.
	const trackingCard = element('section', 'card');
	const trackingHeading = element('h2', undefined, SETTINGS_LABELS.trackingHeading);
	trackingHeading.id = `${ID_PREFIX}-tracking-heading`;
	trackingCard.setAttribute('aria-labelledby', trackingHeading.id);
	trackingCard.append(trackingHeading);
	const idleField = element('div', 'field');
	const idleInput = numberInput(IDLE_THRESHOLD_ID);
	idleField.append(
		fieldLabel(SETTINGS_LABELS.idleThreshold, IDLE_THRESHOLD_ID),
		idleInput,
	);
	trackingCard.append(idleField);
	root.append(trackingCard);

	// Status bar card.
	const statusBarCard = element('section', 'card');
	const statusBarHeading = element('h2', undefined, SETTINGS_LABELS.statusBarHeading);
	statusBarHeading.id = `${ID_PREFIX}-status-bar-heading`;
	statusBarCard.setAttribute('aria-labelledby', statusBarHeading.id);
	statusBarCard.append(statusBarHeading);
	const periodField = element('div', 'field');
	const periodSelect = element('select', 'text-input');
	periodSelect.id = PERIOD_ID;
	for (const option of buildPeriodOptions()) {
		const optionNode = element('option', undefined, option.label);
		optionNode.value = option.value;
		periodSelect.append(optionNode);
	}
	periodField.append(fieldLabel(SETTINGS_LABELS.period, PERIOD_ID), periodSelect);
	statusBarCard.append(periodField);
	const projectOnlyRow = element('div', 'checkbox-row');
	const projectOnlyInput = checkbox(
		projectOnlyRow,
		PROJECT_ONLY_ID,
		SETTINGS_LABELS.currentProjectOnly,
	);
	statusBarCard.append(projectOnlyRow);
	root.append(statusBarCard);

	// Footer.
	const footer = element('footer', 'settings-footer');
	const footerActions = element('div', 'footer-actions');
	const saveButton = button(SETTINGS_LABELS.saveButton, 'primary-button');
	const resetButton = button(SETTINGS_LABELS.resetButton, 'secondary-button');
	const openNativeSettingsButton = button(
		SETTINGS_LABELS.openNativeSettingsButton,
		'secondary-button',
	);
	footerActions.append(saveButton, resetButton, openNativeSettingsButton);
	footer.append(footerActions);
	root.append(footer);

	const singleFlightButtons: readonly HTMLButtonElement[] = [
		testButton,
		bindButton,
		unbindButton,
		syncNowButton,
		saveButton,
		resetButton,
	];
	let appliedFormRevision = -1;
	let persistedSyncEnabled = false;

	const clearInlineResults = (): void => {
		testResult.textContent = '';
		testResult.classList.remove('is-error', 'is-success');
		actionStatus.textContent = '';
		actionStatus.classList.remove('is-error', 'is-success');
	};

	const showTransient = (ok: boolean, message: string): void => {
		actionStatus.textContent = formatResultText(ok, message);
		actionStatus.classList.toggle('is-error', !ok);
		actionStatus.classList.toggle('is-success', ok);
	};

	const populateForm = (settings: ExtensionSettings): void => {
		serverInput.value = settings.serverUrl;
		syncEnabledInput.checked = settings.syncEnabled;
		apiKeyInput.value = '';
		syncIntervalInput.value = String(settings.syncIntervalMinutes);
		idleInput.value = String(settings.idleThresholdSeconds);
		periodSelect.value = settings.statusBarPeriod;
		projectOnlyInput.checked = settings.statusBarCurrentProjectOnly;
	};

	const applyState = (state: SettingsStatePayload): void => {
		serverInput.placeholder = state.limits.serverUrlDefault;
		syncIntervalInput.min = String(state.limits.syncIntervalMinutes.min);
		syncIntervalInput.max = String(state.limits.syncIntervalMinutes.max);
		idleInput.min = String(state.limits.idleThresholdSeconds.min);
		idleInput.max = String(state.limits.idleThresholdSeconds.max);

		apiKeyStatus.textContent = formatApiKeyStatus(state.sync.bound, state.sync.keyPrefix);
		apiKeyStatus.classList.toggle('is-bound', state.sync.bound);
		const pill = buildDevicePill(state.sync.bound, state.sync.deviceState);
		if (pill === null) {
			devicePill.textContent = '';
			devicePill.className = 'device-pill';
			devicePill.hidden = true;
		} else {
			devicePill.textContent = pill.text;
			devicePill.className = `device-pill tone-${pill.tone}`;
			devicePill.hidden = false;
		}

		const syncRow = buildSyncStatusRow({
			pendingCount: state.pendingCount,
			...(state.sync.lastSyncAt === undefined ? {} : { lastSyncAt: state.sync.lastSyncAt }),
			...(state.sync.lastErrorCode === undefined
				? {}
				: { lastErrorCode: state.sync.lastErrorCode }),
		});
		syncStatusRow.textContent = syncRow.text;
		syncStatusRow.classList.toggle('is-error', syncRow.hasError);

		if (shouldPopulateForm(appliedFormRevision, state.formRevision)) {
			populateForm(state.settings);
			persistedSyncEnabled = state.settings.syncEnabled;
			appliedFormRevision = state.formRevision;
		} else {
			syncEnabledInput.checked = reconcilePersistedSyncEnabled({
				draftValue: syncEnabledInput.checked,
				previousPersisted: persistedSyncEnabled,
				nextPersisted: state.settings.syncEnabled,
			});
			persistedSyncEnabled = state.settings.syncEnabled;
		}
	};

	const applyResult = (
		message: Extract<SettingsExtensionMessage, { readonly type: 'result' }>,
	): void => {
		switch (message.action) {
			case 'testConnection':
				testResult.textContent = formatResultText(message.ok, message.message);
				testResult.classList.toggle('is-error', !message.ok);
				testResult.classList.toggle('is-success', message.ok);
				break;
			case 'save':
			case 'unbind':
			case 'syncNow':
				showTransient(message.ok, message.message);
				break;
			case 'bind':
				if (message.ok) {
					apiKeyInput.value = '';
				}
				showTransient(message.ok, message.message);
				break;
		}
		timer.schedule(clearInlineResults);
	};

	const applyBusy = (active: boolean): void => {
		for (const control of singleFlightButtons) {
			control.disabled = active;
		}
	};

	const readDraft = (): ExtensionSettings => ({
		serverUrl: serverInput.value.trim(),
		syncEnabled: syncEnabledInput.checked,
		syncIntervalMinutes: readNumberInput(syncIntervalInput),
		idleThresholdSeconds: readNumberInput(idleInput),
		statusBarPeriod: readSelectedPeriod(periodSelect),
		statusBarCurrentProjectOnly: projectOnlyInput.checked,
	});

	testButton.addEventListener('click', () => {
		const serverUrl = serverInput.value.trim();
		if (serverUrl.length === 0) {
			testResult.textContent = formatResultText(false, INVALID_SERVER_URL_MESSAGE);
			testResult.classList.add('is-error');
			testResult.classList.remove('is-success');
			timer.schedule(clearInlineResults);
			return;
		}
		vscodeApi.postMessage({ type: 'testConnection', serverUrl });
	});
	getKeyButton.addEventListener('click', () => {
		vscodeApi.postMessage({ type: 'openApiKeysPage' });
	});
	bindButton.addEventListener('click', () => {
		const apiKey = apiKeyInput.value.trim();
		if (apiKey.length === 0) {
			showTransient(false, PASTE_API_KEY_FIRST_MESSAGE);
			timer.schedule(clearInlineResults);
			return;
		}
		vscodeApi.postMessage({ type: 'bindApiKey', apiKey });
	});
	unbindButton.addEventListener('click', () => {
		vscodeApi.postMessage({ type: 'unbindApiKey' });
	});
	syncNowButton.addEventListener('click', () => {
		vscodeApi.postMessage({ type: 'syncNow' });
	});
	saveButton.addEventListener('click', () => {
		const validation = validateSettingsDraft(readDraft());
		if (!validation.ok) {
			showTransient(false, validation.message);
			timer.schedule(clearInlineResults);
			return;
		}
		vscodeApi.postMessage({ type: 'saveSettings', settings: validation.value });
	});
	resetButton.addEventListener('click', () => {
		clearInlineResults();
		timer.cancel();
		vscodeApi.postMessage({ type: 'refresh' });
	});
	openNativeSettingsButton.addEventListener('click', () => {
		vscodeApi.postMessage({ type: 'openNativeSettings' });
	});

	window.addEventListener('message', (event: MessageEvent) => {
		const message = parseSettingsExtensionMessage(event.data);
		if (message === null) {
			return;
		}
		switch (message.type) {
			case 'state':
				applyState(message);
				break;
			case 'result':
				applyResult(message);
				break;
			case 'busy':
				applyBusy(message.active);
				break;
		}
	});
	window.addEventListener('pagehide', () => {
		timer.cancel();
	});

	vscodeApi.postMessage({ type: 'ready' });
}

const rootNode = document.getElementById('settings-root');
if (rootNode !== null) {
	init(rootNode);
} else {
	vscodeApi.postMessage({ type: 'ready' });
}
