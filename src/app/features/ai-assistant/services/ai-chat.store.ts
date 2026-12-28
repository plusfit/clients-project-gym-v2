import { HttpErrorResponse } from "@angular/common/http";
import { Injectable, computed, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Logout } from "@feature/auth/state/auth.actions";
import { AuthState } from "@feature/auth/state/auth.state";
import { UserPlanService } from "@feature/profile/services/user-plan.service";
import { ScheduleFacadeService } from "@feature/schedule/services/schedule-facade.service";
import { Actions, Store, ofActionDispatched } from "@ngxs/store";
import { EMPTY, MonoTypeOperatorFunction, Subject, Subscription, defer, fromEvent, of, timer } from "rxjs";
import {
	catchError,
	concatMap,
	distinctUntilChanged,
	finalize,
	map,
	switchMap,
	take,
	takeUntil,
	takeWhile,
	tap,
} from "rxjs/operators";
import {
	AI_DEFAULT_ASSISTANT_NAME,
	AI_LOCAL_MESSAGE_PREFIX,
	AI_MESSAGE_MAX_LENGTH,
	AiFeedback,
	AiHistory,
	AiMessage,
	AiPendingAction,
	AiUsage,
} from "../interfaces/ai-chat.interface";
import { aiErrorMessage, isOutcomeUnknown } from "../utils/ai-error-message";
import { AiChatService } from "./ai-chat.service";

const DRAFT_KEY = "aiChatDraft";

/** How often, and how many times in a row, to ask what happened to a request that failed */
const RECHECK_INTERVAL_MS = 4000;
const RECHECK_ATTEMPTS = 4;

interface StoredDraft {
	userId: string;
	text: string;
	/** Set when a 401 is about to reload the page with the chat open */
	reopen: boolean;
	unconfirmed?: UnconfirmedSend | null;
}

/** A message that was sent without getting to know whether it arrived */
interface UnconfirmedSend {
	text: string;
	/** Last message known from the server before sending, to tell the new message from an older identical one */
	after: string | null;
}

const UNKNOWN_RESULT: Record<RunningAction["type"], string> = {
	confirm: "No sabemos si el cambio llegó a hacerse. Lo seguimos revisando.",
	cancel: "No sabemos si la propuesta llegó a cancelarse. Lo seguimos revisando.",
};
const STILL_PENDING = "La propuesta sigue pendiente. Podés intentarlo de nuevo.";

export interface RunningAction {
	id: string;
	type: "confirm" | "cancel";
}

/** Chat state of the signed-in client. It outlives the modal and is wiped when the client changes. */
@Injectable({
	providedIn: "root",
})
export class AiChatStore {
	private readonly api = inject(AiChatService);
	private readonly schedules = inject(ScheduleFacadeService);
	private readonly userPlan = inject(UserPlanService);

	readonly assistantName = signal(AI_DEFAULT_ASSISTANT_NAME);
	readonly messages = signal<AiMessage[]>([]);
	readonly usage = signal<AiUsage | null>(null);
	readonly loaded = signal(false);
	readonly loading = signal(false);
	readonly sending = signal(false);
	readonly resetting = signal(false);
	readonly runningAction = signal<RunningAction | null>(null);
	readonly error = signal<string | null>(null);
	readonly actionError = signal<{ id: string; text: string } | null>(null);
	readonly draft = signal("");
	/** Replies received live, oldest first, as opposed to the ones read from the history */
	readonly arrivedIds = signal<string[]>([]);
	/** The account may not use the assistant (403), so retrying cannot help */
	readonly accessDenied = signal(false);

	readonly busy = computed(() => this.sending() || this.resetting() || this.runningAction() !== null);
	readonly limitReached = computed(() => this.usage()?.remaining === 0);
	readonly canSend = computed(() => this.loaded() && !this.busy() && !this.limitReached() && !this.accessDenied());

	/** Emits when the session ends or another client signs in */
	readonly cleared$ = new Subject<void>();

	private userId: string | null = null;
	private reopen = false;
	private unconfirmedSend: UnconfirmedSend | null = null;
	/** Off once the server answered, although the send is still checked before repeating it */
	private checksSend = false;
	private uncheckedAction: { id: string; isUnknown: boolean } | null = null;
	private historyRequest?: Subscription;
	private localMessages = 0;

	constructor() {
		inject(Store)
			.select(AuthState.getUser)
			.pipe(
				map((user) => user?._id ?? null),
				distinctUntilChanged(),
			)
			.subscribe((userId) => this.switchUser(userId));
		inject(Actions)
			.pipe(ofActionDispatched(Logout))
			.subscribe(() => this.clear());
		fromEvent(window, "online")
			.pipe(takeUntilDestroyed())
			.subscribe(() => this.checkFailedRequests());
	}

