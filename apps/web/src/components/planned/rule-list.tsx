import type { PlannedPayment } from "@wallet/shared";
import { cn } from "@wallet/ui/lib/utils";
import {
	dateLabel,
	describeEnd,
	describeRule,
	PLANNED_STATUS_META,
} from "@/components/planned/utils";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { money } from "@/utils/format";

const ORDER = { active: 0, paused: 1, ended: 2 } as const;

export function RuleList({
	rules,
	selectedId,
	routeOf,
	onSelect,
}: {
	rules: PlannedPayment[];
	selectedId?: string | null;
	routeOf: (rule: PlannedPayment) => string;
	onSelect: (id: string) => void;
}) {
	const sorted = [...rules].sort(
		(a, b) =>
			ORDER[a.status] - ORDER[b.status] ||
			(a.nextDueDate ?? "9999").localeCompare(b.nextDueDate ?? "9999") ||
			a.name.localeCompare(b.name, "pt"),
	);
	return (
		<Card className="overflow-hidden">
			{sorted.length === 0 ? (
				<p className="text-dim px-3.5 py-9 text-center">Ainda sem regras.</p>
			) : null}
			{sorted.map((rule) => {
				const status = PLANNED_STATUS_META[rule.status];
				const sign =
					rule.kind === "income" ? "+" : rule.kind === "expense" ? "−" : "";
				return (
					<button
						key={rule.id}
						type="button"
						aria-pressed={rule.id === selectedId}
						onClick={() => onSelect(rule.id)}
						className={cn(
							"border-hover hover:bg-hover max-md:border-line flex w-full cursor-pointer items-center gap-3 border-b px-3.5 py-2.5 text-left last:border-0 max-md:min-h-16",
							rule.id === selectedId && "bg-hover",
							rule.status === "ended" && "opacity-70",
						)}
					>
						<span className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="flex min-w-0 items-center gap-2">
								<span className="truncate font-medium max-md:text-[15px]">
									{rule.name}
								</span>
								<Pill tone={status.tone}>{status.label}</Pill>
							</span>
							<span className="text-dim truncate text-xs">
								{describeRule(rule)} · {describeEnd(rule)}
							</span>
							<span className="num text-dim truncate text-[11px] max-md:font-sans max-md:text-xs">
								{routeOf(rule)}
							</span>
						</span>
						<span className="flex shrink-0 flex-col items-end gap-1">
							<span
								className={cn(
									"num text-sm max-md:text-[15px] max-md:font-semibold",
									rule.kind === "income" && "text-money",
								)}
							>
								{sign}
								{money(rule.amount)}
							</span>
							<span className="num text-dim text-[11px]">
								{rule.nextDueDate
									? `próxima ${dateLabel(rule.nextDueDate, false)}`
									: rule.status === "paused"
										? "pausada"
										: "sem datas"}
							</span>
						</span>
					</button>
				);
			})}
		</Card>
	);
}
