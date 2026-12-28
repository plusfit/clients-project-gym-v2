import {
	Component,
	DestroyRef,
	ElementRef,
	afterNextRender,
	computed,
	effect,
	inject,
	signal,
	untracked,
	viewChild,
} from "@angular/core";
import {
	IonContent,
	IonFooter,
	IonHeader,
	IonIcon,
	ModalController,
} from "@ionic/angular/standalone";
import { addIcons } from "ionicons";
import {
	alertCircleOutline,
	barbellOutline,
	calendarOutline,
	closeOutline,
	createOutline,
	ribbonOutline,
	send,
	thumbsDown,
	thumbsDownOutline,
	thumbsUp,
	thumbsUpOutline,
} from "ionicons/icons";
import { AI_LOCAL_MESSAGE_PREFIX, AI_MESSAGE_MAX_LENGTH, AiActionStatus, AiMessage } from "../../interfaces/ai-chat.interface";
import { AiChatStore } from "../../services/ai-chat.store";
import { messageSegments } from "../../utils/message-segments";
import { revealDuration, revealPieces } from "../../utils/reveal-pieces";
import { AiActionCardComponent } from "../ai-action-card/ai-action-card.component";
import { AiMascotComponent, AiMascotState } from "../ai-mascot/ai-mascot.component";

const REVEAL_STEP_MS = 40;
const CELEBRATION_MS = 1800;
/** Distance to the end of the conversation that still counts as reading the end */
const END_MARGIN_PX = 48;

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
		AiActionCardComponent,
		AiMascotComponent,
	],
})
export class AiChatModalComponent {
	protected readonly chat = inject(AiChatStore);
	private readonly modalController = inject(ModalController);
	private readonly destroyRef = inject(DestroyRef);
	private readonly content = viewChild.required(IonContent);
	private readonly title = viewChild.required<ElementRef<HTMLElement>>("title");
	private readonly input = viewChild.required<ElementRef<HTMLElement>>("input");
	private readonly flow = viewChild.required<ElementRef<HTMLElement>>("flow");

	protected readonly maxLength = AI_MESSAGE_MAX_LENGTH;
	protected readonly quickQuestions = [
		{ icon: "calendar-outline", label: "Horarios libres hoy", message: "¿Qué horarios libres hay hoy?" },
		{ icon: "barbell-outline", label: "Mi rutina", message: "¿Cuál es mi rutina?" },
		{ icon: "ribbon-outline", label: "Estado de mi plan", message: "¿Cuál es el estado de mi plan?" },
	];
	/** Quick questions are offered each time the chat opens, until the client writes something */
	private readonly askedSinceOpen = signal(false);

	protected readonly thread = computed(() =>
		this.chat.messages().map((message, index, messages) => {
			const isAssistant = message.role === "assistant";
			const segments = isAssistant ? messageSegments(message.content) : [{ text: message.content, bold: false }];
			return {
				message,
				segments,
				text: segments.map(({ text }) => text).join(""),
				isLast: index === messages.length - 1,
				/** The mascot sits next to the last message of each group */
				hasAvatar: isAssistant && messages[index + 1]?.role !== "assistant",
			};
		}),
	);

	/** Replies that were already there when the chat opened are history: they are shown at once */
	private readonly arrivedBefore = new Set(this.chat.arrivedIds());
	private readonly liveIds = computed(
		() => new Set(this.chat.arrivedIds().filter((id) => !this.arrivedBefore.has(id))),
	);
	private readonly revealedId = signal<string | null>(null);
	private readonly revealedPieces = signal<{ id: string | null; count: number }>({ id: null, count: 0 });
	/** The reply the mascot is writing right now */
	protected readonly revealing = computed(() => {
		const last = this.thread().slice(-1)[0];
		if (!last || !this.liveIds().has(last.message.id) || last.message.id === this.revealedId()) return null;
		return prefersReducedMotion() ? null : { id: last.message.id, pieces: revealPieces(last.segments) };
	}, { equal: (a, b) => a?.id === b?.id });
	protected readonly writtenSegments = computed(() => {
		const revealing = this.revealing();
		if (!revealing) return [];
		const { id, count } = this.revealedPieces();
		return revealing.pieces.slice(0, id === revealing.id ? count : 1);
	});

	/** What the last proposal turned into while the chat was open */
	private readonly outcome = signal<"happy" | "sorry" | null>(null);
	protected readonly mascot = computed<AiMascotState>(() => {
		if (this.chat.accessDenied()) return "sorry";
		if (!this.chat.loaded()) return this.chat.error() ? "sorry" : "thinking";
		if (this.chat.busy()) return "thinking";
		if (this.outcome() === "happy") return "happy";
		if (this.revealing()) return "talking";
		return this.chat.error() || this.chat.actionError() || this.outcome() ? "sorry" : "idle";
	});
	protected readonly showQuickQuestions = computed(() => {
		// A decision waiting at the end of the conversation comes first
		const isDeciding = this.chat.messages().slice(-1)[0]?.pendingAction?.status === "pending";
		return this.chat.canSend() && !this.askedSinceOpen() && !this.chat.draft() && !isDeciding;
	});
	/** A failed text plus what was typed meanwhile can go over the limit */
	protected readonly tooLong = computed(() => this.chat.draft().trim().length > AI_MESSAGE_MAX_LENGTH);
	protected readonly hint = computed(() => {
		const length = this.chat.draft().length;
		if (length >= AI_MESSAGE_MAX_LENGTH - 200) return `${length} de ${AI_MESSAGE_MAX_LENGTH} caracteres`;
		const remaining = this.chat.usage()?.remaining;
		if (!remaining || remaining > 5) return null;
		return remaining === 1 ? "Te queda 1 mensaje por hoy" : `Te quedan ${remaining} mensajes por hoy`;
	});