	/** True once after a page reload that interrupted an open chat */
	consumeReopen(): boolean {
		const reopen = this.reopen;
		this.setReopen(false);
		return reopen;
	}

	setDraft(text: string): void {
		this.draft.set(text);
		this.storeDraft(text);
	}

	loadHistory(): void {
		if (this.busy()) return;

		this.historyRequest?.unsubscribe();
		this.loading.set(true);
		this.historyRequest = this.api
			.getHistory()
			.pipe(
				this.untilCleared(),
				finalize(() => this.loading.set(false)),
			)
			.subscribe({
				next: (history) => {
					this.assistantName.set(history.assistantName || AI_DEFAULT_ASSISTANT_NAME);
					this.applyHistory(history.messages);
					this.usage.set(history.usage);
					this.loaded.set(true);
					this.accessDenied.set(false);
					this.settleFailedRequests(history);
					this.checkFailedRequests();
				},
				error: (error: unknown) => {
					// A failed background refresh keeps the conversation already on screen
					if (this.denyAccess(error)) return;
					if (this.loaded()) this.setReopenOn401(error);
					else this.fail(error);
				},
			});
	}

	/** Loads the first history, clearing the error that is being retried */
	retryHistory(): void {
		this.error.set(null);
		this.loadHistory();
	}

	send(text: string): void {
		const content = text.trim();
		if (!content || content.length > AI_MESSAGE_MAX_LENGTH || !this.canSend()) return;

		this.historyRequest?.unsubscribe();
		this.error.set(null);
		this.sending.set(true);
		const localMessage: AiMessage = {
			id: `${AI_LOCAL_MESSAGE_PREFIX}${++this.localMessages}`,
			role: "user",
			content,
			createdAt: new Date().toISOString(),
		};
		this.messages.update((messages) => [...messages, localMessage]);
		// The stored copy stays until the server answers, in case the page reloads meanwhile
		this.draft.set("");
		this.storeDraft(content);

		const after = this.lastServerMessageId();
		let wasSent = false;
		const sendMessage$ = defer(() => {
			wasSent = true;
			this.unconfirmedSend = { text: content, after };
			this.storeDraft([content, this.draft()].filter(Boolean).join("\n"));
			return this.api.sendMessage(content);
		});
		// A previous send may have arrived after all: repeating it would spend another message
		const request$ = this.unconfirmedSend
			? this.api.getHistory().pipe(
					switchMap((history) => {
						if (!this.isDelivered(history.messages)) return sendMessage$;
						this.setDraft([content, this.draft()].filter(Boolean).join("\n"));
						this.applyHistory(history.messages);
						this.settleFailedRequests(history);
						return EMPTY;
					}),
				)
			: sendMessage$;

		request$
			.pipe(
				this.untilCleared(),
				finalize(() => {
					this.sending.set(false);
					this.checkFailedRequests();
				}),
			)
			.subscribe({
				next: ({ message, usage }) => {
					this.addMessage(message);
					this.usage.set(usage);
					this.forgetSend();
					// Keeps whatever was typed while waiting for the reply
					this.storeDraft(this.draft());
				},
				error: (error: unknown) => {
					this.messages.update((messages) => messages.filter(({ id }) => id !== localMessage.id));
					if (wasSent) {
						this.checksSend = isOutcomeUnknown(error);
						if (!this.checksSend) this.unconfirmedSend = null;
					}
					// Whatever was typed while waiting goes after the text that failed
					this.setDraft([content, this.draft()].filter(Boolean).join("\n"));
					this.fail(error);
					if (isStatus(error, 429)) {
						this.sending.set(false);
						this.loadHistory();
					}
				},
			});
	}

	reset(): void {
		if (this.busy()) return;

		this.historyRequest?.unsubscribe();
		this.error.set(null);
		this.resetting.set(true);
		this.api
			.reset()
			.pipe(
				this.untilCleared(),
				finalize(() => this.resetting.set(false)),
			)
			.subscribe({
				next: ({ messages, usage }) => {
					this.messages.set(messages);
					this.arrivedIds.set([]);
					this.usage.set(usage);
					this.actionError.set(null);
					this.uncheckedAction = null;
					this.forgetSend();
					this.storeDraft(this.draft());
				},
				error: (error: unknown) => this.fail(error),
			});
	}

	confirmAction(id: string): void {
		if (!this.startAction(id, "confirm")) return;

		this.api
			.confirmAction(id)
			.pipe(
				this.untilCleared(),
				finalize(() => this.finishAction()),
			)
			.subscribe({
				next: ({ action, message }) => {
					this.updateAction(action);
					this.addMessage(message);
					this.refreshApp();
				},
				error: (error: unknown) => this.failAction(id, error),
			});
	}

