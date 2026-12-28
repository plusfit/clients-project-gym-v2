import { HttpErrorResponse, provideHttpClient } from "@angular/common/http";
import { HttpTestingController, TestRequest, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed, fakeAsync, tick } from "@angular/core/testing";
import { INLINE_ERRORS } from "@core/interceptors/inline-errors.context";
import { User } from "@feature/auth/interfaces/user.interface";
import { AuthService } from "@feature/auth/services/auth.service";
import { Logout, UpdateUser } from "@feature/auth/state/auth.actions";
import { AuthState } from "@feature/auth/state/auth.state";
import { UserPlanService } from "@feature/profile/services/user-plan.service";
import { ScheduleFacadeService } from "@feature/schedule/services/schedule-facade.service";
import { NgxsModule, Store } from "@ngxs/store";
import { NEVER, of } from "rxjs";
import { AiMessage, AiPendingAction } from "../interfaces/ai-chat.interface";
import { aiErrorMessage } from "../utils/ai-error-message";
import { AiChatStore } from "./ai-chat.store";

const usage = { used: 3, limit: 40, remaining: 37 };
const action: AiPendingAction = {
	id: "a1",
	status: "pending",
	operations: [{ type: "enroll", scheduleId: "s1", summary: "Lunes 18:00" }],
	expiresAt: "2999-01-01T00:00:00.000Z",
};
const reply = (id: string, extra: Partial<AiMessage> = {}): AiMessage => ({
	id,
	role: "assistant",
	content: `reply ${id}`,
	createdAt: "2026-01-01T00:00:00.000Z",
	...extra,
});

