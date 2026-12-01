import {
	addDays,
	nextDueDates,
	type PlannedFrequency,
	type PlannedKind,
	type PlannedPayment,
	type Schedule,
	todayIso,
	weekdayOf,
} from "@wallet/shared";
import { Button } from "@wallet/ui/components/button";
import { Input } from "@wallet/ui/components/input";
import { useState } from "react";
import { useAccounts } from "@/actions/accounts/use-accounts";
import { useCategories } from "@/actions/categories/use-categories";
import { usePlan } from "@/actions/plan/use-plan";
import { useCreatePlannedPayment } from "@/actions/planned/use-create-planned-payment";
import { useUpdatePlannedPayment } from "@/actions/planned/use-update-planned-payment";
import {
	dateLabel,
	describeEnd,
	describeRule,
	FREQUENCY_OPTION,
	REMIND_LABEL,
	UNIT,
	WEEKDAYS,
} from "@/components/planned/utils";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { money, moneyInput, parseMoney } from "@/utils/format";

const FORM_ID = "planned-payment-form";

const REMINDERS = [
	{ value: "0", label: "No dia" },
	{ value: "1", label: "1 dia antes" },
	{ value: "3", label: "3 dias antes" },
	{ value: "none", label: "Sem" },
] as const;

const FREQUENCIES: PlannedFrequency[] = [
	"once",
	"daily",
	"weekly",
	"monthly",
	"yearly",
];

type EndMode = "never" | "date" | "count";

const KIND_LABEL: Record<PlannedKind, string> = {
	expense: "despesa",
	income: "receita",
	transfer: "transferência",
};

