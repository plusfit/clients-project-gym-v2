import { ComponentFixture, TestBed } from "@angular/core/testing";
import { signal } from "@angular/core";
import { ModalController } from "@ionic/angular/standalone";
import { AiMessage } from "../../interfaces/ai-chat.interface";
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
		accessDenied: signal(false),
		busy: signal(false),
		limitReached: signal(false),
		canSend: signal(true),
		loadHistory: jasmine.createSpy("loadHistory"),
		setDraft: jasmine.createSpy("setDraft"),
		send: jasmine.createSpy("send"),
		reset: jasmine.createSpy("reset"),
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
});