	private lastMessageId: string | undefined;
	private actionStatuses = new Map<string, AiActionStatus>();
	private isGreeting = false;
	private isDestroyed = false;
	/** Off while the client reads something above */
	private followsEnd = true;

	constructor() {
		addIcons({
			alertCircleOutline,
			barbellOutline,
			calendarOutline,
			closeOutline,
			createOutline,
			ribbonOutline,
			send,
			thumbsDown,
			thumbsDownOutline,
			thumbsUp,
			thumbsUpOutline,
		});

		this.chat.error.set(null);
		this.chat.loadHistory();

		effect((onCleanup) => {
			const revealing = this.revealing();
			if (!revealing) return;
			const { id, pieces } = revealing;
			const duration = revealDuration(pieces.length);
			const step = Math.max(1, Math.ceil((pieces.length * REVEAL_STEP_MS) / duration));
			let count = step;
			untracked(() => this.revealedPieces.set({ id, count }));
			const steps = setInterval(() => this.revealedPieces.set({ id, count: (count += step) }), REVEAL_STEP_MS);
			// Ends on time even if the browser slows the steps down
			const end = setTimeout(() => this.finishReveal(), duration);
			onCleanup(() => {
				clearInterval(steps);
				clearTimeout(end);
			});
		});

		effect(() => {
			const messages = this.chat.messages();
			const isEmpty = this.chat.loaded() && !messages.length;
			untracked(() => this.updateOutcome(messages, isEmpty));
		});
		effect((onCleanup) => {
			if (this.outcome() !== "happy") return;
			const timer = setTimeout(() => this.outcome.set(null), CELEBRATION_MS);
			onCleanup(() => clearTimeout(timer));
		});

		// What the client has just sent is always shown, wherever they were reading
		effect(() => {
			const last = this.chat.messages().slice(-1)[0];
			if (last?.id === this.lastMessageId) return;
			this.lastMessageId = last?.id;
			if (last?.role === "user") this.followsEnd = true;
		});
		this.destroyRef.onDestroy(() => (this.isDestroyed = true));
		afterNextRender(() => this.followConversation());
	}

	protected close(): void {
		this.modalController.dismiss();
	}

	protected submit(event: Event): void {
		event.preventDefault();
		this.send(this.chat.draft());
	}

	protected send(text: string): void {
		if (!text.trim() || text.trim().length > AI_MESSAGE_MAX_LENGTH || !this.chat.canSend()) return;
		this.keepFocus();
		this.askedSinceOpen.set(true);
		this.outcome.set(null);
		this.finishReveal();
		this.chat.send(text);
	}

	protected startOver(): void {
		this.keepFocus();
		this.askedSinceOpen.set(false);
		this.outcome.set(null);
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

	/** Also what a tap on the conversation does: the rest of the reply appears at once */
	protected finishReveal(): void {
		const revealing = this.revealing();
		if (revealing) this.revealedId.set(revealing.id);
	}

	protected confirmAction(id: string): void {
		this.outcome.set(null);
		this.followsEnd = true;
		this.chat.confirmAction(id);
	}

	/** Messages that appeared while the chat was open; the history never animates */
	protected isLive(message: AiMessage): boolean {
		return this.liveIds().has(message.id) || message.id.startsWith(AI_LOCAL_MESSAGE_PREFIX);
	}

	protected retry(): void {
		this.keepFocus();
		this.chat.retryHistory();
	}

	/** The pressed button is about to be removed or disabled, which would drop the focus out of the chat */
	private keepFocus(): void {
		const input = this.input().nativeElement;
		if (document.activeElement === input) return;
		// On touch screens the text box would open the keyboard
		const isTouch = window.matchMedia("(pointer: coarse)").matches;
		(isTouch ? this.title().nativeElement : input).focus();
	}

	private updateOutcome(messages: AiMessage[], isEmpty: boolean): void {
		const statuses = new Map<string, AiActionStatus>();
		for (const { pendingAction: action } of messages) {
			if (!action) continue;
			statuses.set(action.id, action.status);
			if (this.actionStatuses.get(action.id) !== "pending") continue;
			if (action.status === "confirmed") this.outcome.set("happy");
			if (action.status === "failed") this.outcome.set("sorry");
		}
		this.actionStatuses = statuses;

		if (isEmpty && !this.isGreeting) this.outcome.set("happy");
		this.isGreeting = isEmpty;
	}

	/**
	 * Keeps the end of the conversation in view as it grows, before each paint, so what appears is already in its
	 * final place. Scrolling up stops it and coming back to the end resumes it.
	 */
	private async followConversation(): Promise<void> {
		const scroller = await this.content().getScrollElement?.();
		if (!scroller || this.isDestroyed) return;

		let lastTop = scroller.scrollTop;
		const onScroll = () => {
			const top = scroller.scrollTop;
			if (scroller.scrollHeight - top - scroller.clientHeight < END_MARGIN_PX) this.followsEnd = true;
			else if (top < lastTop) this.followsEnd = false;
			lastTop = top;
		};
		const resizes = new ResizeObserver(() => {
			if (this.followsEnd && this.chat.messages().length) scroller.scrollTop = scroller.scrollHeight;
		});
		scroller.addEventListener("scroll", onScroll, { passive: true });
		resizes.observe(scroller);
		resizes.observe(this.flow().nativeElement);
		this.destroyRef.onDestroy(() => {
			scroller.removeEventListener("scroll", onScroll);
			resizes.disconnect();
		});
	}
}

function prefersReducedMotion(): boolean {
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
