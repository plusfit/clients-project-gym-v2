import { TestBed } from "@angular/core/testing";
import { ModalController } from "@ionic/angular/standalone";
import { ToastService } from "@shared/services/toast.service";
import { Subject } from "rxjs";
import { AiChatStore } from "../../services/ai-chat.store";
import { AiAssistantLauncherComponent } from "./ai-assistant-launcher.component";

describe("AiAssistantLauncherComponent", () => {
	let cleared$: Subject<void>;
	let modal: { remove: jasmine.Spy; present: jasmine.Spy; dismiss: jasmine.Spy; onDidDismiss: () => Promise<void> };
	let create: jasmine.Spy;
	let reopen: boolean;

	beforeEach(() => {
		cleared$ = new Subject();
		reopen = false;
		let didDismiss: () => void = () => undefined;
		const dismissed = new Promise<void>((resolve) => (didDismiss = resolve));
		modal = {
			remove: jasmine.createSpy("remove"),
			present: jasmine.createSpy("present").and.resolveTo(),
			dismiss: jasmine.createSpy("dismiss").and.callFake(async () => didDismiss()),
			onDidDismiss: () => dismissed,
		};
		create = jasmine.createSpy("create").and.resolveTo(modal);
		TestBed.configureTestingModule({
			providers: [
				{ provide: AiChatStore, useValue: { cleared$, consumeReopen: () => reopen } },
				{ provide: ModalController, useValue: { create } },
				{ provide: ToastService, useValue: {} },
			],
		});
	});

	function render(): AiAssistantLauncherComponent {
		const fixture = TestBed.createComponent(AiAssistantLauncherComponent);
		fixture.detectChanges();
		return fixture.componentInstance;
	}

	it("opens a single chat and closes it when the session is cleared", async () => {
		const launcher = render();
		await Promise.all([launcher.open(), launcher.open()]);
		expect(create).toHaveBeenCalledTimes(1);

		cleared$.next();
		expect(modal.dismiss).toHaveBeenCalledTimes(1);
	});

	const interruptions: [string, (fixture: { destroy(): void }) => void][] = [
		["the session ends", () => cleared$.next()],
		["the tabs are left", (fixture) => fixture.destroy()],
	];
	for (const [name, interrupt] of interruptions) {
		it(`does not show the chat if ${name} while it is opening`, async () => {
			const fixture = TestBed.createComponent(AiAssistantLauncherComponent);
			fixture.detectChanges();
			let created: (value: typeof modal) => void = () => undefined;
			create.and.returnValue(new Promise((resolve) => (created = resolve)));
			const opening = fixture.componentInstance.open();
			await import("../ai-chat-modal/ai-chat-modal.component");
			await new Promise((resolve) => setTimeout(resolve));
			interrupt(fixture);
			created(modal);
			await opening;

			expect(modal.present).not.toHaveBeenCalled();
			expect(modal.remove).toHaveBeenCalled();
		});
	}

	it("takes the focus back when the chat closes", async () => {
		const fixture = TestBed.createComponent(AiAssistantLauncherComponent);
		fixture.detectChanges();
		const focus = spyOn(fixture.nativeElement.querySelector("button"), "focus");
		await fixture.componentInstance.open();
		expect(focus).not.toHaveBeenCalled();

		await modal.dismiss();
		await modal.onDidDismiss();
		expect(focus).toHaveBeenCalledTimes(1);
	});

	it("opens by itself only after a reload that interrupted the chat", async () => {
		const open = spyOn(AiAssistantLauncherComponent.prototype, "open").and.resolveTo();
		render();
		expect(open).not.toHaveBeenCalled();

		reopen = true;
		render();
		expect(open).toHaveBeenCalledTimes(1);
	});
});
