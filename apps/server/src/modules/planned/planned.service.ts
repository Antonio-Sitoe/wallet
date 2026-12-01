import {
	addDays,
	daysBetween,
	dueDates,
	formatMZN,
	isFinished,
	nextDueDates,
	type PlannedStatus,
	todayIso,
} from "@wallet/shared";

import {
	conflict,
	notFound,
	unprocessable,
} from "../../shared/errors/app-error";
import type { PlannedRepository } from "./planned.repository";
import type {
	ConfirmPlannedPaymentInput,
	CreatePlannedPaymentInput,
	OccurrenceStatus,
	PlannedOccurrence,
	PlannedPayment,
	PlannedReminder,
	UpdatePlannedPaymentInput,
} from "./planned.schema";
import type {
	AutoConfirmResult,
	PlannedDeps,
	PlannedEventSource,
	PlannedEventWithPayment,
	PlannedPaymentWithPlan,
} from "./planned.types";

const DUE_SOON_DAYS = 7;
const OVERDUE_LOOKBACK_DAYS = 90;
const OVERDUE_REMINDER_DAYS = 3;

export function statusOfPayment(
	row: PlannedPaymentWithPlan,
	today: string,
): PlannedStatus {
	if (row.archived || isFinished(row, today)) return "ended";
	if (row.pausedAt) return "paused";
	return "active";
}

const toPayment = (
	row: PlannedPaymentWithPlan,
	today = todayIso(),
): PlannedPayment => ({
	id: row.id,
	name: row.name,
	kind: row.kind,
	amount: row.amount,
	accountId: row.accountId,
	toAccountId: row.toAccountId,
	categoryId: row.categoryId,
	frequency: row.frequency,
	interval: row.interval,
	weekdays: row.weekdays,
	lastDay: row.lastDay,
	startDate: row.startDate,
	endDate: row.endDate,
	maxOccurrences: row.maxOccurrences,
	pausedAt: row.pausedAt,
	status: statusOfPayment(row, today),
	nextDueDate:
		row.archived || row.pausedAt
			? null
			: (nextDueDates(row, today, 1)[0] ?? null),
	remindDays: row.remindDays,
	autoConfirm: row.autoConfirmFrom !== null,
	autoConfirmFrom: row.autoConfirmFrom,
	planItemId: row.planItemId,
	planItemName: row.planItemName,
	note: row.note,
	archived: row.archived,
	createdAt: row.createdAt.toISOString(),
});

const PENDING_TTL_MS = 5 * 60_000;

const isPaid = (event: PlannedEventWithPayment | undefined) =>
	event?.status === "paid" && (event.transactionId || event.transferId);

const isClaimed = (event: PlannedEventWithPayment | undefined) =>
	event?.status === "pending" &&
	Date.now() - event.createdAt.getTime() < PENDING_TTL_MS;

const isRemovedAuto = (event: PlannedEventWithPayment | undefined) =>
	event?.status === "paid" && event.source === "auto" && !isPaid(event);

export function statusOf(
	dueDate: string,
	today: string,
	event: PlannedEventWithPayment | undefined,
): OccurrenceStatus {
	if (isPaid(event)) return "paid";
	if (event?.status === "skipped" || isRemovedAuto(event)) return "skipped";
	if (dueDate < today) return "overdue";
	if (daysBetween(today, dueDate) <= DUE_SOON_DAYS) return "due";
	return "scheduled";
}

const autoDate = (dueDate: string) =>
	new Date(Math.min(Date.now(), Date.parse(`${dueDate}T10:00:00.000Z`)));

const plural = (n: number, one: string, many: string) =>
	`${n} ${n === 1 ? one : many}`;

export function reminderTitle(name: string, dueDate: string, today: string) {
	const days = daysBetween(today, dueDate);
	if (days < 0) return `${name} está atrasado ${plural(-days, "dia", "dias")}`;
	if (days === 0) return `${name} vence hoje`;
	if (days === 1) return `${name} vence amanhã`;
	return `${name} vence dentro de ${plural(days, "dia", "dias")}`;
}