	cancelAction(id: string): void {
		if (!this.startAction(id, "cancel")) return;

		this.api
			.cancelAction(id)
			.pipe(
				this.untilCleared(),
				finalize(() => this.finishAction()),
			)
			.subscribe({
				next: ({ action }) => this.updateAction(action),
				error: (error: unknown) => this.failAction(id, error),
			});
	}

	/** Sets the feedback, or removes it when the same button is pressed again */
	toggleFeedback(message: AiMessage, feedback: AiFeedback): void {
		const next = message.feedback === feedback ? null : feedback;
		this.setFeedback(message.id, next);
		this.api
			.setFeedback(message.id, next)
			.pipe(this.untilCleared())
			.subscribe({
				error: (error: unknown) => {
					this.setFeedback(message.id, message.feedback ?? null);
					this.fail(error);
				},
			});
	}

	private startAction(id: string, type: RunningAction["type"]): boolean {
		if (this.busy()) return false;

		this.historyRequest?.unsubscribe();
		this.actionError.set(null);
		this.uncheckedAction = null;
		this.runningAction.set({ id, type });
		return true;
	}

	private finishAction(): void {
		this.runningAction.set(null);
		this.checkFailedRequests();
	}

	/** The request may have reached the server, so the history decides which state the card shows */
	private failAction(id: string, error: unknown): void {
		if (this.denyAccess(error)) return;
		const isUnknown = isOutcomeUnknown(error);
		const type = this.runningAction()?.type ?? "confirm";
		this.actionError.set({ id, text: isUnknown ? UNKNOWN_RESULT[type] : aiErrorMessage(error) });
		this.setReopenOn401(error);
		if (!isStatus(error, 401)) this.uncheckedAction = { id, isUnknown };
	}

	private hasFailedRequests(): boolean {
		return this.checksSend || this.uncheckedAction !== null;
	}

	/**
	 * Asks the server what happened to the requests that failed. The answer may take a few tries: an action that is
	 * still running is reported as pending, and a message is saved together with its reply.
	 * Without any answer they stay unknown, to be checked again when the connection returns or the chat opens.
	 */
	private checkFailedRequests(): void {
		if (this.busy() || !this.hasFailedRequests()) return;

		this.historyRequest?.unsubscribe();
		let answered = false;
		this.historyRequest = timer(0, RECHECK_INTERVAL_MS)
			.pipe(
				take(RECHECK_ATTEMPTS),
				concatMap(() =>
					this.api.getHistory().pipe(
						catchError((error: unknown) => {
							this.denyAccess(error);
							return of(null);
						}),
					),
				),
				tap((history) => {
					answered = history !== null;
					if (history) this.settleFailedRequests(history);
				}),
				takeWhile(() => this.hasFailedRequests() && !this.accessDenied()),
				this.untilCleared(),
			)
			.subscribe({ complete: () => this.finishCheck(answered) });
	}

	private finishCheck(answered: boolean): void {
		const action = this.uncheckedAction;
		if (answered) this.checksSend = false;
		if (answered && action?.isUnknown) this.actionError.set({ id: action.id, text: STILL_PENDING });
		if (answered || !action?.isUnknown) this.uncheckedAction = null;
	}

	/** Closes the failed requests whose result is already in the history */
	private settleFailedRequests({ messages, usage }: AiHistory): void {
		const actionStatus = findAction(messages, this.uncheckedAction?.id)?.status;
		const isResolved = !!actionStatus && actionStatus !== "pending";
		const isDelivered = this.isDelivered(messages);
		if (!isResolved && !isDelivered) return;

		this.applyHistory(messages);
		this.usage.set(usage);
		if (isResolved) this.uncheckedAction = null;
		if (isDelivered) this.dropDeliveredText();
	}

	/** A turn that failed on the server leaves the message without a reply, which does not count */
	private isDelivered(messages: AiMessage[]): boolean {
		if (!this.unconfirmedSend) return false;
		const { text, after } = this.unconfirmedSend;
		const lastKnown = messages.findIndex(({ id }) => id === after);
		if (after !== null && lastKnown < 0) return false;
		const newer = messages.slice(lastKnown + 1);
		const sent = newer.findIndex(({ role, content }) => role === "user" && content === text);
		return sent >= 0 && newer.slice(sent + 1).some(({ role }) => role === "assistant");
	}

	/** Takes the delivered text out of the draft and keeps whatever was written after it */
	private dropDeliveredText(): void {
		const text = this.unconfirmedSend?.text ?? "";
		const draft = this.draft();
		this.forgetSend();
		this.error.set(null);
		if (draft === text) this.setDraft("");
		else if (draft.startsWith(`${text}\n`)) this.setDraft(draft.slice(text.length + 1));
		else this.storeDraft(draft);
	}

