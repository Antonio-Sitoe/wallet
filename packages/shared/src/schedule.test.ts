import { describe, expect, it } from "vitest";

import {
	addDays,
	daysBetween,
	dueDates,
	isFinished,
	nextDueDates,
	todayIso,
} from "./schedule";

describe("dueDates", () => {
	it("repeats monthly on the same day", () => {
		expect(
			dueDates(
				{ frequency: "monthly", startDate: "2026-12-10" },
				"2026-11-01",
				"2027-02-28",
			),
		).toEqual(["2026-12-10", "2027-01-10", "2027-02-10"]);
	});

	it("uses the last day of shorter months", () => {
		expect(
			dueDates(
				{ frequency: "monthly", startDate: "2027-01-31" },
				"2027-01-01",
				"2027-04-30",
			),
		).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
	});

	it("repeats yearly and stops at the end date", () => {
		expect(
			dueDates(
				{ frequency: "yearly", startDate: "2027-01-20", endDate: "2028-12-31" },
				"2026-01-01",
				"2030-12-31",
			),
		).toEqual(["2027-01-20", "2028-01-20"]);
	});

	it("gives a one-off date only inside the window", () => {
		const once = { frequency: "once" as const, startDate: "2026-12-05" };
		expect(dueDates(once, "2026-12-01", "2026-12-31")).toEqual(["2026-12-05"]);
		expect(dueDates(once, "2026-12-06", "2026-12-31")).toEqual([]);
	});

	it("skips dates before the window", () => {
		expect(
			dueDates(
				{ frequency: "monthly", startDate: "2026-01-05" },
				"2026-11-06",
				"2026-12-31",
			),
		).toEqual(["2026-12-05"]);
	});
});

describe("recurring rules", () => {
	it("repeats every day", () => {
		expect(
			dueDates(
				{ frequency: "daily", startDate: "2026-12-01" },
				"2026-12-01",
				"2026-12-05",
			),
		).toEqual([
			"2026-12-01",
			"2026-12-02",
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
		]);
	});

	it("repeats every few days across months", () => {
		expect(
			dueDates(
				{ frequency: "daily", startDate: "2026-12-28", interval: 3 },
				"2026-12-01",
				"2027-01-08",
			),
		).toEqual(["2026-12-28", "2026-12-31", "2027-01-03", "2027-01-06"]);
	});

	it("repeats weekly on several weekdays", () => {
		expect(
			dueDates(
				{ frequency: "weekly", startDate: "2026-12-01", weekdays: [1, 5] },
				"2026-12-01",
				"2026-12-14",
			),
		).toEqual(["2026-12-04", "2026-12-07", "2026-12-11", "2026-12-14"]);
	});

	it("weekly without weekdays uses the start weekday", () => {
		expect(
			dueDates(
				{ frequency: "weekly", startDate: "2026-12-02" },
				"2026-12-01",
				"2026-12-20",
			),
		).toEqual(["2026-12-02", "2026-12-09", "2026-12-16"]);
	});

	it("repeats every other week", () => {
		expect(
			dueDates(
				{
					frequency: "weekly",
					startDate: "2026-12-07",
					interval: 2,
					weekdays: [1, 3],
				},
				"2026-12-01",
				"2027-01-06",
			),
		).toEqual([
			"2026-12-07",
			"2026-12-09",
			"2026-12-21",
			"2026-12-23",
			"2027-01-04",
			"2027-01-06",
		]);
	});

	it("repeats every three months", () => {
		expect(
			dueDates(
				{ frequency: "monthly", startDate: "2026-11-30", interval: 3 },
				"2026-01-01",
				"2027-12-31",
			),
		).toEqual(["2026-11-30", "2027-02-28", "2027-05-30", "2027-08-30", "2027-11-30"]);
	});

	it("can always use the last day of the month", () => {
		expect(
			dueDates(
				{ frequency: "monthly", startDate: "2027-01-15", lastDay: true },
				"2027-01-01",
				"2027-04-30",
			),
		).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
	});

	it("a leap day falls back to 28 February in other years", () => {
		expect(
			dueDates(
				{ frequency: "yearly", startDate: "2028-02-29" },
				"2028-01-01",
				"2032-12-31",
			),
		).toEqual([
			"2028-02-29",
			"2029-02-28",
			"2030-02-28",
			"2031-02-28",
			"2032-02-29",
		]);
	});

	it("repeats every two years", () => {
		expect(
			dueDates(
				{ frequency: "yearly", startDate: "2027-01-10", interval: 2 },
				"2026-01-01",
				"2031-12-31",
			),
		).toEqual(["2027-01-10", "2029-01-10", "2031-01-10"]);
	});

	it("stops after a number of occurrences, counted from the start", () => {
		const rule = {
			frequency: "monthly" as const,
			startDate: "2026-10-05",
			maxOccurrences: 3,
		};
		expect(dueDates(rule, "2026-11-01", "2027-12-31")).toEqual([
			"2026-11-05",
			"2026-12-05",
		]);
		expect(isFinished(rule, "2026-12-06")).toBe(true);
		expect(isFinished(rule, "2026-12-05")).toBe(false);
	});

	it("lists the next dates for a preview", () => {
		expect(
			nextDueDates(
				{ frequency: "daily", startDate: "2026-12-01", endDate: "2026-12-03" },
				"2026-11-01",
				5,
			),
		).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
		expect(
			nextDueDates({ frequency: "weekly", startDate: "2026-12-01" }, "2026-12-10", 2),
		).toEqual(["2026-12-15", "2026-12-22"]);
	});
});

describe("day arithmetic", () => {
	it("adds days across months", () => {
		expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
		expect(addDays("2026-12-03", -5)).toBe("2026-11-28");
	});

	it("today is the day in Maputo", () => {
		expect(todayIso(new Date("2026-12-05T22:30:00Z"))).toBe("2026-12-06");
		expect(todayIso(new Date("2026-12-05T21:59:00Z"))).toBe("2026-12-05");
	});

	it("counts days between", () => {
		expect(daysBetween("2026-12-05", "2026-12-09")).toBe(4);
		expect(daysBetween("2026-12-09", "2026-12-05")).toBe(-4);
	});
});
