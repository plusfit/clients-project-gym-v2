import { ComponentFixture, TestBed } from "@angular/core/testing";
import { AiMascotComponent, AiMascotState } from "./ai-mascot.component";

describe("AiMascotComponent", () => {
	let fixture: ComponentFixture<AiMascotComponent>;
	let host: HTMLElement;

	beforeEach(() => {
		fixture = TestBed.createComponent(AiMascotComponent);
		host = fixture.nativeElement;
		fixture.detectChanges();
	});

	const opacity = (selector: string) => getComputedStyle(host.querySelector(selector) as Element).opacity;

	it("is decorative and has a pose for each state", () => {
		expect(host.getAttribute("aria-hidden")).toBe("true");
		const winks: Record<AiMascotState, string> = { idle: "1", thinking: "0", talking: "1", happy: "1", sorry: "0" };
		for (const [state, wink] of Object.entries(winks)) {
			fixture.componentRef.setInput("state", state);
			fixture.detectChanges();
			expect(host.dataset["state"]).toBe(state);
			expect(opacity(".wink")).withContext(state).toBe(wink);
		}
	});

	it("stops moving when still or when the page is hidden", () => {
		expect(host.classList).toContain("moving");
		fixture.componentRef.setInput("still", true);
		fixture.detectChanges();
		expect(host.classList).not.toContain("moving");

		fixture.componentRef.setInput("still", false);
		const hidden = spyOnProperty(document, "hidden").and.returnValue(true);
		document.dispatchEvent(new Event("visibilitychange"));
		fixture.detectChanges();
		expect(host.classList).not.toContain("moving");

		hidden.and.returnValue(false);
		document.dispatchEvent(new Event("visibilitychange"));
		fixture.detectChanges();
		expect(host.classList).toContain("moving");
	});
});
