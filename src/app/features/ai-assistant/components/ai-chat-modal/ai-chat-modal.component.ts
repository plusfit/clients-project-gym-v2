import { Component, computed, effect, inject, signal, untracked, viewChild } from "@angular/core";
import {
	IonContent,
	IonFooter,
	IonHeader,
	IonIcon,
	IonSpinner,
	ModalController,
} from "@ionic/angular/standalone";
import { addIcons } from "ionicons";
import {
	alertCircleOutline,
	chatbubblesOutline,
	closeOutline,
	createOutline,
	lockClosedOutline,
	send,
	thumbsDown,
	thumbsDownOutline,
	thumbsUp,
	thumbsUpOutline,
} from "ionicons/icons";
import { AI_MESSAGE_MAX_LENGTH, AiMessage } from "../../interfaces/ai-chat.interface";
import { AiChatStore } from "../../services/ai-chat.store";
import { messageSegments } from "../../utils/message-segments";
import { AiActionCardComponent } from "../ai-action-card/ai-action-card.component";

@Component({
	selector: "app-ai-chat-modal",
	templateUrl: "./ai-chat-modal.component.html",
	styleUrls: ["./ai-chat-modal.component.scss"],
	standalone: true,
	imports: [
		IonContent,
		IonFooter,
		IonHeader,
		IonIcon,
		IonSpinner,
		AiActionCardComponent,
	],
})
export class AiChatModalComponent {
	protected readonly chat = inject(AiChatStore);
	private readonly modalController = inject(ModalController);
	private readonly content = viewChild.required(IonContent);

	protected readonly maxLength = AI_MESSAGE_MAX_LENGTH;
	protected readonly quickQuestions = [
		{ label: "Horarios libres hoy", message: "¿Qué horarios libres hay hoy?" },
		{ label: "Mi rutina", message: "¿Cuál es mi rutina?" },
		{ label: "Estado de mi plan", message: "¿Cuál es el estado de mi plan?" },
	];
	/** Quick questions are offered each time the chat opens, until the client writes something */
	private readonly askedSinceOpen = signal(false);

	protected readonly thread = computed(() =>
		this.chat.messages().map((message) => ({
			message,
			segments:
				message.role === "assistant" ? messageSegments(message.content) : [{ text: message.content, bold: false }],
		})),
	);
	protected readonly showQuickQuestions = computed(() => {
		// A decision waiting at the end of the conversation comes first
		const isDeciding = this.chat.messages().slice(-1)[0]?.pendingAction?.status === "pending";
		return this.chat.canSend() && !this.askedSinceOpen() && !this.chat.draft() && !isDeciding;
	});
	protected readonly hint = computed(() => {
		const length = this.chat.draft().length;
		if (length >= AI_MESSAGE_MAX_LENGTH - 200) return `${length} de ${AI_MESSAGE_MAX_LENGTH} caracteres`;
		const remaining = this.chat.usage()?.remaining;
		if (!remaining || remaining > 5) return null;
		return remaining === 1 ? "Te queda 1 mensaje por hoy" : `Te quedan ${remaining} mensajes por hoy`;
	});

	private lastMessageId: string | undefined;

	constructor() {
		addIcons({
			alertCircleOutline,
			chatbubblesOutline,
			closeOutline,
			createOutline,
			lockClosedOutline,
			send,
			thumbsDown,
			thumbsDownOutline,
			thumbsUp,
			thumbsUpOutline,
		});

		this.chat.error.set(null);
		this.chat.loadHistory();

		// Follow the conversation, but stay put when only a card or the feedback of a message changes
		effect(() => {
			const lastMessageId = this.chat.messages().slice(-1)[0]?.id;
			const isFirstRender = this.lastMessageId === undefined;
			if (lastMessageId === this.lastMessageId) return;
			this.lastMessageId = lastMessageId;
			untracked(() => this.scrollToEnd(!isFirstRender));
		});
	}

	protected close(): void {
		this.modalController.dismiss();
	}

	protected submit(event: Event): void {
		event.preventDefault();
		this.send(this.chat.draft());
	}

	protected send(text: string): void {
		if (!text.trim() || !this.chat.canSend()) return;
		this.askedSinceOpen.set(true);
		this.chat.send(text);
	}

	protected startOver(): void {
		this.askedSinceOpen.set(false);
		this.chat.reset();
	}

	protected onKeydown(event: KeyboardEvent): void {
		if (event.key !== "Enter" || event.shiftKey) return;
		event.preventDefault();
		// keyCode 229: Safari confirms an IME composition after clearing isComposing
		if (event.isComposing || event.keyCode === 229) return;
		this.send(this.chat.draft());
	}

	protected cardError(message: AiMessage): string | null {
		const error = this.chat.actionError();
		return error && error.id === message.pendingAction?.id ? error.text : null;
	}

	protected cardRunning(message: AiMessage): "confirm" | "cancel" | null {
		const running = this.chat.runningAction();
		return running && running.id === message.pendingAction?.id ? running.type : null;
	}

	private scrollToEnd(animated: boolean): void {
		const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		// Wait for the new message to be laid out
		setTimeout(() => this.content().scrollToBottom?.(animated && !reducedMotion ? 250 : 0), 50);
	}
}