export function PaymentDialog({
	payment,
	onClose,
	onSaved,
}: {
	payment?: PlannedPayment;
	onClose: () => void;
	onSaved: (id: string) => void;
}) {
	const create = useCreatePlannedPayment();
	const update = useUpdatePlannedPayment();
	const accounts = (useAccounts().data ?? []).filter((a) => !a.archived);
	const allCategories = (useCategories().data ?? []).filter(
		(c) => !c.archived && !c.isSystem,
	);
	const [kind, setKind] = useState<PlannedKind>(payment?.kind ?? "expense");
	const [name, setName] = useState(payment?.name ?? "");
	const [amount, setAmount] = useState(
		payment ? moneyInput(payment.amount) : "",
	);
	const [startDate, setStartDate] = useState(
		payment?.startDate ?? addDays(todayIso(), 1),
	);
	const [accountId, setAccountId] = useState(payment?.accountId ?? "");
	const [toAccountId, setToAccountId] = useState(payment?.toAccountId ?? "");
	const [categoryId, setCategoryId] = useState(payment?.categoryId ?? "");
	const [frequency, setFrequency] = useState<PlannedFrequency>(
		payment?.frequency ?? "monthly",
	);
	const [interval, setEvery] = useState(String(payment?.interval ?? 1));
	const [weekdays, setWeekdays] = useState<number[]>(payment?.weekdays ?? []);
	const [lastDay, setLastDay] = useState(payment?.lastDay ?? false);
	const [endMode, setEndMode] = useState<EndMode>(
		payment?.maxOccurrences ? "count" : payment?.endDate ? "date" : "never",
	);
	const [endDate, setEndDate] = useState(
		payment?.endDate ?? addDays(todayIso(), 365),
	);
	const [maxOccurrences, setMaxOccurrences] = useState(
		String(payment?.maxOccurrences ?? 12),
	);
	const [remind, setRemind] = useState(
		payment
			? payment.remindDays === null
				? "none"
				: String(payment.remindDays)
			: "1",
	);
	const [autoConfirm, setAutoConfirm] = useState(payment?.autoConfirm ?? false);
	const [planItemId, setPlanItemId] = useState(payment?.planItemId ?? "");
	const year = Number(startDate.slice(0, 4));
	const planItems = usePlan(year).data?.items ?? [];

	const categories = allCategories.filter((c) =>
		kind === "income" ? c.kind === "income" : c.kind === "expense",
	);
	const cents = parseMoney(amount);
	const account = accountId || accounts[0]?.id || "";
	const xitique = accounts.find((a) => /xitique|estique/i.test(a.name));
	const transfer = kind === "transfer";
	const repeats = frequency !== "once";
	const every = Math.max(1, Math.min(366, Number(interval) || 1));
	const count = Math.max(1, Number(maxOccurrences) || 1);
	const busy = create.isPending || update.isPending;
	const canSubmit =
		!!name.trim() &&
		cents !== null &&
		cents > 0 &&
		!!account &&
		(!transfer || (!!toAccountId && toAccountId !== account)) &&
		(endMode !== "date" || endDate >= startDate) &&
		!busy;

	const rule: Schedule = {
		frequency,
		startDate,
		interval: every,
		weekdays: frequency === "weekly" && weekdays.length ? weekdays : null,
		lastDay: frequency === "monthly" && lastDay,
		endDate: repeats && endMode === "date" ? endDate : null,
		maxOccurrences: repeats && endMode === "count" ? count : null,
	};
	const next = nextDueDates(rule, startDate, 5);
	const accountName = (id: string) => accounts.find((a) => a.id === id)?.name;
	const categoryName = (id: string) => {
		const c = allCategories.find((x) => x.id === id);
		const parent = allCategories.find((x) => x.id === c?.parentId);
		return c ? (parent ? `${parent.name} › ${c.name}` : c.name) : undefined;
	};
	const planItem = planItems.find((i) => i.id === planItemId);

	function changeKind(next: PlannedKind) {
		setKind(next);
		if (next !== kind) setCategoryId("");
		if (next === "income") setPlanItemId("");
	}

	function changeFrequency(next: PlannedFrequency) {
		setFrequency(next);
		if (next === "weekly" && weekdays.length === 0)
			setWeekdays([weekdayOf(startDate)]);
		if (!payment && (next === "daily" || next === "weekly"))
			setAutoConfirm(true);
	}

	function toggleWeekday(day: number) {
		setWeekdays((list) =>
			list.includes(day)
				? list.length > 1
					? list.filter((d) => d !== day)
					: list
				: [...list, day],
		);
	}

	function pickPlanItem(id: string) {
		setPlanItemId(id);
		const item = planItems.find((i) => i.id === id);
		if (!item) return;
		if (!name.trim()) setName(item.name);
		if (!amount.trim()) setAmount(moneyInput(item.amount));
		if (item.toAccountId) {
			setKind("transfer");
			setToAccountId(item.toAccountId);
		} else if (item.categoryId && !categoryId) setCategoryId(item.categoryId);
		if (item.accountId && !accountId) setAccountId(item.accountId);
	}

	function applyXitique() {
		if (!xitique) return;
		setKind("transfer");
		setToAccountId(xitique.id);
		if (!name.trim()) setName("Estique / Xitique");
	}

	const target = transfer
		? `de ${accountName(account) ?? "—"} para ${accountName(toAccountId) ?? "—"}`
		: `${kind === "income" ? "em" : "de"} ${accountName(account) ?? "—"}${categoryId ? ` · ${categoryName(categoryId)}` : ""}`;
	const sentence = repeats
		? `Esta ${KIND_LABEL[kind]} repete-se ${describeRule(rule)}, a começar a ${dateLabel(startDate)} · ${describeEnd(rule)}.`
		: `Esta ${KIND_LABEL[kind]} acontece uma vez, a ${dateLabel(startDate)}.`;

	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			title={payment ? "Editar recorrência" : "Nova recorrência"}
			description="cria a transacção em cada data · automática ou por confirmar"
			width={600}
			footer={
				<>
					<Button variant="neutral" onClick={onClose}>
						Cancelar
					</Button>
					<Button
						type="submit"
						form={FORM_ID}
						variant="primary"
						disabled={!canSubmit}
						isLoading={busy}
					>
						{payment ? "Guardar" : "Criar recorrência"}
					</Button>
				</>
			}
		>
			<form
				id={FORM_ID}
				className="flex flex-col gap-3.5"
				onSubmit={async (e) => {
					e.preventDefault();
					if (!canSubmit || cents === null) return;
					const body = {
						name: name.trim(),
						kind,
						amount: cents,
						accountId: account,
						toAccountId: transfer ? toAccountId : null,
						categoryId: transfer ? null : categoryId || null,
						frequency,
						interval: repeats ? every : 1,
						weekdays: rule.weekdays ?? null,
						lastDay: rule.lastDay ?? false,
						startDate,
						endDate: rule.endDate ?? null,
						maxOccurrences: rule.maxOccurrences ?? null,
						remindDays: remind === "none" ? null : Number(remind),
						autoConfirm,
						planItemId: kind === "income" ? null : planItemId || null,
					};
					const saved = payment
						? await update.mutateAsync({ id: payment.id, ...body })
						: await create.mutateAsync(body);
					onSaved(saved.id);
				}}
			>
				<div className="flex flex-wrap items-center gap-2">
					<Segmented
						className="flex-1"
						value={kind}
						onChange={changeKind}
						options={[
							{ value: "expense", label: "Despesa" },
							{ value: "income", label: "Receita" },
							{ value: "transfer", label: "Transferência" },
						]}
					/>
					{xitique && !payment ? (
						<Button size="sm" variant="neutral" onClick={applyXitique}>
							Xitique mensal
						</Button>
					) : null}
				</div>

				<Field label="Nome">
					<Input
						autoFocus
						placeholder={
							transfer
								? "Estique / Xitique"
								: kind === "income"
									? "Salário"
									: "Transporte, renda…"
						}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				</Field>

				<div className="grid gap-3 sm:grid-cols-2">
					<Field label="Valor (MZN)">
						<MoneyInput
							large
							value={amount}
							onChange={(e) => setAmount(e.target.value)}
						/>
					</Field>
					<Field label={repeats ? "Começa a" : "Data"}>
						<DatePicker value={startDate} onChange={setStartDate} />
					</Field>
				</div>

				<div className="grid gap-3 sm:grid-cols-2">
					<Field label={kind === "income" ? "Entra na conta" : "Sai da conta"}>
						<Select
							value={account}
							onValueChange={setAccountId}
							items={accounts.map((a) => ({
								value: a.id,
								label: `${a.name} · ${money(a.balance)}`,
							}))}
							placeholder="Escolher conta"
						/>
					</Field>
					{transfer ? (
						<Field label="Entra na conta">
							<Select
								value={toAccountId}
								onValueChange={setToAccountId}
								items={accounts
									.filter((a) => a.id !== account)
									.map((a) => ({
										value: a.id,
										label: `${a.name} · ${money(a.balance)}`,
									}))}
								placeholder="Escolher conta"
							/>
						</Field>
					) : (
						<Field label="Categoria">
							<Select
								value={categoryId}
								onValueChange={setCategoryId}
								items={[
									{ value: "", label: "Sem categoria" },
									...categories.map((c) => ({
										value: c.id,
										label: categoryName(c.id) ?? c.name,
									})),
								]}
							/>
						</Field>
					)}
				</div>

				<div className="bg-panel-2 border-line rounded-control flex flex-col gap-3 border p-3">
					<div className="grid gap-3 sm:grid-cols-[1fr_auto]">
						<Field label="Repetir">
							<Select
								value={frequency}
								onValueChange={(v) => changeFrequency(v as PlannedFrequency)}
								items={FREQUENCIES.map((f) => ({
									value: f,
									label: FREQUENCY_OPTION[f],
								}))}
							/>
						</Field>
						{repeats ? (
							<Field label="A cada">
								<div className="flex items-center gap-2">
									<Input
										type="number"
										inputMode="numeric"
										min={1}
										max={366}
										className="w-20"
										value={interval}
										onChange={(e) => setEvery(e.target.value)}
										aria-label="Intervalo"
									/>
									<span className="text-fg-2 text-sm">
										{every === 1
											? UNIT[frequency as Exclude<PlannedFrequency, "once">][0]
											: UNIT[frequency as Exclude<PlannedFrequency, "once">][1]}
									</span>
								</div>
							</Field>
						) : null}
					</div>

					{frequency === "weekly" ? (
						<Field label="Nos dias">
							<div className="flex flex-wrap gap-1.5">
								{WEEKDAYS.map((w) => {
									const on = weekdays.includes(w.value);
									return (
										<button
											key={w.value}
											type="button"
											aria-pressed={on}
											aria-label={w.label}
											onClick={() => toggleWeekday(w.value)}
											className={`flex size-9 cursor-pointer items-center justify-center rounded-full border text-sm font-medium max-md:size-10 ${on ? "bg-money text-money-ink border-money" : "bg-canvas text-fg-2 border-line-strong"}`}
										>
											{w.short}
										</button>
									);
								})}
							</div>
						</Field>
					) : null}

					{frequency === "monthly" ? (
						<label
							htmlFor="planned-last-day"
							className="flex cursor-pointer items-center justify-between gap-3"
						>
							<span className="flex flex-col gap-0.5">
								<span className="text-sm">No último dia do mês</span>
								<span className="text-dim text-xs">
									{lastDay
										? "31 jan, 28 fev, 31 mar…"
										: `dia ${Number(startDate.slice(8))}; nos meses mais curtos passa para o último dia`}
								</span>
							</span>
							<Switch
								id="planned-last-day"
								checked={lastDay}
								onCheckedChange={setLastDay}
							/>
						</label>
					) : null}

					{repeats ? (
						<Field label="Termina">
							<div className="flex flex-col gap-2">
								<Segmented
									value={endMode}
									onChange={setEndMode}
									options={[
										{ value: "never", label: "Nunca" },
										{ value: "date", label: "Numa data" },
										{ value: "count", label: "Após X vezes" },
									]}
								/>
								{endMode === "date" ? (
									<DatePicker value={endDate} onChange={setEndDate} />
								) : null}
								{endMode === "count" ? (
									<div className="flex items-center gap-2">
										<Input
											type="number"
											inputMode="numeric"
											min={1}
											className="w-24"
											value={maxOccurrences}
											onChange={(e) => setMaxOccurrences(e.target.value)}
											aria-label="Número de vezes"
										/>
										<span className="text-fg-2 text-sm">
											{count === 1 ? "vez" : "vezes"}
										</span>
									</div>
								) : null}
							</div>
						</Field>
					) : null}
				</div>

				<label
					htmlFor="planned-auto-confirm"
					className="bg-panel-2 border-line rounded-control flex cursor-pointer items-center justify-between gap-3 border px-3 py-2.5"
				>
					<span className="flex flex-col gap-0.5">
						<span className="text-sm font-medium">
							Registar automaticamente
						</span>
						<span className="text-dim text-xs">
							{autoConfirm
								? payment?.autoConfirmFrom
									? `cria a transacção sozinho em cada data desde ${dateLabel(payment.autoConfirmFrom)}`
									: "cria a transacção sozinho em cada data, a partir de hoje"
								: "cada data fica por confirmar: podes mudar o valor ou saltar"}
						</span>
					</span>
					<Switch
						id="planned-auto-confirm"
						checked={autoConfirm}
						onCheckedChange={setAutoConfirm}
					/>
				</label>

				<Field
					label="Lembrete"
					hint={REMIND_LABEL(remind === "none" ? null : Number(remind))}
				>
					<Segmented
						value={remind}
						onChange={setRemind}
						options={REMINDERS.map((r) => ({ value: r.value, label: r.label }))}
					/>
				</Field>

				{kind !== "income" ? (
					<Field
						label={`Item do plano anual ${year}`}
						hint={
							planItem
								? `confirmar marca «${planItem.name}» na lista do mês`
								: "opcional · liga cada data à lista do mês"
						}
					>
						<Select
							value={planItemId}
							onValueChange={pickPlanItem}
							items={[
								{ value: "", label: "Nenhum" },
								...planItems.map((i) => ({
									value: i.id,
									label: `${i.name} · ${money(i.amount)}`,
								})),
							]}
						/>
					</Field>
				) : null}

				<div className="bg-panel-2 border-line text-fg-2 rounded-control flex flex-col gap-2 border px-3 py-2.5 text-xs leading-relaxed">
					<span>
						{sentence} {money(cents ?? 0)} MZN {target}.
					</span>
					{next.length ? (
						<ul className="flex flex-col gap-1">
							{next.map((d) => (
								<li
									key={d}
									className="num text-dim flex justify-between text-[11px]"
								>
									<span>{dateLabel(d)}</span>
									<span>
										{kind === "income" ? "+" : kind === "expense" ? "−" : ""}
										{money(cents ?? 0)} MZN
									</span>
								</li>
							))}
						</ul>
					) : (
						<span className="text-warn">
							Não há datas com estas regras.
						</span>
					)}
				</div>
			</form>
		</Dialog>
	);
}
