import { ComponentFixture, TestBed, fakeAsync, tick } from "@angular/core/testing";
import { signal } from "@angular/core";
import { ModalController } from "@ionic/angular/standalone";
import { AiActionStatus, AiMessage } from "../../interfaces/ai-chat.interface";
import { AiChatStore } from "../../services/ai-chat.store";
import { AiChatModalComponent } from "./ai-chat-modal.component";

describe("AiChatModalComponent", () => {
	let fixture: ComponentFixture<AiChatModalComponent>;
	let element: HTMLElement;

	const chat = () => ({
		assistantName: signal("Coach"),
		messages: signal<AiMessage[]>([]),
		usage: signal({ used: 1, limit: 40, remaining: 39 }),
		loaded: signal(true),
		sending: signal(false),
		runningAction: signal(null),
		error: signal<string | null>(null),
		actionError: signal(null),
		draft: signal(""),
		arrivedIds: signal<string[]>([]),
		accessDenied: signal(false),
		busy: signal(false),
		limitReached: signal(false),
		canSend: signal(true),
		loadHistory: jasmine.createSpy("loadHistory"),
		setDraft: jasmine.createSpy("setDraft"),
		send: jasmine.createSpy("send"),
		reset: jasmine.createSpy("reset"),
		confirmAction: jasmine.createSpy("confirmAction"),
	});
	let store: ReturnType<typeof chat>;

	beforeEach(() => {
		store = chat();
		TestBed.configureTestingModule({
			providers: [
				{ provide: AiChatStore, useValue: store },
				{ provide: ModalController, useValue: {} },
			],
		});
		fixture = TestBed.createComponent(AiChatModalComponent);
		fixture.detectChanges();
		element = fixture.nativeElement;
	});

	const pressEnter = (init: KeyboardEventInit = {}) => {
		const event = new KeyboardEvent("keydown", { key: "Enter", cancelable: true, ...init });
		element.querySelector("textarea")?.dispatchEvent(event);
		return event;
	};

	it("prints the model's text as text, never as HTML", () => {
		const content = '<img src=x onerror="alert(1)"> **hola**';
		store.messages.set([{ id: "m1", role: "assistant", content, createdAt: "" }]);
		fixture.detectChanges();

		const bubble = element.querySelector(".thread .bubble") as HTMLElement;
		expect(bubble.querySelector("img")).toBeNull();
		expect(bubble.textContent).toBe('<img src=x onerror="alert(1)"> hola');
		expect(bubble.querySelector("strong")?.textContent).toBe("hola");
	});

	it("sends a quick question and then hides them", () => {
		const chips = element.querySelectorAll<HTMLButtonElement>(".chips .chip");
		expect(Array.from(chips).map((chip) => chip.textContent)).toEqual([
			"Horarios libres hoy",
			"Mi rutina",
			"Estado de mi plan",
		]);

		chips[1].click();
		fixture.detectChanges();

		expect(store.send).toHaveBeenCalledOnceWith("¿Cuál es mi rutina?");
		expect(element.querySelector(".chips")).toBeNull();
	});

	it("sends with Enter, but not with Shift or while composing", () => {
		store.draft.set("hola");
		expect(pressEnter({ shiftKey: true }).defaultPrevented).toBeFalse();
		pressEnter({ isComposing: true });
		expect(store.send).not.toHaveBeenCalled();

		expect(pressEnter().defaultPrevented).toBeTrue();
		expect(store.send).toHaveBeenCalledOnceWith("hola");
	});

	it("does not send a text over the limit and says why", () => {
		store.draft.set("a".repeat(1201));
		fixture.detectChanges();
		pressEnter();

		expect(store.send).not.toHaveBeenCalled();
		expect(element.querySelector<HTMLButtonElement>(".send")?.disabled).toBeTrue();
		expect(element.querySelector(".hint.over")?.textContent).toContain("1201 de 1000 caracteres");
	});

	for (const isTouch of [false, true]) {
		it(`moves the focus when the pressed button goes away (touch: ${isTouch})`, () => {
			spyOn(window, "matchMedia").and.returnValue({ matches: isTouch } as MediaQueryList);
			store.messages.set([{ id: "m1", role: "assistant", content: "Hola", createdAt: "" }]);
			fixture.detectChanges();
			// On touch screens the text box would open the keyboard
			const target = element.querySelector(isTouch ? "h1" : "textarea") as HTMLElement;
			const focus = spyOn(target, "focus");

			element.querySelector<HTMLElement>(".chips .chip")?.click();
			expect(focus).toHaveBeenCalledTimes(1);
			element.querySelector<HTMLElement>(".new-chat")?.click();
			expect(focus).toHaveBeenCalledTimes(2);
		});
	}

	for (const loaded of [false, true]) {
		it(`explains the missing access without offering a retry (history loaded: ${loaded})`, () => {
			store.loaded.set(loaded);
			store.accessDenied.set(true);
			store.canSend.set(false);
			fixture.detectChanges();

			expect(element.querySelector("[role=alert]")?.textContent).toContain("Tu cuenta no tiene acceso al asistente");
			expect(element.textContent).not.toContain("Reintentar");
			expect(element.querySelector("textarea")?.disabled).toBeTrue();
			expect(element.querySelector<HTMLButtonElement>(".new-chat")?.disabled).toBeTrue();
		});
	}

	it("still offers a retry for any other history error", () => {
		store.loaded.set(false);
		store.error.set("Sin servicio");
		fixture.detectChanges();

		expect(element.querySelector("[role=alert]")?.textContent).toContain("Reintentar");
		expect(element.querySelector("textarea")?.disabled).toBeFalse();
	});

	it("explains the daily limit and blocks sending", () => {
		store.draft.set("hola");
		store.limitReached.set(true);
		store.canSend.set(false);
		fixture.detectChanges();

		expect(element.querySelector(".notice")?.textContent).toContain("Usaste tus 40 mensajes de hoy");
		expect(element.querySelector<HTMLButtonElement>(".send")?.disabled).toBeTrue();
	});

	describe("mascot and progressive reply", () => {
		const reply = "El **lunes** tenés lugar a las 9:00, a las 18:00 y también a las 20:00. ¿Te anoto en alguno?";
		const plain = reply.replace(/\*/g, "");
		let reducedMotion: boolean;

		const message = (id: string, extra: Partial<AiMessage> = {}): AiMessage => ({
			id,
			role: "assistant",
			content: reply,
			createdAt: "",
			...extra,
		});
		const withAction = (id: string, status: AiActionStatus) =>
			message(id, { pendingAction: { id: "a1", status, operations: [], expiresAt: "2999-01-01T00:00:00Z" } });
		const arrive = (arrived: AiMessage) => {
			store.messages.update((messages) => [...messages, arrived]);
			store.arrivedIds.update((ids) => [...ids, arrived.id]);
			fixture.detectChanges();
		};
		const wait = (ms: number) => {
			tick(ms);
			fixture.detectChanges();
		};
		const bubble = () => Array.from(element.querySelectorAll(".thread .bubble")).slice(-1)[0]?.textContent ?? "";
		const mascot = () => (element.querySelector(".header-mascot") as HTMLElement).dataset["state"];
		/** A chat with a previous message, opened inside the fake clock, with the greeting out of the way */
		const open = (messages = [message("m0", { role: "user", content: "Hola" })]) => {
			fixture.destroy();
			store.messages.set(messages);
			fixture = TestBed.createComponent(AiChatModalComponent);
			fixture.detectChanges();
			element = fixture.nativeElement;
		};

		beforeEach(() => {
			reducedMotion = false;
			const matchMedia = window.matchMedia.bind(window);
			spyOn(window, "matchMedia").and.callFake((query) =>
				query.includes("reduced-motion") ? ({ matches: reducedMotion } as MediaQueryList) : matchMedia(query),
			);
		});

		it("writes the reply while talking, then shows the card and the feedback, within 1.5 s", fakeAsync(() => {
			open();
			arrive(withAction("m1", "pending"));

			expect(mascot()).toBe("talking");
			expect(plain.startsWith(bubble())).toBeTrue();
			expect(bubble().length).toBeLessThan(plain.length);
			expect(element.querySelector("app-ai-action-card")).toBeNull();
			expect(element.querySelector(".feedback")).toBeNull();

			wait(200);
			expect(bubble()).not.toContain("*");
			wait(1300);
			expect(bubble()).toBe(plain);
			expect(mascot()).toBe("idle");
			expect(element.querySelector("app-ai-action-card")).not.toBeNull();
			expect(element.querySelector(".feedback")).not.toBeNull();
			fixture.destroy();
		}));

		it("gives screen readers the whole reply once from the start", fakeAsync(() => {
			open();
			arrive(message("m1"));
			const article = element.querySelector(".message.live") as HTMLElement;
			for (const ms of [0, 1500]) {
				wait(ms);
				expect(article.querySelector(".full-text")?.textContent).toBe(plain);
				expect(article.querySelector(".bubble")?.getAttribute("aria-hidden")).toBe("true");
			}
		}));

		it("shows everything with a tap and leaves no timers behind", fakeAsync(() => {
			open();
			arrive(message("m1"));
			element.querySelector<HTMLElement>(".thread")?.click();
			fixture.detectChanges();
			expect(bubble()).toBe(plain);
			expect(mascot()).toBe("idle");
			// Angular's own render timer; without the final flush, fakeAsync fails if any other is still pending
			tick(20);
		}, { flush: false }));

		it("never replays the history, nor a reply that arrived while the chat was closed", fakeAsync(() => {
			store.arrivedIds.set(["m1"]);
			open([message("m1")]);
			expect(bubble()).toBe(plain);
			expect(mascot()).toBe("idle");

			store.messages.set([message("m1"), message("m2")]);
			fixture.detectChanges();
			expect(bubble()).toBe(plain);
			expect(mascot()).toBe("idle");
			expect(element.querySelector(".live")).toBeNull();
		}));

		it("shows the reply at once with reduced motion", fakeAsync(() => {
			reducedMotion = true;
			open();
			arrive(withAction("m1", "pending"));
			expect(bubble()).toBe(plain);
			expect(mascot()).toBe("idle");
			expect(element.querySelector("app-ai-action-card")).not.toBeNull();
			fixture.destroy();
		}));

		const endings: Record<string, () => void> = {
			"closing the chat": () => {
				fixture.destroy();
				element = document.createElement("div");
			},
			"a reset or a logout": () => {
				store.messages.set([]);
				store.arrivedIds.set([]);
				store.loaded.set(false);
				fixture.detectChanges();
			},
			"sending another message": () => {
				store.draft.set("otra");
				pressEnter();
				fixture.detectChanges();
			},
		};
		for (const [name, end] of Object.entries(endings)) {
			it(`stops the timers of the reply on ${name}`, fakeAsync(() => {
				open();
				arrive(message("m1"));
				wait(80);
				end();
				expect(element.querySelector(".writing")).toBeNull();
				// Angular's own render timer; without the final flush, fakeAsync fails if any other is still pending
				tick(20);
			}, { flush: false }));
		}

		it("greets in an empty chat for a moment", fakeAsync(() => {
			open([]);
			expect(element.querySelector<HTMLElement>(".greeting")?.dataset["state"]).toBe("happy");
			wait(1800);
			expect(element.querySelector<HTMLElement>(".greeting")?.dataset["state"]).toBe("idle");
		}));

		it("thinks while the reply or an action is on its way", () => {
			store.sending.set(true);
			store.busy.set(true);
			fixture.detectChanges();
			expect(mascot()).toBe("thinking");
			expect(element.querySelector(".pending-reply")?.textContent).toContain("Coach está escribiendo");
			expect(element.querySelector<HTMLElement>(".pending-reply app-ai-mascot")?.dataset["state"]).toBe("thinking");
		});

		it("celebrates a confirmed action briefly, but not one read from the history", fakeAsync(() => {
			open([withAction("m1", "confirmed")]);
			expect(mascot()).toBe("idle");

			open([withAction("m1", "pending")]);
			store.messages.set([withAction("m1", "confirmed")]);
			fixture.detectChanges();
			expect(mascot()).toBe("happy");
			wait(1800);
			expect(mascot()).toBe("idle");
		}));

		it("is sorry for a failed action, an error and a missing access", fakeAsync(() => {
			open([withAction("m1", "pending")]);
			store.messages.set([withAction("m1", "failed")]);
			fixture.detectChanges();
			expect(mascot()).toBe("sorry");

			open();
			expect(mascot()).toBe("idle");
			store.error.set("Sin servicio");
			fixture.detectChanges();
			expect(mascot()).toBe("sorry");

			store.error.set(null);
			store.accessDenied.set(true);
			fixture.detectChanges();
			expect(mascot()).toBe("sorry");
		}));

		it("puts one avatar per group of replies", () => {
			const user = (id: string) => message(id, { role: "user" });
			store.messages.set([message("m1"), message("m2"), user("m3"), message("m4"), message("m5"), message("m6")]);
			fixture.detectChanges();
			const withAvatar = Array.from(element.querySelectorAll(".thread .message")).map(
				(article) => !!article.querySelector(".avatar"),
			);
			expect(withAvatar).toEqual([false, true, false, false, false, true]);
		});
	});
});
