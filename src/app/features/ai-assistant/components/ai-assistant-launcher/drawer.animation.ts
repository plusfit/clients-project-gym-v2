import { Animation, createAnimation } from "@ionic/angular/standalone";

function drawerAnimation(modal: HTMLElement): Animation {
	const root = modal.shadowRoot as ShadowRoot;
	const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const backdrop = createAnimation()
		.addElement(root.querySelector("ion-backdrop") as HTMLElement)
		.fromTo("opacity", "0.01", "var(--backdrop-opacity)");
	const wrapper = createAnimation()
		.addElement(root.querySelector(".modal-wrapper") as HTMLElement)
		.beforeStyles({ opacity: "1" })
		.fromTo("transform", "translateX(100%)", "translateX(0)");

	return createAnimation()
		.addElement(modal)
		.easing("cubic-bezier(0.32, 0.72, 0, 1)")
		.duration(reducedMotion ? 0 : 280)
		.addAnimation([backdrop, wrapper]);
}

export const drawerEnter = (modal: HTMLElement): Animation => drawerAnimation(modal);
export const drawerLeave = (modal: HTMLElement): Animation => drawerAnimation(modal).direction("reverse");
