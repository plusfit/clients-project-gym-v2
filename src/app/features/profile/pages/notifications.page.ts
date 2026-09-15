import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnInit, inject } from "@angular/core";
import {
	IonContent,
	IonItem,
	IonLabel,
	IonList,
	IonNote,
	IonSpinner,
	IonToggle,
} from "@ionic/angular/standalone";
import { AppHeaderComponent } from "@shared/components/app-header/app-header.component";
import { ToastService } from "@shared/services/toast.service";
import { firstValueFrom } from "rxjs";

import { PushAvailability, PushService } from "../../../core/services/push.service";

interface ReminderRuleView {
	key: string;
	label: string;
	description: string;
	enabled: boolean;
}

/**
 * Lets a client choose which reminders they receive.
 *
 * The list of reminders is fetched, not hardcoded: the backend catalog is the
 * single source of truth, so a new reminder appears here without a release of
 * this app.
 */
@Component({
	selector: "app-notifications-settings",
	standalone: true,
	templateUrl: "./notifications.page.html",
	imports: [
		CommonModule,
		IonContent,
		IonList,
		IonItem,
		IonLabel,
		IonNote,
		IonToggle,
		IonSpinner,
		AppHeaderComponent,
	],
})
export class NotificationsSettingsPage implements OnInit {
	private readonly pushService = inject(PushService);
	private readonly toastService = inject(ToastService);
	private readonly cdr = inject(ChangeDetectorRef);

	loading = true;
	busy = false;
	availability: PushAvailability = "unsupported";
	rules: ReminderRuleView[] = [];

	async ngOnInit(): Promise<void> {
		this.availability = this.pushService.availability();

		try {
			const [catalog, preferences] = await Promise.all([
				firstValueFrom(this.pushService.getCatalog()),
				firstValueFrom(this.pushService.getPreferences()),
			]);

			this.rules = catalog.rules.map((rule) => ({
				key: rule.key,
				label: rule.label,
				description: rule.description,
				enabled: preferences.preferences[rule.key] !== false,
			}));
		} catch {
			await this.toastService.showError("No pudimos cargar tus preferencias");
		} finally {
			this.loading = false;
			this.cdr.markForCheck();
		}
	}

	/** Push is only actionable when the browser can actually deliver it. */
	get canEnable(): boolean {
		return this.availability === "prompt";
	}

	get isReady(): boolean {
		return this.availability === "ready";
	}

	get needsInstall(): boolean {
		return this.availability === "needs-install";
	}

	get isBlocked(): boolean {
		return this.availability === "denied";
	}

	async enablePush(): Promise<void> {
		this.busy = true;

		try {
			const enabled = await this.pushService.enable();
			this.availability = this.pushService.availability();

			await this.toastService.showToast(
				enabled ? "Listo, vas a recibir recordatorios" : "No pudimos activar las notificaciones",
				enabled ? "success" : "warning",
			);
		} finally {
			this.busy = false;
			this.cdr.markForCheck();
		}
	}

	async toggleRule(rule: ReminderRuleView, enabled: boolean): Promise<void> {
		const previous = rule.enabled;
		rule.enabled = enabled;

		try {
			await firstValueFrom(this.pushService.updatePreferences({ [rule.key]: enabled }));
		} catch {
			// Put the switch back rather than leaving the screen lying about
			// what the server actually stored.
			rule.enabled = previous;
			await this.toastService.showError("No pudimos guardar el cambio");
			this.cdr.markForCheck();
		}
	}
}
