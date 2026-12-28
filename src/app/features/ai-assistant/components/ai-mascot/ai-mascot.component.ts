import { DOCUMENT } from "@angular/common";
import { Component, InjectionToken, Signal, inject, input } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { fromEvent } from "rxjs";
import { map } from "rxjs/operators";

export type AiMascotState = "idle" | "thinking" | "talking" | "happy" | "sorry";

const PAGE_HIDDEN = new InjectionToken<Signal<boolean>>("PAGE_HIDDEN", {
	providedIn: "root",
	factory: () => {
		const document = inject(DOCUMENT);
		return toSignal(fromEvent(document, "visibilitychange").pipe(map(() => document.hidden)), {
			initialValue: document.hidden,
		});
	},
});

/**
 * The gym's mascot as a character. It is decorative: whatever its state means is always said in text too.
 * Set `--mascot-ink` to the colour of the surface behind it.
 */
@Component({
	selector: "app-ai-mascot",
	templateUrl: "./ai-mascot.component.html",
	styleUrls: ["./ai-mascot.component.scss"],
	standalone: true,
	host: {
		"aria-hidden": "true",
		"[attr.data-state]": "state()",
		"[class.moving]": "!still() && !pageHidden()",
	},
})
export class AiMascotComponent {
	readonly state = input<AiMascotState>("idle");
	/** Keeps the pose of the state without moving */
	readonly still = input(false);
	/** Adds a burst of pieces to the happy state */
	readonly sparks = input(false);

	protected readonly pageHidden = inject(PAGE_HIDDEN);
	protected readonly openEye =
		"M541 621V462A103 103 0 0 1 747 462V621H685V505C685 462 667 430 643 430C619 430 602 462 602 505V621Z";
	protected readonly openEyeCentre = "M590 621V490C590 440 615 410 643 410C671 410 697 440 697 490V621Z";
}
