import { user } from "@wallet/db/schema/auth";
import { addDays, todayIso } from "@wallet/shared";
import { like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp, buildModules } from "../../app";
import { auth, db } from "../../infrastructure/services";

const app = buildApp({
	db,
	auth,
	corsOrigins: ["http://localhost:3001"],
	logger: false,
});
const EMAIL_PREFIX = `e2e-planeados-${Date.now()}`;

const dbUp = await db
	.execute(sql`select 1`)
	.then(() => true)
	.catch(() => false);

type Res = { status: number; body: any };
type Client = (method: string, url: string, body?: unknown) => Promise<Res>;

async function signUp(): Promise<Client> {
	const res = await app.inject({
		method: "POST",
		url: "/api/auth/sign-up/email",
		headers: { origin: "http://localhost:3001" },
		payload: {
			email: `${EMAIL_PREFIX}@example.test`,
			password: "e2e-password-123",
			name: "E2E planeados",
		},
	});
	const token = res.headers["set-auth-token"];
	if (typeof token !== "string")
		throw new Error(`sign-up failed: ${res.statusCode} ${res.body}`);
	return async (method, url, body) => {
		const r = await app.inject({
			method: method as "GET",
			url: `/api${url}`,
			headers: { authorization: `Bearer ${token}` },
			...(body === undefined ? {} : { payload: body as object }),
		});
		return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
	};
}

const WINDOW = "from=2026-11-01&to=2027-01-31&today=2026-12-09";

