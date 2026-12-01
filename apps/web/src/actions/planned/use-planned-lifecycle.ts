import type { PlannedPayment } from "@wallet/shared";
import { refreshPlanned } from "@/actions/planned/refresh-planned";
import { useApiMutation } from "@/actions/shared/use-api-mutation";
import { api } from "@/lib/api";

export type PlannedLifecycleAction = "pause" | "resume" | "end";

export const usePlannedLifecycle = () =>
	useApiMutation(
		({ id, action }: { id: string; action: PlannedLifecycleAction }) =>
			api<PlannedPayment>(`/planned-payments/${id}/${action}`, {
				method: "POST",
			}),
		refreshPlanned,
	);
