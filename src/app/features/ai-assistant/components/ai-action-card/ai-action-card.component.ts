import { DatePipe } from "@angular/common";
import { Component, ElementRef, computed, effect, input, output, signal, viewChild } from "@angular/core";
import { IonButton, IonIcon, IonSpinner } from "@ionic/angular/standalone";
import { addIcons } from "ionicons";
import {
	addCircleOutline,
	alertCircleOutline,
	calendarOutline,
	checkmarkCircleOutline,
	closeCircleOutline,
	removeCircleOutline,
	timeOutline,
} from "ionicons/icons";
import { AiActionStatus, AiPendingAction } from "../../interfaces/ai-chat.interface";

const STATUS_VIEW: Record<AiActionStatus, { title: string; icon: string }> = {
	pending: { title: "¿Confirmás el cambio?", icon: "calendar-outline" },
	confirmed: { title: "Cambio confirmado", icon: "checkmark-circle-outline" },
	cancelled: { title: "Cambio cancelado", icon: "close-circle-outline" },
	expired: { title: "La propuesta venció", icon: "time-outline" },
	failed: { title: "No se pudo hacer el cambio", icon: "alert-circle-outline" },
};

const FALLBACK_SUMMARY: Partial<Record<AiActionStatus, string>> = {
	cancelled: "Tus horarios quedaron como estaban.",
	expired: "Pedísela de nuevo al asistente si todavía la querés.",
};

/** setTimeout overflows above this delay and would fire at once */
const MAX_DELAY = 2 ** 31 - 1;

/** Schedule changes proposed by the assistant, waiting for the client's decision or showing its result */
@Component({
	selector: "app-ai-action-card",
	templateUrl: "./ai-action-card.component.html",
	styleUrls: ["./ai-action-card.component.scss"],
	standalone: true,
	imports: [DatePipe, IonButton, IonIcon, IonSpinner],
})
export class AiActionCardComponent {
	readonly action = input.required<AiPendingAction>();
	readonly running = input<"confirm" | "cancel" | null>(null);
	readonly disabled = input(false);
	readonly error = input<string | null>(null);

	readonly confirm = output<void>();
	readonly cancel = output<void>();

	private readonly heading = viewChild.required<ElementRef<HTMLElement>>("heading");
	private readonly timedOut = signal(false);
	/** The result only celebrates for the client who has just decided, not when read from the history */
	protected readonly decided = signal(false);

	readonly status = computed<AiActionStatus>(() => {
		const { status } = this.action();
		return status === "pending" && this.timedOut() && !this.running() ? "expired" : status;
	});
	readonly view = computed(() => STATUS_VIEW[this.status()]);
	readonly summary = computed(() => this.action().resultSummary || FALLBACK_SUMMARY[this.status()]);

	constructor() {
		addIcons({
			addCircleOutline,
			alertCircleOutline,
			calendarOutline,
			checkmarkCircleOutline,
			closeCircleOutline,
			removeCircleOutline,
			timeOutline,
		});

		// Turns the card into "expired" while it is on screen, without waiting for the server
		effect((onCleanup) => {
			const { status, expiresAt } = this.action();
			const remaining = new Date(expiresAt).getTime() - Date.now();
			this.timedOut.set(remaining <= 0);
			if (status !== "pending" || !(remaining > 0)) return;
			const timer = setTimeout(() => this.timedOut.set(true), Math.min(remaining, MAX_DELAY));
			onCleanup(() => clearTimeout(timer));
		});
	}

	decide(decision: "confirm" | "cancel"): void {
		this.decided.set(true);
		// The buttons are about to be disabled and removed: keep the focus inside the card
		this.heading().nativeElement.focus();
		if (decision === "confirm") this.confirm.emit();
		else this.cancel.emit();
	}
}