function ruleFields(rule: {
	frequency: PlannedPaymentWithPlan["frequency"];
	interval: number;
	weekdays: number[] | null;
	lastDay: boolean;
}) {
	return {
		frequency: rule.frequency,
		interval: rule.frequency === "once" ? 1 : rule.interval,
		weekdays:
			rule.frequency === "weekly" && rule.weekdays?.length
				? [...new Set(rule.weekdays)].sort((a, b) => a - b)
				: null,
		lastDay: rule.frequency === "monthly" && rule.lastDay,
	};
}

export class PlannedService {
	constructor(
		private readonly repository: PlannedRepository,
		private readonly deps: PlannedDeps,
	) {}

	async list(
		userId: string,
		options: { includeArchived: boolean },
	): Promise<PlannedPayment[]> {
		return (await this.repository.list(userId, options)).map((row) =>
			toPayment(row),
		);
	}

	async get(userId: string, id: string): Promise<PlannedPayment> {
		return toPayment(await this.find(userId, id));
	}

	async create(
		userId: string,
		input: CreatePlannedPaymentInput,
	): Promise<PlannedPayment> {
		await this.assertRefs(userId, input);
		const row = await this.repository.insert({
			userId,
			name: input.name,
			kind: input.kind,
			amount: input.amount,
			accountId: input.accountId,
			toAccountId:
				input.kind === "transfer" ? (input.toAccountId ?? null) : null,
			categoryId: input.kind !== "transfer" ? (input.categoryId ?? null) : null,
			...ruleFields({
				frequency: input.frequency ?? "monthly",
				interval: input.interval ?? 1,
				weekdays: input.weekdays ?? null,
				lastDay: input.lastDay ?? false,
			}),
			startDate: input.startDate,
			endDate: input.endDate ?? null,
			maxOccurrences: input.maxOccurrences ?? null,
			remindDays: input.remindDays === undefined ? 1 : input.remindDays,
			autoConfirmFrom: input.autoConfirm ? todayIso() : null,
			planItemId: input.planItemId ?? null,
			note: input.note ?? null,
		});
		return this.get(userId, row.id);
	}

	async update(
		userId: string,
		id: string,
		input: UpdatePlannedPaymentInput,
	): Promise<PlannedPayment> {
		const current = await this.find(userId, id);
		const kind = input.kind ?? current.kind;
		const toAccountId =
			input.toAccountId === undefined ? current.toAccountId : input.toAccountId;
		const accountId = input.accountId ?? current.accountId;
		if (kind === "transfer" && !toAccountId)
			throw unprocessable("TO_ACCOUNT_REQUIRED", "Escolha a conta de destino");
		if (toAccountId && toAccountId === accountId)
			throw unprocessable(
				"SAME_ACCOUNT",
				"A conta de origem e a de destino têm de ser diferentes",
			);
		await this.assertRefs(userId, input);
		const { autoConfirm, ...rest } = input;
		const rule =
			input.frequency !== undefined ||
			input.interval !== undefined ||
			input.weekdays !== undefined ||
			input.lastDay !== undefined
				? ruleFields({
						frequency: input.frequency ?? current.frequency,
						interval: input.interval ?? current.interval,
						weekdays:
							input.weekdays === undefined ? current.weekdays : input.weekdays,
						lastDay: input.lastDay ?? current.lastDay,
					})
				: {};
		await this.repository.update(userId, id, {
			...rest,
			...rule,
			...(autoConfirm === undefined
				? {}
				: {
						autoConfirmFrom: autoConfirm
							? (current.autoConfirmFrom ?? todayIso())
							: null,
					}),
			...(kind !== "transfer" ? { toAccountId: null } : { categoryId: null }),
		});
		return this.get(userId, id);
	}

	async pause(userId: string, id: string): Promise<PlannedPayment> {
		const current = await this.find(userId, id);
		if (current.archived)
			throw conflict("PAYMENT_ARCHIVED", "Esta recorrência já terminou");
		if (!current.pausedAt)
			await this.repository.update(userId, id, { pausedAt: todayIso() });
		return this.get(userId, id);
	}

