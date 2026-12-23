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

	it("expires on screen, but not while a decision is running", fakeAsync(() => {
		const element = render("pending");
		fixture.componentRef.setInput("running", "confirm");
		tick(60_001);
		fixture.detectChanges();
		expect(buttons(element).length).toBe(2);

		fixture.componentRef.setInput("running", null);
		fixture.detectChanges();
		expect(element.querySelector("h3")?.textContent).toContain("venció");
	}));
});
