import { ComponentFixture, TestBed, fakeAsync, tick } from "@angular/core/testing";
import { AiActionStatus, AiPendingAction } from "../../interfaces/ai-chat.interface";
import { AiActionCardComponent } from "./ai-action-card.component";

describe("AiActionCardComponent", () => {
	let fixture: ComponentFixture<AiActionCardComponent>;

	function render(status: AiActionStatus, extra: Partial<AiPendingAction> = {}): HTMLElement {
		fixture = TestBed.createComponent(AiActionCardComponent);
		fixture.componentRef.setInput("action", {
			id: "a1",
			status,
			expiresAt: new Date(Date.now() + 60_000).toISOString(),
			operations: [
				{ type: "unenroll", scheduleId: "s1", summary: "Lunes 8:00" },
				{ type: "enroll", scheduleId: "s2", summary: "Lunes 18:00" },
			],
			...extra,
		});
		fixture.detectChanges();
		return fixture.nativeElement as HTMLElement;
	}

	const buttons = (element: HTMLElement) =>
		Array.from(element.querySelectorAll<HTMLElement & { disabled: boolean }>("ion-button"));

	it("lists every operation in one card and emits the decision", () => {
		const element = render("pending");
		const decisions: string[] = [];
		fixture.componentInstance.confirm.subscribe(() => decisions.push("confirm"));
		fixture.componentInstance.cancel.subscribe(() => decisions.push("cancel"));

		const operations = Array.from(element.querySelectorAll("li")).map((li) => li.textContent?.replace(/\s+/g, " ").trim());
		expect(operations).toEqual(["Baja Lunes 8:00", "Alta Lunes 18:00"]);
		for (const button of buttons(element)) button.click();
		expect(decisions).toEqual(["confirm", "cancel"]);
	});

	it("disables both buttons while a decision is running", () => {
		const element = render("pending");
		fixture.componentRef.setInput("running", "confirm");
		fixture.detectChanges();

		expect(buttons(element).map(({ disabled }) => disabled)).toEqual([true, true]);
	});

	const results: [AiActionStatus, string][] = [
		["confirmed", "Cambio confirmado"],
		["cancelled", "Cambio cancelado"],
		["expired", "La propuesta venció"],
		["failed", "No se pudo hacer el cambio"],
	];
	for (const [status, title] of results) {
		it(`shows the ${status} state without buttons`, () => {
			const element = render(status, { resultSummary: "Detalle del resultado" });

			expect(element.querySelector("h3")?.textContent).toContain(title);
			expect(element.querySelector(".result")?.textContent).toContain("Detalle del resultado");
			expect(buttons(element)).toEqual([]);
		});
	}

	it("only hints that the time passed: the server decides, whatever the clock of the device says", fakeAsync(() => {
		const element = render("pending");
		expect(element.querySelector(".note")?.textContent).toContain("Podés confirmar hasta las");
		tick(60_001);
		fixture.detectChanges();

		expect(element.querySelector("h3")?.textContent).toContain("¿Confirmás el cambio?");
		expect(buttons(element).map(({ disabled }) => disabled)).toEqual([false, false]);
		expect(element.querySelector(".note")?.textContent).toContain("Puede que la propuesta ya haya vencido");
	}));

	it("keeps an unknown result on screen after the time passed", () => {
		const element = render("pending", { expiresAt: new Date(Date.now() - 1000).toISOString() });
		fixture.componentRef.setInput("error", "No sabemos si el cambio llegó a hacerse.");
		fixture.detectChanges();

		expect(element.querySelector(".error")?.textContent).toContain("No sabemos");
		expect(element.textContent).not.toContain("La propuesta venció");
	});
});
