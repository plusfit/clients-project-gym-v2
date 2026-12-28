import { HttpErrorResponse } from "@angular/common/http";
import { Injectable, computed, inject, signal } from "@angular/core";
import { Logout } from "@feature/auth/state/auth.actions";
import { AuthState } from "@feature/auth/state/auth.state";
import { UserPlanService } from "@feature/profile/services/user-plan.service";
import { ScheduleFacadeService } from "@feature/schedule/services/schedule-facade.service";
import { Actions, Store, ofActionDispatched } from "@ngxs/store";
import { EMPTY, MonoTypeOperatorFunction, Subject, Subscription, timer } from "rxjs";
import { catchError, concatMap, distinctUntilChanged, finalize, first, map, take, takeUntil } from "rxjs/operators";
import {
	AI_DEFAULT_ASSISTANT_NAME,
	AI_LOCAL_MESSAGE_PREFIX,
	AI_MESSAGE_MAX_LENGTH,
	AiFeedback,
	AiMessage,
	AiPendingAction,
	AiUsage,
} from "../interfaces/ai-chat.interface";
import { aiErrorMessage } from "../utils/ai-error-message";
import { AiChatService } from "./ai-chat.service";

const DRAFT_KEY = "aiChatDraft";

/** How often, and how many times, to ask what happened to an action whose request failed */
const RECHECK_INTERVAL_MS = 4000;
const RECHECK_ATTEMPTS = 4;

interface StoredDraft {
	userId: string;
	text: string;
	/** Set when a 401 is about to reload the page with the chat open */
	reopen: boolean;
}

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
	private restoredDraft = "";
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
				next: ({ assistantName, messages, usage }) => {
					this.assistantName.set(assistantName || AI_DEFAULT_ASSISTANT_NAME);
					this.applyHistory(messages);
					this.usage.set(usage);
					this.loaded.set(true);
					this.accessDenied.set(false);
					this.dropDeliveredDraft();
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
		const content = text.trim().slice(0, AI_MESSAGE_MAX_LENGTH);
		if (!content || !this.canSend()) return;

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

		this.api
			.sendMessage(content)
			.pipe(
				this.untilCleared(),
				finalize(() => this.sending.set(false)),
			)
			.subscribe({
				next: ({ message, usage }) => {
					this.addMessage(message);
					this.usage.set(usage);
					// Keeps whatever was typed while waiting for the reply
					this.storeDraft(this.draft());
				},
				error: (error: unknown) => {
					this.messages.update((messages) => messages.filter(({ id }) => id !== localMessage.id));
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
				finalize(() => this.runningAction.set(null)),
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
				finalize(() => this.runningAction.set(null)),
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
		this.runningAction.set({ id, type });
		return true;
	}

	/**
	 * The request may have reached the server, so the history decides which state the card shows.
	 * An action that is still running is reported as pending, hence the few extra checks.
	 */
	private failAction(id: string, error: unknown): void {
		this.runningAction.set(null);
		if (this.denyAccess(error)) return;
		this.actionError.set({ id, text: aiErrorMessage(error) });
		this.setReopenOn401(error);
		if (isStatus(error, 401)) return;

		this.historyRequest = timer(0, RECHECK_INTERVAL_MS)
			.pipe(
				take(RECHECK_ATTEMPTS),
				concatMap(() =>
					this.api.getHistory().pipe(
						catchError((historyError: unknown) => {
							this.denyAccess(historyError);
							return EMPTY;
						}),
					),
				),
				map(({ messages }) => messages),
				first((messages) => {
					const action = findAction(messages, id);
					return !!action && action.status !== "pending";
				}, null),
				this.untilCleared(),
			)
			.subscribe((messages) => {
				if (messages) this.applyHistory(messages);
			});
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
		const stored: StoredDraft = { userId: this.userId, text, reopen: this.reopen };
		sessionStorage.setItem(DRAFT_KEY, JSON.stringify(stored));
	}

	private switchUser(userId: string | null): void {
		const stored = readStoredDraft();
		this.clear();
		this.userId = userId;
		if (stored && stored.userId === userId) {
			this.reopen = stored.reopen;
			this.restoredDraft = stored.text;
			this.setDraft(stored.text);
		}
	}

	/** A page reload can interrupt a send the server did complete: that text is not a draft anymore */
	private dropDeliveredDraft(): void {
		const lastSent = [...this.messages()].reverse().find(({ role }) => role === "user")?.content;
		if (this.restoredDraft && this.draft() === this.restoredDraft && lastSent === this.restoredDraft) {
			this.setDraft("");
		}
		this.restoredDraft = "";
	}

	private clear(): void {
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
		this.restoredDraft = "";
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