	async resume(userId: string, id: string): Promise<PlannedPayment> {
		const current = await this.find(userId, id);
		if (!current.pausedAt) return this.get(userId, id);
		const today = todayIso();
		const since = [current.pausedAt, addDays(today, -OVERDUE_LOOKBACK_DAYS)]
			.sort()
			.at(-1)!;
		const yesterday = addDays(today, -1);
		if (since <= yesterday) {
			const missed = dueDates(current, since, yesterday);
			const touched = new Set(
				(await this.repository.events(userId, [id], since, yesterday)).map(
					(e) => e.dueDate,
				),
			);
			for (const dueDate of missed.filter((d) => !touched.has(d)))
				await this.repository.insertEvent({
					userId,
					paymentId: id,
					dueDate,
					status: "skipped",
				});
		}
		await this.repository.update(userId, id, { pausedAt: null });
		return this.get(userId, id);
	}

	async end(userId: string, id: string): Promise<PlannedPayment> {
		await this.find(userId, id);
		await this.repository.update(userId, id, {
			archived: true,
			pausedAt: null,
		});
		return this.get(userId, id);
	}

	async remove(userId: string, id: string) {
		await this.find(userId, id);
		await this.repository.delete(userId, id);
	}

	async occurrences(
		userId: string,
		query: { from?: string; to?: string; today?: string },
	): Promise<PlannedOccurrence[]> {
		const today = query.today ?? todayIso();
		const from = query.from ?? addDays(today, -OVERDUE_LOOKBACK_DAYS);
		const to = query.to ?? addDays(today, 62);
		const payments = await this.repository.list(userId);
		return this.build(userId, payments, from, to, today);
	}

	async reminders(
		userId: string,
		today = todayIso(),
	): Promise<PlannedReminder[]> {
		const payments = (await this.repository.list(userId)).filter(
			(p) => p.remindDays !== null,
		);
		const occurrences = await this.build(
			userId,
			payments,
			addDays(today, -OVERDUE_REMINDER_DAYS),
			addDays(today, 30),
			today,
		);
		const remindDays = new Map(payments.map((p) => [p.id, p.remindDays ?? 0]));
		return occurrences
			.filter(
				(o) =>
					(o.status === "overdue" ||
						o.status === "due" ||
						o.status === "scheduled") &&
					daysBetween(today, o.dueDate) <= (remindDays.get(o.paymentId) ?? 0),
			)
			.map((o) => ({
				key: `${o.paymentId}|${o.dueDate}|${today}`,
				paymentId: o.paymentId,
				dueDate: o.dueDate,
				title: reminderTitle(o.name, o.dueDate, today),
				body: `${formatMZN(o.amount)} MZN`,
				overdue: o.status === "overdue",
			}));
	}

	async confirm(
		userId: string,
		id: string,
		input: ConfirmPlannedPaymentInput,
		source: PlannedEventSource = "manual",
	): Promise<PlannedOccurrence> {
		const payment = await this.find(userId, id);
		if (payment.archived)
			throw conflict("PAYMENT_ARCHIVED", "Este pagamento está arquivado");
		if (payment.pausedAt && input.dueDate >= payment.pausedAt)
			throw conflict("PAYMENT_PAUSED", "Esta recorrência está pausada");
		this.assertDue(payment, input.dueDate);
		const accountId = input.accountId ?? payment.accountId;
		if (!accountId)
			throw unprocessable("ACCOUNT_REQUIRED", "Escolha a conta que paga");
		if (payment.kind === "transfer") {
			if (!payment.toAccountId)
				throw unprocessable(
					"TO_ACCOUNT_REQUIRED",
					"Escolha a conta de destino",
				);
			if (payment.toAccountId === accountId)
				throw unprocessable(
					"SAME_ACCOUNT",
					"A conta de origem e a de destino têm de ser diferentes",
				);
		}

		const claim = await this.claim(userId, id, input.dueDate, source);
		const month = input.dueDate.slice(0, 7);
		try {
			const [monthItem] = payment.planItemId
				? await this.repository.monthItems(
						userId,
						[payment.planItemId],
						[month],
					)
				: [];
			const common = {
				amount: input.amount ?? payment.amount,
				occurredAt: input.occurredAt ?? new Date(),
				referenceMonth: month,
				note: payment.name,
				monthItemId: monthItem?.id ?? null,
			};
			if (payment.kind === "transfer") {
				const transfer = await this.deps.transactions.createTransfer(userId, {
					...common,
					fromAccountId: accountId,
					toAccountId: payment.toAccountId!,
				});
				await this.repository.markPaid(claim, { transferId: transfer.id });
			} else {
				const tx = await this.deps.transactions.create(userId, {
					...common,
					monthItemId: payment.kind === "income" ? null : common.monthItemId,
					type: payment.kind === "income" ? "income" : "expense",
					accountId,
					categoryId: payment.categoryId,
				});
				await this.repository.markPaid(claim, { transactionId: tx.id });
			}
		} catch (error) {
			await this.repository.deleteEventById(claim);
			throw error;
		}
		return this.occurrence(userId, payment, input.dueDate);
	}

