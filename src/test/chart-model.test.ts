import * as assert from 'assert';
import type { DailyPoint, HourlyPoint, WeekHourPoint } from '../stats/models';
import {
	buildHeatScale,
	buildHourlyBarPoints,
	buildRecentBarPoints,
	buildWeekCells,
	buildWeekHourGeometry,
	buildYearCells,
	buildYearGeometry,
	expandWeekHourCells,
	heatColorFor,
	mixColor,
	parseColor,
	withAlpha,
	yearWeekdayLabels,
	type ChartTheme,
} from '../webview/chart-model';

const LIGHT_THEME: ChartTheme = {
	accent: '#007acc',
	foreground: '#3b3b3b',
	muted: '#717171',
	surface: '#f3f3f3',
	well: '#ffffff',
	border: '#e5e5e5',
	isDark: false,
};

suite('Chart model', () => {
	test('should parse hex and rgb colours and reject unknown text', () => {
		assert.deepStrictEqual(parseColor('#abc'), { r: 170, g: 187, b: 204 });
		assert.deepStrictEqual(parseColor('#007acc'), { r: 0, g: 122, b: 204 });
		assert.deepStrictEqual(parseColor('rgb(10, 20, 30)'), { r: 10, g: 20, b: 30 });
		assert.deepStrictEqual(parseColor('rgba(10 20 30 / 0.5)'), { r: 10, g: 20, b: 30 });
		assert.strictEqual(parseColor('color-mix(in srgb, red, blue)'), null);
		assert.strictEqual(parseColor(''), null);
	});

	test('should mix and alpha colours within their bounds', () => {
		assert.strictEqual(mixColor('#000000', '#ffffff', 0), '#000000');
		assert.strictEqual(mixColor('#000000', '#ffffff', 1), '#ffffff');
		assert.strictEqual(mixColor('#000000', '#ffffff', 0.5), '#808080');
		assert.strictEqual(mixColor('#000000', '#ffffff', 3), '#ffffff');
		assert.strictEqual(withAlpha('#007acc', 0.5), 'rgba(0, 122, 204, 0.5)');
		assert.strictEqual(withAlpha('not-a-colour', 0.5), 'not-a-colour');
	});

	test('should derive a quiet cell and a data ramp from the theme tokens', () => {
		const scale = buildHeatScale(LIGHT_THEME);
		assert.notStrictEqual(scale.quiet, scale.low);
		assert.notStrictEqual(scale.low, scale.mid);
		assert.notStrictEqual(scale.mid, scale.high);
		assert.strictEqual(scale.high, LIGHT_THEME.accent);
	});

	test('should paint zero, non-finite and flat series quiet and the peak with the full accent', () => {
		const scale = buildHeatScale(LIGHT_THEME);
		assert.strictEqual(heatColorFor(0, 100, scale), scale.quiet);
		assert.strictEqual(heatColorFor(-5, 100, scale), scale.quiet);
		assert.strictEqual(heatColorFor(Number.NaN, 100, scale), scale.quiet);
		assert.strictEqual(heatColorFor(50, 0, scale), scale.quiet);
		assert.strictEqual(heatColorFor(50, Number.POSITIVE_INFINITY, scale), scale.quiet);
		assert.strictEqual(heatColorFor(100, 100, scale), scale.high);
		const low = heatColorFor(10, 100, scale);
		const mid = heatColorFor(50, 100, scale);
		assert.notStrictEqual(low, scale.quiet);
		assert.notStrictEqual(low, mid);
		assert.notStrictEqual(mid, scale.high);
	});

	test('should move monotonically through the ramp as the value grows', () => {
		const scale = buildHeatScale(LIGHT_THEME);
		const luminance = (color: string): number => {
			const parsed = parseColor(color);
			assert.notStrictEqual(parsed, null);
			return parsed === null ? 0 : parsed.r * 0.299 + parsed.g * 0.587 + parsed.b * 0.114;
		};
		let previous = Number.POSITIVE_INFINITY;
		for (const value of [1, 5, 15, 30, 60, 100]) {
			const current = luminance(heatColorFor(value, 100, scale));
			assert.ok(current <= previous, `value ${value} must not get lighter (${current} > ${previous})`);
			previous = current;
		}
		assert.strictEqual(previous, luminance(scale.high));
	});

	test('should floor the week grid cell size and thin hour labels as the card narrows', () => {
		const wide = buildWeekHourGeometry(700);
		assert.strictEqual(wide.cell, 25);
		assert.strictEqual(wide.hourLabelStep, 1);
		assert.strictEqual(wide.totalHeight, 16 + 7 * 25 + 6 * 2 + 4);
		const medium = buildWeekHourGeometry(373);
		assert.strictEqual(medium.cell, 12);
		assert.strictEqual(medium.hourLabelStep, 2);
		const narrow = buildWeekHourGeometry(150);
		assert.strictEqual(narrow.cell, 8);
		assert.strictEqual(narrow.hourLabelStep, 4);
		assert.ok(narrow.totalWidth > 150);
	});

	test('should expand sparse week-hour points into the full 7x24 grid', () => {
		const empty = expandWeekHourCells([]);
		assert.strictEqual(empty.length, 168);
		assert.strictEqual(empty[0].dayOfWeek, 1);
		assert.strictEqual(empty[0].hour, 0);
		assert.strictEqual(empty[167].dayOfWeek, 7);
		assert.strictEqual(empty[167].hour, 23);
		assert.ok(empty.every((cell) => cell.averageSeconds === 0));

		const sparse = expandWeekHourCells([{ dayOfWeek: 3, hour: 7, averageSeconds: 90 }]);
		assert.strictEqual(sparse.length, 168);
		assert.strictEqual(sparse[(3 - 1) * 24 + 7].averageSeconds, 90);
		assert.strictEqual(sparse.filter((cell) => cell.averageSeconds > 0).length, 1);
	});

	test('should build all 168 week cells with tooltips and colours against the series peak', () => {
		const points: WeekHourPoint[] = [
			{ dayOfWeek: 5, hour: 18, averageSeconds: 93 },
			{ dayOfWeek: 1, hour: 0, averageSeconds: 0 },
		];
		const cells = buildWeekCells(points, buildHeatScale(LIGHT_THEME));
		assert.strictEqual(cells.length, 168);
		const friday = cells[(5 - 1) * 24 + 18];
		const monday = cells[0];
		assert.strictEqual(friday.tooltip, '<strong>Friday 18:00</strong><br/>Average: 1m 33s');
		assert.strictEqual(monday.tooltip, '<strong>Monday 00:00</strong><br/>No coding recorded');
		assert.strictEqual(friday.color, LIGHT_THEME.accent);
		assert.notStrictEqual(monday.color, friday.color);
		assert.deepStrictEqual(buildWeekCells([], buildHeatScale(LIGHT_THEME)).length, 168);
	});

	test('should size year cells from the card width and keep a minimum cell', () => {
		const wide = buildYearGeometry(1140, 53);
		assert.strictEqual(wide.cell, 18);
		assert.strictEqual(wide.totalHeight, 18 + 7 * 18 + 6 * 2 + 2);
		assert.ok(wide.totalWidth <= 1140);
		const narrow = buildYearGeometry(400, 53);
		assert.strictEqual(narrow.cell, 8);
		assert.ok(narrow.totalWidth > 400);
	});

	test('should build year cells with escaped date tooltips and weekday labels', () => {
		const daily: DailyPoint[] = [
			{ date: '2026-12-18', seconds: 3720 },
			{ date: '2026-12-19', seconds: 0 },
			{ date: '2026-<&">', seconds: 1 },
		];
		const cells = buildYearCells(daily, buildHeatScale(LIGHT_THEME));
		assert.strictEqual(cells[0].tooltip, '<strong>2026-12-18</strong><br/>Coding time: 1h 2m 0s');
		assert.strictEqual(cells[1].tooltip, '<strong>2026-12-19</strong><br/>No coding recorded');
		assert.strictEqual(cells[2].tooltip, '<strong>2026-&lt;&amp;&quot;&gt;</strong><br/>Coding time: 1s');
		assert.deepStrictEqual(yearWeekdayLabels(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
		assert.deepStrictEqual(buildYearCells([], buildHeatScale(LIGHT_THEME)), []);
	});

	test('should build bar points with axis labels and tooltips', () => {
		const daily: DailyPoint[] = [{ date: '2026-12-18', seconds: 90 }];
		const recent = buildRecentBarPoints(daily);
		assert.strictEqual(recent[0].axisLabel, '12-18');
		assert.strictEqual(recent[0].tooltip, '<strong>2026-12-18</strong><br/>Coding time: 1m 30s');
		const hours: HourlyPoint[] = [{ hour: 23, averageSeconds: 59 }];
		const hourly = buildHourlyBarPoints(hours);
		assert.strictEqual(hourly[0].axisLabel, '23:00');
		assert.ok(hourly[0].tooltip.includes('23:00–00:00'));
		assert.ok(hourly[0].tooltip.includes('Average: 59s'));
		assert.deepStrictEqual(buildRecentBarPoints([]), []);
		assert.deepStrictEqual(buildHourlyBarPoints([]), []);
	});
});