describe.runIf(dbUp)("planned payments", () => {
	let me: Client;
	let bank: string;
	let xitique: string;
	let rent: string;
	let saving: string;
	let monthItem: string;

	const occurrences = async (paymentId: string) =>
		(
			(await me("GET", `/planned-payments/occurrences?${WINDOW}`)).body as {
				paymentId: string;
				dueDate: string;
				status: string;
			}[]
		).filter((o) => o.paymentId === paymentId);

	beforeAll(async () => {
		me = await signUp();
		bank = (
			await me("POST", "/accounts", {
				name: "BIM",
				type: "bank",
				initialBalance: 10_000_000,
			})
		).body.id;
		xitique = (
			await me("POST", "/accounts", {
				name: "Xitique (Poupança)",
				type: "savings",
				initialBalance: 0,
			})
		).body.id;
		await me("POST", "/budgets/plans", { year: 2026, expectedIncome: 0 });
		const plan = await me("POST", "/budgets/plans/2026/items", {
			name: "Renda",
			amount: 1_200_000,
		});
		expect(plan.status).toBeLessThan(300);
		await me("POST", "/budgets/plans/2026/generate");
		monthItem = (await me("GET", "/budgets/months/2026-11")).body.items.find(
			(i: { name: string }) => i.name === "Renda",
		).id;
	});

	afterAll(async () => {
		await db.delete(user).where(like(user.email, `${EMAIL_PREFIX}%`));
	});

	it("creates a monthly expense linked to a plan item", async () => {
		const planItemId = (
			await me("GET", "/budgets/months/2026-11")
		).body.items.find((i: { name: string }) => i.name === "Renda").planItemId;
		const r = await me("POST", "/planned-payments", {
			name: "Renda da casa",
			kind: "expense",
			amount: 1_200_000,
			accountId: bank,
			startDate: "2026-11-10",
			planItemId,
		});
		expect(r.status).toBe(201);
		expect(r.body).toMatchObject({
			frequency: "monthly",
			remindDays: 1,
			planItemName: "Renda",
		});
		rent = r.body.id;
	});

	it("lists due dates as overdue, due and scheduled", async () => {
		expect(await occurrences(rent)).toEqual([
			expect.objectContaining({ dueDate: "2026-11-10", status: "overdue" }),
			expect.objectContaining({ dueDate: "2026-12-10", status: "due" }),
			expect.objectContaining({ dueDate: "2027-01-10", status: "scheduled" }),
		]);
	});

	it("confirming creates the expense in the due month and pays the month item", async () => {
		const r = await me("POST", `/planned-payments/${rent}/confirm`, {
			dueDate: "2026-11-10",
			occurredAt: "2026-12-02T10:00:00.000Z",
		});
		expect(r.status).toBe(201);
		expect(r.body).toMatchObject({
			status: "paid",
			paidAmount: 1_200_000,
			monthItemId: monthItem,
		});
		const tx = (await me("GET", `/transactions/${r.body.transactionId}`)).body;
		expect(tx).toMatchObject({
			type: "expense",
			referenceMonth: "2026-11",
			monthItemId: monthItem,
			note: "Renda da casa",
		});
		const month = (await me("GET", "/budgets/months/2026-11")).body;
		expect(
			month.items.find((i: { id: string }) => i.id === monthItem).spent,
		).toBe(1_200_000);
	});

	it("refuses to confirm the same date twice or a date that is not due", async () => {
		expect(
			(
				await me("POST", `/planned-payments/${rent}/confirm`, {
					dueDate: "2026-11-10",
				})
			).status,
		).toBe(409);
		expect(
			(
				await me("POST", `/planned-payments/${rent}/confirm`, {
					dueDate: "2026-11-11",
				})
			).status,
		).toBe(422);
	});

	it("undo deletes the transaction", async () => {
		const before = (await occurrences(rent))[0] as unknown as {
			transactionId: string;
		};
		const r = await me(
			"DELETE",
			`/planned-payments/${rent}/occurrences/2026-11-10`,
		);
		expect(r.status).toBe(200);
		expect(
			(await me("GET", `/transactions/${before.transactionId}`)).status,
		).toBe(404);
		expect((await occurrences(rent))[0]?.status).toBe("overdue");
	});

	it("skipping marks the date as skipped", async () => {
		const r = await me("POST", `/planned-payments/${rent}/skip`, {
			dueDate: "2026-11-10",
		});
		expect(r.body.status).toBe("skipped");
	});

	it("deleting the transaction elsewhere makes the date unpaid again", async () => {
		const paid = (
			await me("POST", `/planned-payments/${rent}/confirm`, {
				dueDate: "2026-12-10",
			})
		).body;
		await me("DELETE", `/transactions/${paid.transactionId}`);
		expect((await occurrences(rent))[1]?.status).toBe("due");
	});

	it("Xitique is a monthly transfer into the savings account", async () => {
		const bad = await me("POST", "/planned-payments", {
			name: "Xitique",
			kind: "transfer",
			amount: 500_000,
			accountId: bank,
			startDate: "2026-12-12",
		});
		expect(bad.status).toBeGreaterThanOrEqual(400);
		saving = (
			await me("POST", "/planned-payments", {
				name: "Estique / Xitique",
				kind: "transfer",
				amount: 500_000,
				accountId: bank,
				toAccountId: xitique,
				startDate: "2026-12-12",
				remindDays: 3,
			})
		).body.id;
		const r = await me("POST", `/planned-payments/${saving}/confirm`, {
			dueDate: "2026-12-12",
		});
		expect(r.status).toBe(201);
		expect(r.body.transferId).toBeTruthy();
		const accounts = (await me("GET", "/accounts")).body as {
			id: string;
			balance: number;
		}[];
		expect(accounts.find((a) => a.id === xitique)?.balance).toBe(500_000);
	});

	it("reminders follow each payment's days before", async () => {
		const reminders = (
			await me("GET", "/planned-payments/reminders?today=2026-12-09")
		).body as { paymentId: string; dueDate: string; title: string }[];
		expect(reminders).toEqual([
			expect.objectContaining({
				paymentId: rent,
				dueDate: "2026-12-10",
				title: "Renda da casa vence amanhã",
			}),
		]);
		const earlier = (
			await me("GET", "/planned-payments/reminders?today=2026-12-07")
		).body;
		expect(earlier).toEqual([]);
	});

	it("auto-confirm pays due dates once, and undo does not bring them back", async () => {
		const auto = (
			await me("POST", "/planned-payments", {
				name: "Internet",
				kind: "expense",
				amount: 250_000,
				accountId: bank,
				startDate: "2030-01-05",
				autoConfirm: true,
			})
		).body;
		expect(auto.autoConfirm).toBe(true);
		const planned = buildModules(db).planned.service;
		const ours = (r: { confirmed: { paymentId: string; dueDate: string }[] }) =>
			r.confirmed.filter((c) => c.paymentId === auto.id).map((c) => c.dueDate);

		expect(ours(await planned.autoConfirmDue("2030-02-06"))).toEqual([
			"2030-01-05",
			"2030-02-05",
		]);
		expect(ours(await planned.autoConfirmDue("2030-02-06"))).toEqual([]);

		const window = "from=2030-01-01&to=2030-02-28&today=2030-02-06";
		const list = (
			await me("GET", `/planned-payments/occurrences?${window}`)
		).body.filter((o: { paymentId: string }) => o.paymentId === auto.id);
		expect(list).toEqual([
			expect.objectContaining({ status: "paid", auto: true }),
			expect.objectContaining({ status: "paid", auto: true }),
		]);

		await me("DELETE", `/planned-payments/${auto.id}/occurrences/2030-02-05`);
		expect(ours(await planned.autoConfirmDue("2030-02-06"))).toEqual([]);
		const after = (
			await me("GET", `/planned-payments/occurrences?${window}`)
		).body.filter((o: { paymentId: string }) => o.paymentId === auto.id);
		expect(after[1]).toMatchObject({
			dueDate: "2030-02-05",
			status: "skipped",
		});

		const off = await me("PATCH", `/planned-payments/${auto.id}`, {
			autoConfirm: false,
		});
		expect(off.body).toMatchObject({
			autoConfirm: false,
			autoConfirmFrom: null,
		});
		expect(ours(await planned.autoConfirmDue("2030-03-06"))).toEqual([]);
	});

	it("an auto payment deleted from Transacções is not paid again", async () => {
		const auto = (
			await me("POST", "/planned-payments", {
				name: "Seguro",
				kind: "expense",
				amount: 90_000,
				accountId: bank,
				startDate: "2031-01-07",
				autoConfirm: true,
			})
		).body;
		const planned = buildModules(db).planned.service;
		const ours = (r: { confirmed: { paymentId: string }[] }) =>
			r.confirmed.filter((c) => c.paymentId === auto.id).length;
		expect(ours(await planned.autoConfirmDue("2031-01-08"))).toBe(1);
		const window = "from=2031-01-01&to=2031-01-31&today=2031-01-08";
		const [paid] = (
			await me("GET", `/planned-payments/occurrences?${window}`)
		).body.filter((o: { paymentId: string }) => o.paymentId === auto.id);
		await me("DELETE", `/transactions/${paid.transactionId}`);
		expect(ours(await planned.autoConfirmDue("2031-01-08"))).toBe(0);
		const [after] = (
			await me("GET", `/planned-payments/occurrences?${window}`)
		).body.filter((o: { paymentId: string }) => o.paymentId === auto.id);
		expect(after.status).toBe("skipped");
	});

	it("two confirms at the same time create one transaction", async () => {
		const p = (
			await me("POST", "/planned-payments", {
				name: "Água",
				kind: "expense",
				amount: 80_000,
				accountId: bank,
				startDate: "2026-12-15",
			})
		).body;
		const results = await Promise.all(
			[1, 2, 3].map(() =>
				me("POST", `/planned-payments/${p.id}/confirm`, {
					dueDate: "2026-12-15",
				}),
			),
		);
		expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
		const txs = (await me("GET", "/transactions?limit=200")).body;
		const items = (Array.isArray(txs) ? txs : txs.items) as {
			note: string | null;
		}[];
		expect(items.filter((t) => t.note === "Água")).toHaveLength(1);
	});

	it("a planned transfer cannot be paid from its destination account", async () => {
		const r = await me("POST", `/planned-payments/${saving}/confirm`, {
			dueDate: "2027-01-12",
			accountId: xitique,
		});
		expect(r.status).toBe(422);
	});

	it("an income repeats monthly and confirms as an income", async () => {
		const salary = (
			await me("POST", "/planned-payments", {
				name: "Salário",
				kind: "income",
				amount: 8_000_000,
				accountId: bank,
				startDate: "2026-12-25",
			})
		).body;
		expect(salary).toMatchObject({ kind: "income", status: "active" });
		const paid = await me("POST", `/planned-payments/${salary.id}/confirm`, {
			dueDate: "2026-12-25",
		});
		expect(paid.status).toBe(201);
		const tx = (await me("GET", `/transactions/${paid.body.transactionId}`))
			.body;
		expect(tx.type).toBe("income");
		expect(tx.amount).toBeGreaterThan(0);
	});

	it("a daily rule is created automatically for every day, once", async () => {
		const bus = (
			await me("POST", "/planned-payments", {
				name: "Transporte diário",
				kind: "expense",
				amount: 10_000,
				accountId: bank,
				frequency: "daily",
				startDate: "2032-01-01",
				autoConfirm: true,
			})
		).body;
		const planned = buildModules(db).planned.service;
		const ours = (r: { confirmed: { paymentId: string; dueDate: string }[] }) =>
			r.confirmed.filter((c) => c.paymentId === bus.id).map((c) => c.dueDate);
		expect(ours(await planned.autoConfirmDue("2032-01-04"))).toEqual([
			"2032-01-01",
			"2032-01-02",
			"2032-01-03",
			"2032-01-04",
		]);
		expect(ours(await planned.autoConfirmDue("2032-01-04"))).toEqual([]);
	});

	it("a weekly rule lists only the chosen weekdays", async () => {
		const food = (
			await me("POST", "/planned-payments", {
				name: "Mercado",
				kind: "expense",
				amount: 50_000,
				accountId: bank,
				frequency: "weekly",
				weekdays: [5, 1],
				startDate: "2026-11-30",
			})
		).body;
		expect(food.weekdays).toEqual([1, 5]);
		expect((await occurrences(food.id)).map((o) => o.dueDate).slice(0, 4)).toEqual(
			["2026-11-30", "2026-12-04", "2026-12-07", "2026-12-11"],
		);
	});

	it("stops after the chosen number of occurrences", async () => {
		const loan = (
			await me("POST", "/planned-payments", {
				name: "Prestação",
				kind: "expense",
				amount: 300_000,
				accountId: bank,
				startDate: "2026-11-05",
				maxOccurrences: 2,
			})
		).body;
		expect((await occurrences(loan.id)).map((o) => o.dueDate)).toEqual([
			"2026-11-05",
			"2026-12-05",
		]);
	});

	it("pausing hides the coming dates and blocks confirming until resumed", async () => {
		const today = todayIso();
		const rule = (
			await me("POST", "/planned-payments", {
				name: "Pão",
				kind: "expense",
				amount: 5_000,
				accountId: bank,
				frequency: "daily",
				startDate: today,
			})
		).body;
		const window = `from=${today}&to=${addDays(today, 3)}&today=${today}`;
		const dates = async () =>
			(await me("GET", `/planned-payments/occurrences?${window}`)).body.filter(
				(o: { paymentId: string }) => o.paymentId === rule.id,
			).length;
		expect(await dates()).toBe(4);
		const paused = await me("POST", `/planned-payments/${rule.id}/pause`);
		expect(paused.body).toMatchObject({ status: "paused", nextDueDate: null });
		expect(await dates()).toBe(0);
		const blocked = await me("POST", `/planned-payments/${rule.id}/confirm`, {
			dueDate: today,
		});
		expect(blocked.status).toBe(409);
		const resumed = await me("POST", `/planned-payments/${rule.id}/resume`);
		expect(resumed.body).toMatchObject({ status: "active", nextDueDate: today });
		expect(await dates()).toBe(4);
	});

	it("ending a rule stops it and hides it from the list", async () => {
		const rule = (
			await me("POST", "/planned-payments", {
				name: "Ginásio",
				kind: "expense",
				amount: 150_000,
				accountId: bank,
				startDate: "2026-12-20",
			})
		).body;
		const ended = await me("POST", `/planned-payments/${rule.id}/end`);
		expect(ended.body.status).toBe("ended");
		const list = (await me("GET", "/planned-payments")).body as { id: string }[];
		expect(list.some((p) => p.id === rule.id)).toBe(false);
	});

	it("deleting a payment keeps its transactions", async () => {
		const paid = (
			await me("POST", `/planned-payments/${rent}/confirm`, {
				dueDate: "2026-12-10",
			})
		).body;
		expect((await me("DELETE", `/planned-payments/${rent}`)).status).toBe(204);
		expect(
			(await me("GET", `/transactions/${paid.transactionId}`)).status,
		).toBe(200);
	});
});
