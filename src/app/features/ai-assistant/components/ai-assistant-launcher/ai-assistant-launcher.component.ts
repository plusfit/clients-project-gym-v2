import { Component, DestroyRef, ElementRef, OnInit, inject, signal, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ModalController } from "@ionic/angular/standalone";
import { ToastService } from "@shared/services/toast.service";
import { AiChatStore } from "../../services/ai-chat.store";
import { AiMascotComponent } from "../ai-mascot/ai-mascot.component";
import { drawerEnter, drawerLeave } from "./drawer.animation";

const DESKTOP_QUERY = "(min-width: 768px)";

/** Floating button that opens the assistant: a sheet on phones, a side drawer on wider screens */
@Component({
	selector: "app-ai-assistant-launcher",
	template: `
		<button #button type="button" aria-label="Abrir asistente" aria-haspopup="dialog" (click)="open()">
			<app-ai-mascot [still]="isOpen()"></app-ai-mascot>
		</button>
	`,
	styleUrls: ["./ai-assistant-launcher.component.scss"],
	standalone: true,
	imports: [AiMascotComponent],
})
export class AiAssistantLauncherComponent implements OnInit {
	private readonly chat = inject(AiChatStore);
	private readonly modalController = inject(ModalController);
	private readonly toastService = inject(ToastService);
	private readonly button = viewChild.required<ElementRef<HTMLButtonElement>>("button");
	private modal?: HTMLIonModalElement;
	private opening = false;
	/** The session ended, or the tabs were left, before the chat got to show up */
	private cancelled = false;
	protected readonly isOpen = signal(false);

	constructor() {
		// Another client must never see an open conversation
		this.chat.cleared$.pipe(takeUntilDestroyed()).subscribe(() => {
			this.cancelled = true;
			this.modal?.dismiss();
		});
		inject(DestroyRef).onDestroy(() => (this.cancelled = true));
	}

	ngOnInit(): void {
		if (this.chat.consumeReopen()) this.open();
	}

	async open(): Promise<void> {
		if (this.opening || this.modal) return;

		this.opening = true;
		this.cancelled = false;
		try {
			const { AiChatModalComponent } = await import("../ai-chat-modal/ai-chat-modal.component");
			if (this.cancelled) return;
			const isDesktop = window.matchMedia(DESKTOP_QUERY).matches;
			const modal = await this.modalController.create({
				component: AiChatModalComponent,
				cssClass: isDesktop ? "ai-chat-drawer" : "ai-chat-sheet",
				htmlAttributes: { "aria-label": "Asistente" },
				...(isDesktop
					? { enterAnimation: drawerEnter, leaveAnimation: drawerLeave }
					: { breakpoints: [0, 1], initialBreakpoint: 1, handle: true }),
			});
			if (this.cancelled) {
				modal.remove();
				return;
			}
			this.modal = modal;
			this.isOpen.set(true);
			modal.onDidDismiss().then(() => {
				this.modal = undefined;
				this.isOpen.set(false);
				// Closed by the client: a later reload should not open it again
				this.chat.consumeReopen();
				// Ionic does not always give the focus back after closing a sheet
				this.button().nativeElement.focus();
			});
			await modal.present();
		} catch {
			if (this.cancelled) return;
			// The chat code is downloaded on first use, which fails without a connection
			this.toastService.showError("No pudimos abrir el asistente. Revisá tu conexión y probá de nuevo.");
		} finally {
			this.opening = false;
		}
	}
}