describe("AiChatStore", () => {
	let backend: HttpTestingController;
	let ngxs: Store;
	let schedules: jasmine.SpyObj<ScheduleFacadeService>;
	let userPlan: jasmine.SpyObj<UserPlanService>;
	let chat: AiChatStore;

	beforeEach(() => {
		sessionStorage.removeItem("aiChatDraft");
		schedules = jasmine.createSpyObj<ScheduleFacadeService>("ScheduleFacadeService", ["loadSchedules"]);
		userPlan = jasmine.createSpyObj<UserPlanService>("UserPlanService", { getAvailableDays: of(null) });
		TestBed.configureTestingModule({
			imports: [NgxsModule.forRoot([AuthState])],
			providers: [
				provideHttpClient(),
				provideHttpClientTesting(),
				{ provide: AuthService, useValue: { logout: () => NEVER } },
				{ provide: ScheduleFacadeService, useValue: schedules },
				{ provide: UserPlanService, useValue: userPlan },
			],
		});
		backend = TestBed.inject(HttpTestingController);
		ngxs = TestBed.inject(Store);
	});

	afterEach(() => {
		backend.verify();
		sessionStorage.removeItem("aiChatDraft");
	});

	const signIn = (id: string) => ngxs.dispatch(new UpdateUser({ _id: id } as User));
	const expect$ = (method: string, path: string): TestRequest =>
		backend.expectOne((request) => request.method === method && request.url.endsWith(`/ai${path}`));
	const ok = (request: TestRequest, data: object) => request.flush({ success: true, data });
	const fail = (request: TestRequest, status: number, message = "Mensaje del servidor") =>
		request.flush({ success: false, data: { message } }, { status, statusText: "error" });
	const flushHistory = (messages: AiMessage[] = [], currentUsage = usage) =>
		ok(expect$("GET", "/history"), { assistantName: "Coach", messages, usage: currentUsage });

	function start(messages: AiMessage[] = []): void {
		signIn("u1");
		chat = TestBed.inject(AiChatStore);
		chat.loadHistory();
		flushHistory(messages);
	}

	const contents = () => chat.messages().map(({ content }) => content);
	const cards = () => chat.messages().map(({ pendingAction }) => pendingAction?.status);

	it("loads the history and marks its requests as inline", () => {
		signIn("u1");
		chat = TestBed.inject(AiChatStore);
		chat.loadHistory();
		const request = expect$("GET", "/history");
		expect(request.request.context.get(INLINE_ERRORS)).toBeTrue();
		expect(chat.canSend()).toBeFalse();

		ok(request, { assistantName: "Coach", messages: [reply("m1")], usage });

		expect(chat.assistantName()).toBe("Coach");
		expect(contents()).toEqual(["reply m1"]);
		expect(chat.canSend()).toBeTrue();
	});

	it("tells the replies that arrive live from the history, and forgets them on reset", () => {
		start([reply("m1")]);
		expect(chat.arrivedIds()).toEqual([]);

		chat.send("hola");
		ok(expect$("POST", "/chat"), { message: reply("m2"), usage });
		expect(chat.arrivedIds()).toEqual(["m2"]);

		chat.reset();
		ok(expect$("POST", "/reset"), { messages: [], usage });
		expect(chat.arrivedIds()).toEqual([]);
	});

	it("shows the first history error and lets the client retry", () => {
		signIn("u1");
		chat = TestBed.inject(AiChatStore);
		chat.loadHistory();
		fail(expect$("GET", "/history"), 503);
		expect(chat.error()).toBe("Mensaje del servidor");

		chat.retryHistory();
		expect(chat.error()).toBeNull();
		flushHistory();
		expect(chat.loaded()).toBeTrue();
	});

	it("reports a 403 on the first history as no access, until the account gets it", () => {
		signIn("u1");
		chat = TestBed.inject(AiChatStore);
		chat.loadHistory();
		fail(expect$("GET", "/history"), 403, "Forbidden resource");

		expect([chat.accessDenied(), chat.canSend(), chat.error()] as unknown[]).toEqual([true, false, null]);

		chat.loadHistory();
		flushHistory();
		expect([chat.accessDenied(), chat.canSend()]).toEqual([false, true]);
	});

	const requests: [string, () => void, string][] = [
		["a history refresh", () => chat.loadHistory(), "/history"],
		["a message", () => chat.send("hola"), "/chat"],
		["a new conversation", () => chat.reset(), "/reset"],
		["a confirmation", () => chat.confirmAction("a1"), "/actions/a1/confirm"],
		["a cancellation", () => chat.cancelAction("a1"), "/actions/a1/cancel"],
		["feedback", () => chat.toggleFeedback(chat.messages()[0], "up"), "/messages/m1/feedback"],
	];
	for (const [name, act, path] of requests) {
		it(`blocks the chat when ${name} gets a 403`, fakeAsync(() => {
			start([reply("m1", { pendingAction: action })]);
			act();
			fail(expect$(path === "/history" ? "GET" : "POST", path), 403);
			tick(60000);

			expect([chat.accessDenied(), chat.canSend(), chat.busy()]).toEqual([true, false, false]);
			expect([chat.error(), chat.actionError()]).toEqual([null, null]);
			if (path === "/chat") expect(chat.draft()).toBe("hola");
		}));
	}

	it("forgets the missing access when another client signs in", () => {
		start();
		chat.loadHistory();
		fail(expect$("GET", "/history"), 403);
		signIn("u2");

		expect(chat.accessDenied()).toBeFalse();
	});

	it("sends a trimmed message, blocks a second one and shows the reply", () => {
		start();
		chat.setDraft("  hola  ");
		chat.send(chat.draft());
		chat.send("otra");

		const request = expect$("POST", "/chat");
		expect(request.request.body).toEqual({ message: "hola" });
		expect(contents()).toEqual(["hola"]);
		expect(chat.draft()).toBe("");
		ok(request, { message: reply("m1"), usage: { used: 40, limit: 40, remaining: 0 } });

		expect(contents()).toEqual(["hola", "reply m1"]);
		expect(chat.limitReached()).toBeTrue();
		expect(chat.canSend()).toBeFalse();
		expect(sessionStorage.getItem("aiChatDraft")).toBeNull();
	});

	it("gives the text back when a send fails", () => {
		start();
		chat.send("hola");
		chat.setDraft("y otra cosa");
		fail(expect$("POST", "/chat"), 503);

		expect(contents()).toEqual([]);
		expect(chat.draft()).toBe("hola\ny otra cosa");
		expect(chat.error()).toBe("Mensaje del servidor");
		expect(chat.sending()).toBeFalse();
	});

	it("reads the real usage from the server after a 429", () => {
		start();
		chat.send("hola");
		expect$("POST", "/chat").flush({ success: false, data: "Límite diario" }, { status: 429, statusText: "error" });
		expect(chat.error()).toBe("Límite diario");
		flushHistory([], { used: 40, limit: 40, remaining: 0 });

		expect(chat.limitReached()).toBeTrue();
		expect(chat.draft()).toBe("hola");
	});

	it("restores the draft and reopens the chat after the 401 reload, for the same client only", () => {
		start();
		chat.send("hola");
		fail(expect$("POST", "/chat"), 401);
		const stored = sessionStorage.getItem("aiChatDraft") as string;

		const reload = (userId: string) => {
			chat.cleared$.next();
			sessionStorage.setItem("aiChatDraft", stored);
			signIn(userId);
			return TestBed.runInInjectionContext(() => new AiChatStore());
		};
		const same = reload("u1");
		expect([same.draft(), same.consumeReopen(), same.consumeReopen()]).toEqual(["hola", true, false]);

		const other = reload("u2");
		expect([other.draft(), other.consumeReopen()]).toEqual(["", false]);
		expect(sessionStorage.getItem("aiChatDraft")).toBeNull();
	});

	it("drops a restored draft that the server had already received", () => {
		sessionStorage.setItem("aiChatDraft", JSON.stringify({ userId: "u1", text: "hola", reopen: false }));
		start([reply("m0", { role: "user", content: "hola" }), reply("m1")]);

		expect(chat.draft()).toBe("");
	});

	it("starts a new conversation", () => {
		start([reply("m1")]);
		chat.reset();
		ok(expect$("POST", "/reset"), { messages: [], usage });

		expect(contents()).toEqual([]);
	});

	it("confirms an action once and refreshes schedules and available days", () => {
		start([reply("m1", { pendingAction: action })]);
		chat.confirmAction("a1");
		chat.confirmAction("a1");
		expect(chat.runningAction()).toEqual({ id: "a1", type: "confirm" });
		const confirmed = { ...action, status: "confirmed" as const, resultSummary: "Listo" };
		ok(expect$("POST", "/actions/a1/confirm"), {
			action: confirmed,
			message: reply("m2", { pendingAction: confirmed }),
		});

		expect(cards()).toEqual(["confirmed", undefined]);
		expect(chat.runningAction()).toBeNull();
		expect(schedules.loadSchedules).toHaveBeenCalledTimes(1);
		expect(userPlan.getAvailableDays).toHaveBeenCalledOnceWith("u1");
	});

	it("cancels an action without refreshing the app", () => {
		start([reply("m1", { pendingAction: action })]);
		chat.cancelAction("a1");
		ok(expect$("POST", "/actions/a1/cancel"), { action: { ...action, status: "cancelled" } });

		expect(cards()).toEqual(["cancelled"]);
		expect(schedules.loadSchedules).not.toHaveBeenCalled();
	});

	it("takes the state from the history when a confirmation gets no answer but did run", fakeAsync(() => {
		start([reply("m1", { pendingAction: action })]);
		chat.confirmAction("a1");
		expect$("POST", "/actions/a1/confirm").error(new ProgressEvent("error"));
		expect(chat.actionError()?.id).toBe("a1");
		tick();
		// Still running on the server
		flushHistory([reply("m1", { pendingAction: action })]);
		expect(chat.actionError()?.id).toBe("a1");
		tick(4000);
		flushHistory([reply("m1", { pendingAction: { ...action, status: "confirmed" } })]);

		expect(cards()).toEqual(["confirmed"]);
		expect(chat.actionError()).toBeNull();
		expect(schedules.loadSchedules).toHaveBeenCalledTimes(1);
		tick(60000);
	}));

	it("refreshes the app when reopening shows an action that finished meanwhile", () => {
		start([reply("m1", { pendingAction: action })]);
		chat.loadHistory();
		flushHistory([reply("m1", { pendingAction: { ...action, status: "confirmed" } })]);
		chat.loadHistory();
		flushHistory([reply("m1", { pendingAction: { ...action, status: "confirmed" } })]);

		expect(schedules.loadSchedules).toHaveBeenCalledTimes(1);
	});

	it("keeps the card and its error when the action is still pending after a failure", fakeAsync(() => {
		start([reply("m1", { pendingAction: action })]);
		chat.confirmAction("a1");
		fail(expect$("POST", "/actions/a1/confirm"), 409);
		for (let attempt = 0; attempt < 4; attempt++) {
			tick(attempt && 4000);
			flushHistory([reply("m1", { pendingAction: action })]);
		}
		tick(60000);

		expect(cards()).toEqual(["pending"]);
		expect(chat.actionError()).toEqual({ id: "a1", text: "Mensaje del servidor" });
		expect(schedules.loadSchedules).not.toHaveBeenCalled();
	}));

	it("toggles feedback and reverts it when saving fails", () => {
		start([reply("m1")]);
		chat.toggleFeedback(chat.messages()[0], "up");
		const first = expect$("POST", "/messages/m1/feedback");
		expect(first.request.body).toEqual({ feedback: "up" });
		ok(first, { message: reply("m1", { feedback: "up" }) });
		expect(chat.messages()[0].feedback).toBe("up");

		chat.toggleFeedback(chat.messages()[0], "up");
		const second = expect$("POST", "/messages/m1/feedback");
		expect(second.request.body).toEqual({ feedback: null });
		fail(second, 503);
		expect(chat.messages()[0].feedback).toBe("up");
	});

	it("wipes everything on logout and ignores the reply that was on its way", () => {
		start([reply("m1")]);
		const cleared = jasmine.createSpy("cleared");
		chat.cleared$.subscribe(cleared);
		chat.send("hola");
		const pending = expect$("POST", "/chat");

		ngxs.dispatch(new Logout());

		expect(pending.cancelled).toBeTrue();
		expect(cleared).toHaveBeenCalled();
		expect([contents(), chat.draft(), chat.usage(), chat.loaded(), chat.sending()] as unknown[]).toEqual([
			[],
			"",
			null,
			false,
			false,
		]);
		expect(sessionStorage.getItem("aiChatDraft")).toBeNull();
	});

	it("wipes everything when another client signs in", () => {
		start([reply("m1")]);
		chat.setDraft("privado");
		signIn("u2");

		expect([contents(), chat.draft()] as unknown[]).toEqual([[], ""]);
	});
});

describe("aiErrorMessage", () => {
	const http = (status: number, error?: unknown) => new HttpErrorResponse({ status, error });

	it("prefers the backend message and never shows technical text", () => {
		expect(aiErrorMessage(http(409, { data: { message: "Ya venció" } }))).toBe("Ya venció");
		expect(aiErrorMessage(http(503, { message: "Sin servicio" }))).toBe("Sin servicio");
		expect(aiErrorMessage(http(429, { data: "Límite diario" }))).toBe("Límite diario");
		expect(aiErrorMessage(http(400, { data: { message: ["message must be shorter"] } }))).toContain("No pudimos enviar");
		expect(aiErrorMessage(http(500, { message: "Internal server error" }))).toContain("Algo salió mal");
		expect(aiErrorMessage(http(0, new ProgressEvent("error")))).toContain("No hay conexión");
		expect(aiErrorMessage(new Error("boom"))).toContain("Algo salió mal");
	});
});
