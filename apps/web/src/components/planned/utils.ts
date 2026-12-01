import {
	type OccurrenceStatus,
	type PlannedFrequency,
	type PlannedOccurrence,
	type PlannedStatus,
	type Schedule,
	weekdaysOf,
} from "@wallet/shared";
import type { PillTone } from "@/components/ui/pill";

const MONTHS = [
	"jan",
	"fev",
	"mar",
	"abr",
	"mai",
	"jun",
	"jul",
	"ago",
	"set",
	"out",
	"nov",
	"dez",
];

export const FREQUENCY_LABEL: Record<PlannedFrequency, string> = {
	once: "uma vez",
	daily: "diário",
	weekly: "semanal",
	monthly: "mensal",
	yearly: "anual",
};

export const FREQUENCY_OPTION: Record<PlannedFrequency, string> = {
	once: "Não repetir",
	daily: "Todos os dias",
	weekly: "Todas as semanas",
	monthly: "Todos os meses",
	yearly: "Todos os anos",
};

export const UNIT: Record<
	Exclude<PlannedFrequency, "once">,
	[string, string]
> = {
	daily: ["dia", "dias"],
	weekly: ["semana", "semanas"],
	monthly: ["mês", "meses"],
	yearly: ["ano", "anos"],
};

export const WEEKDAYS = [
	{ value: 1, short: "S", label: "seg" },
	{ value: 2, short: "T", label: "ter" },
	{ value: 3, short: "Q", label: "qua" },
	{ value: 4, short: "Q", label: "qui" },
	{ value: 5, short: "S", label: "sex" },
	{ value: 6, short: "S", label: "sáb" },
	{ value: 0, short: "D", label: "dom" },
] as const;

const EVERY: Record<Exclude<PlannedFrequency, "once">, string> = {
	daily: "todos os dias",
	weekly: "todas as semanas",
	monthly: "todos os meses",
	yearly: "todos os anos",
};

export function describeRule(rule: Schedule) {
	if (rule.frequency === "once") return `uma vez, a ${dateLabel(rule.startDate)}`;
	const n = Math.max(1, rule.interval ?? 1);
	const [one, many] = UNIT[rule.frequency];
	let text = n === 1 ? EVERY[rule.frequency] : `a cada ${n} ${n === 1 ? one : many}`;
	if (rule.frequency === "weekly") {
		const days = weekdaysOf(rule);
		const names = WEEKDAYS.filter((w) => days.includes(w.value)).map(
			(w) => w.label,
		);
		text += ` às ${names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names.at(-1)}` : names[0]}`;
	}
	if (rule.frequency === "monthly")
		text += rule.lastDay
			? ", no último dia"
			: `, no dia ${Number(rule.startDate.slice(8))}`;
	if (rule.frequency === "yearly")
		text += `, a ${dateLabel(rule.startDate, false)}`;
	return text;
}

export function describeEnd(rule: Schedule) {
	if (rule.maxOccurrences)
		return `termina após ${rule.maxOccurrences} ${rule.maxOccurrences === 1 ? "vez" : "vezes"}`;
	if (rule.endDate) return `termina a ${dateLabel(rule.endDate)}`;
	return "sem data de fim";
}

export const PLANNED_STATUS_META: Record<
	PlannedStatus,
	{ label: string; tone: PillTone }
> = {
	active: { label: "activa", tone: "ok" },
	paused: { label: "pausada", tone: "warn" },
	ended: { label: "terminada", tone: "neutral" },
};

export const REMIND_LABEL = (days: number | null) =>
	days === null
		? "sem lembrete"
		: days === 0
			? "no dia, 08:00"
			: `${days} ${days === 1 ? "dia" : "dias"} antes, 08:00`;

export function dayParts(iso: string) {
	const [, m, d] = iso.split("-").map(Number) as [number, number, number];
	return { day: String(d), mon: MONTHS[m - 1] ?? "" };
}

export function dateLabel(iso: string, withYear = true) {
	const [y] = iso.split("-");
	const { day, mon } = dayParts(iso);
	return withYear ? `${day} ${mon} ${y}` : `${day} ${mon}`;
}

export function statusMeta(
	o: Pick<PlannedOccurrence, "status" | "daysLate"> & { auto?: boolean },
): {
	label: string;
	tone: PillTone;
} {
	const map: Record<OccurrenceStatus, { label: string; tone: PillTone }> = {
		paid: { label: o.auto ? "pago · auto" : "pago", tone: "ok" },
		skipped: { label: "saltado", tone: "neutral" },
		overdue: {
			label: `atrasado ${o.daysLate} ${o.daysLate === 1 ? "dia" : "dias"}`,
			tone: "danger",
		},
		due: { label: "por pagar", tone: "warn" },
		scheduled: { label: "agendado", tone: "neutral" },
	};
	return map[o.status];
}

export const isOpen = (o: Pick<PlannedOccurrence, "status">) =>
	o.status === "overdue" || o.status === "due" || o.status === "scheduled";

export type GroupKey =
	| "overdue"
	| "due"
	| "month"
	| "later"
	| "paid"
	| "skipped";

export const GROUP_LABEL: Record<GroupKey, string> = {
	overdue: "Atrasados",
	due: "Próximos 7 dias",
	month: "Mais tarde este mês",
	later: "Próximos meses",
	paid: "Pagos",
	skipped: "Saltados",
};

export function groupOf(o: PlannedOccurrence, month: string): GroupKey {
	if (o.status === "scheduled")
		return o.dueDate.startsWith(month) ? "month" : "later";
	return o.status;
}