	private forgetSend(): void {
		this.unconfirmedSend = null;
		this.checksSend = false;
	}

	private lastServerMessageId(): string | null {
		const known = this.messages().filter(({ id }) => !id.startsWith(AI_LOCAL_MESSAGE_PREFIX));
		return known.slice(-1)[0]?.id ?? null;
	}

	/** Shows the server's conversation, reacting to actions that were resolved out of sight */
	private applyHistory(messages: AiMessage[]): void {
		const resolved = this.messages()
			.filter(({ pendingAction }) => pendingAction?.status === "pending")
			.map(({ pendingAction }) => findAction(messages, pendingAction?.id))
			.filter((action) => action && action.status !== "pending");
		this.messages.set(withOneCardPerAction(messages));

		if (resolved.some((action) => action?.id === this.actionError()?.id)) this.actionError.set(null);
		if (resolved.some((action) => action?.status === "confirmed")) this.refreshApp();
	}

	private refreshApp(): void {
		this.schedules.loadSchedules();
		if (this.userId) this.userPlan.getAvailableDays(this.userId).subscribe();
	}

	private addMessage(message: AiMessage): void {
		this.arrivedIds.update((ids) => [...ids, message.id]);
		this.messages.update((messages) =>
			withOneCardPerAction([...messages.filter(({ id }) => id !== message.id), message]),
		);
	}

	private updateAction(action: AiPendingAction): void {
		this.messages.update((messages) =>
			messages.map((message) =>
				message.pendingAction?.id === action.id ? { ...message, pendingAction: action } : message,
			),
		);
	}

	private setFeedback(id: string, feedback: AiFeedback | null): void {
		this.messages.update((messages) =>
			messages.map((message) => (message.id === id ? { ...message, feedback: feedback ?? undefined } : message)),
		);
	}

	private fail(error: unknown): void {
		if (this.denyAccess(error)) return;
		this.error.set(aiErrorMessage(error));
		this.setReopenOn401(error);
	}

	private denyAccess(error: unknown): boolean {
		const denied = isStatus(error, 403);
		if (denied) this.accessDenied.set(true);
		return denied;
	}

	private setReopenOn401(error: unknown): void {
		if (isStatus(error, 401)) this.setReopen(true);
	}

	private setReopen(reopen: boolean): void {
		if (this.reopen === reopen) return;
		this.reopen = reopen;
		this.storeDraft(this.draft());
	}

	private storeDraft(text: string): void {
		if (!this.userId || (!text && !this.reopen)) {
			sessionStorage.removeItem(DRAFT_KEY);
			return;
		}
		const stored: StoredDraft = {
			userId: this.userId,
			text,
			reopen: this.reopen,
			unconfirmed: this.unconfirmedSend,
		};
		sessionStorage.setItem(DRAFT_KEY, JSON.stringify(stored));
	}

	private switchUser(userId: string | null): void {
		const stored = readStoredDraft();
		this.clear();
		this.userId = userId;
		if (stored && stored.userId === userId) {
			this.reopen = stored.reopen;
			// A page reload can interrupt a send that the server did complete
			this.unconfirmedSend = stored.unconfirmed ?? null;
			this.checksSend = this.unconfirmedSend !== null;
			this.setDraft(stored.text);
		}
	}

	private clear(): void {
		// First, so that nothing that ends now checks on behalf of the next client
		this.forgetSend();
		this.uncheckedAction = null;
		this.cleared$.next();
		this.assistantName.set(AI_DEFAULT_ASSISTANT_NAME);
		this.messages.set([]);
		this.arrivedIds.set([]);
		this.usage.set(null);
		this.loaded.set(false);
		this.accessDenied.set(false);
		this.error.set(null);
		this.actionError.set(null);
		this.reopen = false;
		this.setDraft("");
	}

	/** Drops responses that belong to a client who already signed out */
	private untilCleared<T>(): MonoTypeOperatorFunction<T> {
		return takeUntil(this.cleared$);
	}
}

function isStatus(error: unknown, status: number): boolean {
	return error instanceof HttpErrorResponse && error.status === status;
}

function findAction(messages: AiMessage[], id?: string): AiPendingAction | undefined {
	return messages.find(({ pendingAction }) => pendingAction && pendingAction.id === id)?.pendingAction;
}

/** An action is shown once, in the message that proposed it */
function withOneCardPerAction(messages: AiMessage[]): AiMessage[] {
	const seen = new Set<string>();
	return messages.map((message) => {
		const id = message.pendingAction?.id;
		if (!id) return message;
		if (seen.has(id)) return { ...message, pendingAction: undefined };
		seen.add(id);
		return message;
	});
}

function readStoredDraft(): StoredDraft | null {
	try {
		return JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") as StoredDraft | null;
	} catch {
		return null;
	}
}