	private async claim(
		userId: string,
		paymentId: string,
		dueDate: string,
		source: PlannedEventSource,
	) {
		const [event] = await this.repository.events(
			userId,
			[paymentId],
			dueDate,
			dueDate,
		);
		this.assertNotBusy(event);
		if (event) await this.repository.deleteEventById(event.id);
		const claimed = await this.repository.claimEvent({
			userId,
			paymentId,
			dueDate,
			status: "pending",
			source,
		});
		if (!claimed)
			throw conflict("CONFIRMING", "Este pagamento já está a ser confirmado");
		return claimed;
	}

	private assertNotBusy(event: PlannedEventWithPayment | undefined) {
		if (isPaid(event))
			throw conflict("ALREADY_PAID", "Este pagamento já foi confirmado");
		if (isClaimed(event))
			throw conflict("CONFIRMING", "Este pagamento já está a ser confirmado");
	}

	async autoConfirmDue(today = todayIso()): Promise<AutoConfirmResult> {
		const byUser = new Map<string, PlannedPaymentWithPlan[]>();
		for (const p of await this.repository.listAutoConfirm())
			byUser.set(p.userId, [...(byUser.get(p.userId) ?? []), p]);
		const result: AutoConfirmResult = { confirmed: [], failed: [] };
		for (const [userId, payments] of byUser) {
			const from = new Map(payments.map((p) => [p.id, p.autoConfirmFrom!]));
			const since = addDays(today, -OVERDUE_LOOKBACK_DAYS);
			const touched = new Set(
				(
					await this.repository.events(
						userId,
						payments.map((p) => p.id),
						since,
						today,
					)
				).map((e) => `${e.paymentId}|${e.dueDate}`),
			);
			const open = (
				await this.build(userId, payments, since, today, today)
			).filter(
				(o) =>
					(o.status === "overdue" || o.status === "due") &&
					!touched.has(`${o.paymentId}|${o.dueDate}`) &&
					o.dueDate >= (from.get(o.paymentId) ?? today),
			);
			for (const o of open) {
				const ref = { userId, paymentId: o.paymentId, dueDate: o.dueDate };
				try {
					await this.confirm(
						userId,
						o.paymentId,
						{ dueDate: o.dueDate, occurredAt: autoDate(o.dueDate) },
						"auto",
					);
					result.confirmed.push(ref);
				} catch (error) {
					result.failed.push({ ...ref, error });
				}
			}
		}
		return result;
	}

	async skip(
		userId: string,
		id: string,
		dueDate: string,
	): Promise<PlannedOccurrence> {
		const payment = await this.find(userId, id);
		this.assertDue(payment, dueDate);
		const [event] = await this.repository.events(
			userId,
			[id],
			dueDate,
			dueDate,
		);
		if (isPaid(event))
			throw conflict(
				"ALREADY_PAID",
				"Este pagamento já foi confirmado; desfaça-o primeiro",
			);
		this.assertNotBusy(event);
		if (event) await this.repository.deleteEventById(event.id);
		await this.repository.insertEvent({
			userId,
			paymentId: id,
			dueDate,
			status: "skipped",
		});
		return this.occurrence(userId, payment, dueDate);
	}

	async undo(
		userId: string,
		id: string,
		dueDate: string,
	): Promise<PlannedOccurrence> {
		const payment = await this.find(userId, id);
		const [event] = await this.repository.events(
			userId,
			[id],
			dueDate,
			dueDate,
		);
		if (!event) throw notFound("Pagamento confirmado");
		if (isClaimed(event))
			throw conflict("CONFIRMING", "Este pagamento já está a ser confirmado");
		await this.repository.deleteEventById(event.id);
		if (event.transactionId)
			await this.deps.transactions.remove(userId, event.transactionId);
		if (event.transferId)
			await this.deps.transactions.removeTransfer(userId, event.transferId);
		if (event.source === "auto" && isPaid(event))
			await this.repository.insertEvent({
				userId,
				paymentId: id,
				dueDate,
				status: "skipped",
				source: "auto",
			});
		return this.occurrence(userId, payment, dueDate);
	}

