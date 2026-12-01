import { MOZAMBIQUE_OFFSET_MS } from "./months";
export const PLANNED_FREQUENCIES = [
	"once",
	"daily",
	"weekly",
	"monthly",
	"yearly",
] as const;
export type PlannedFrequency = (typeof PLANNED_FREQUENCIES)[number];

export type IsoDay = string;

export type Schedule = {
	frequency: PlannedFrequency;
	startDate: IsoDay;
	endDate?: IsoDay | null;
	interval?: number | null;
	weekdays?: number[] | null;
	lastDay?: boolean | null;
	maxOccurrences?: number | null;
};

const MAX_STEPS = 60_000;

const pad = (n: number) => String(n).padStart(2, "0");

const daysIn = (year: number, month: number) =>
	new Date(Date.UTC(year, month, 0)).getUTCDate();

const split = (day: IsoDay) => {
	const [y, m, d] = day.split("-").map(Number) as [number, number, number];
	return { y, m, d };
};

const make = (y: number, m: number, d: number) =>
	`${y}-${pad(m)}-${pad(Math.min(d, daysIn(y, m)))}`;

export function addDays(day: IsoDay, n: number): IsoDay {
	const { y, m, d } = split(day);
	return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function daysBetween(from: IsoDay, to: IsoDay): number {
	return Math.round(
		(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
			86_400_000,
	);
}

export function weekdayOf(day: IsoDay): number {
	return new Date(`${day}T00:00:00Z`).getUTCDay();
}

const mondayOf = (day: IsoDay) => addDays(day, -((weekdayOf(day) + 6) % 7));

export function todayIso(now = new Date()): IsoDay {
	return new Date(now.getTime() + MOZAMBIQUE_OFFSET_MS)
		.toISOString()
		.slice(0, 10);
}

export const intervalOf = (s: Pick<Schedule, "interval">) =>
	Math.max(1, Math.floor(s.interval ?? 1));

export const weekdaysOf = (s: Pick<Schedule, "weekdays" | "startDate">) =>
	s.weekdays && s.weekdays.length > 0
		? [...new Set(s.weekdays)].sort((a, b) => a - b)
		: [weekdayOf(s.startDate)];

function* candidates(s: Schedule): Generator<IsoDay> {
	const every = intervalOf(s);
	if (s.frequency === "once") {
		yield s.startDate;
		return;
	}
	if (s.frequency === "daily") {
		for (let i = 0; i < MAX_STEPS; i++) yield addDays(s.startDate, i * every);
		return;
	}
	if (s.frequency === "weekly") {
		const days = new Set(weekdaysOf(s));
		const firstMonday = mondayOf(s.startDate);
		for (let i = 0; i < MAX_STEPS; i++) {
			const day = addDays(s.startDate, i);
			const week = Math.round(daysBetween(firstMonday, mondayOf(day)) / 7);
			if (week % every === 0 && days.has(weekdayOf(day))) yield day;
		}
		return;
	}
	const start = split(s.startDate);
	const months = s.frequency === "monthly" ? every : every * 12;
	for (let i = 0; i < MAX_STEPS; i++) {
		const total = start.m - 1 + i * months;
		const y = start.y + Math.floor(total / 12);
		const m = (total % 12) + 1;
		yield make(y, m, s.lastDay && s.frequency === "monthly" ? 31 : start.d);
	}
}

export function dueDates(s: Schedule, from: IsoDay, to: IsoDay): IsoDay[] {
	const end = s.endDate && s.endDate < to ? s.endDate : to;
	const max = s.maxOccurrences ?? null;
	const out: IsoDay[] = [];
	let count = 0;
	for (const date of candidates(s)) {
		if (date > end) break;
		if (date < s.startDate) continue;
		count++;
		if (max !== null && count > max) break;
		if (date >= from) out.push(date);
	}
	return out;
}

export function nextDueDates(s: Schedule, from: IsoDay, count: number): IsoDay[] {
	const out: IsoDay[] = [];
	let seen = 0;
	const max = s.maxOccurrences ?? null;
	for (const date of candidates(s)) {
		if (s.endDate && date > s.endDate) break;
		if (date < s.startDate) continue;
		seen++;
		if (max !== null && seen > max) break;
		if (date >= from) out.push(date);
		if (out.length >= count) break;
	}
	return out;
}

export const isFinished = (s: Schedule, today: IsoDay) =>
	nextDueDates(s, today, 1).length === 0;