	private async occurrence(
		userId: string,
		payment: PlannedPaymentWithPlan,
		dueDate: string,
	) {
		const [occurrence] = await this.build(
			userId,
			[payment],
			dueDate,
			dueDate,
			todayIso(),
		);
		return occurrence!;
	}

	private async build(
		userId: string,
		payments: PlannedPaymentWithPlan[],
		from: string,
		to: string,
		today: string,
	): Promise<PlannedOccurrence[]> {
		const events = await this.repository.events(
			userId,
			payments.map((p) => p.id),
			from,
			to,
		);
		const byKey = new Map(
			events.map((e) => [`${e.paymentId}|${e.dueDate}`, e]),
		);
		const dated = payments.flatMap((payment) =>
			dueDates(payment, from, to)
				.filter(
					(dueDate) =>
						!payment.pausedAt ||
						dueDate < payment.pausedAt ||
						byKey.has(`${payment.id}|${dueDate}`),
				)
				.map((dueDate) => ({ payment, dueDate })),
		);
		const planItemIds = [
			...new Set(payments.flatMap((p) => (p.planItemId ? [p.planItemId] : []))),
		];
		const months = [...new Set(dated.map((d) => d.dueDate.slice(0, 7)))];
		const items = await this.repository.monthItems(userId, planItemIds, months);
		const itemOf = new Map(
			items.map((i) => [`${i.planItemId}|${i.month}`, i.id]),
		);

		return dated
			.map(({ payment, dueDate }) => {
				const event = byKey.get(`${payment.id}|${dueDate}`);
				const status = statusOf(dueDate, today, event);
				const paid = status === "paid" ? event?.paid : null;
				return {
					paymentId: payment.id,
					dueDate,
					status,
					daysLate: status === "overdue" ? daysBetween(dueDate, today) : 0,
					name: payment.name,
					kind: payment.kind,
					amount: payment.amount,
					accountId: payment.accountId,
					toAccountId: payment.toAccountId,
					categoryId: payment.categoryId,
					frequency: payment.frequency,
					transactionId:
						status === "paid" ? (event?.transactionId ?? null) : null,
					transferId: status === "paid" ? (event?.transferId ?? null) : null,
					paidAmount: paid?.amount ?? null,
					paidAt: paid?.occurredAt.toISOString() ?? null,
					paidAccountId: paid?.accountId ?? null,
					auto: status === "paid" && event?.source === "auto",
					monthItemId: payment.planItemId
						? (itemOf.get(`${payment.planItemId}|${dueDate.slice(0, 7)}`) ??
							null)
						: null,
				};
			})
			.sort(
				(a, b) =>
					a.dueDate.localeCompare(b.dueDate) ||
					a.name.localeCompare(b.name, "pt"),
			);
	}

	private assertDue(payment: PlannedPaymentWithPlan, dueDate: string) {
		if (dueDates(payment, dueDate, dueDate).length === 0)
			throw unprocessable(
				"NOT_A_DUE_DATE",
				"Esta data não é um vencimento deste pagamento",
			);
	}

	private async assertRefs(
		userId: string,
		input: {
			accountId?: string;
			toAccountId?: string | null;
			categoryId?: string | null;
			planItemId?: string | null;
		},
	) {
		const accountIds = [input.accountId, input.toAccountId].filter(
			(v): v is string => !!v,
		);
		if (accountIds.length)
			await this.deps.accounts.assertOwned(userId, accountIds);
		if (input.categoryId)
			await this.deps.categories.assertOwned(userId, [input.categoryId]);
		if (
			input.planItemId &&
			!(await this.repository.planItemOwned(userId, input.planItemId))
		)
			throw notFound("Item do plano");
	}

	private async find(userId: string, id: string) {
		const [row] = await this.repository.list(userId, { id });
		if (!row) throw notFound("Pagamento planeado");
		return row;
	}
}
