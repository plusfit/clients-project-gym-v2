import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { Messaging, getToken, onMessage } from "@angular/fire/messaging";
import { environment } from "environments/environment";
import { Observable, firstValueFrom } from "rxjs";

/** Why push is or is not available on this device right now. */
export type PushAvailability =
	| "ready" // permission granted, notifications flowing
	| "prompt" // supported, waiting for the person to allow it
	| "denied" // the person said no; only browser settings can undo it
	| "needs-install" // iOS: only works once added to the home screen
	| "unsupported"; // the browser has no push at all

const DENIED_STORAGE_KEY = "plusfit.push.denied";
const TOKEN_STORAGE_KEY = "plusfit.push.token";

/**
 * Registers this device for push notifications and keeps the backend's copy of
 * the token fresh.
 *
 * Permission is only ever requested from an explicit user action. Asking on
 * load is the fastest way to get permanently blocked by the browser, and a
 * blocked permission cannot be re-requested from code at all.
 */
@Injectable({ providedIn: "root" })
export class PushService {
	private readonly messaging = inject(Messaging, { optional: true });
	private readonly http = inject(HttpClient);

	/**
	 * What the UI should offer. Distinguishes "can ask" from "cannot ask", so
	 * an iOS user in Safari gets install instructions instead of a dead button.
	 */
	availability(): PushAvailability {
		if (!this.isSupported()) {
			return this.isIos() && !this.isStandalone() ? "needs-install" : "unsupported";
		}

		if (this.isIos() && !this.isStandalone()) {
			// iOS delivers push only to a PWA installed on the home screen.
			return "needs-install";
		}

		switch (Notification.permission) {
			case "granted":
				return "ready";
			case "denied":
				return "denied";
			default:
				return localStorage.getItem(DENIED_STORAGE_KEY) ? "denied" : "prompt";
		}
	}

	/**
	 * Asks for permission and registers the device. Must be called from a user
	 * gesture. Returns whether push is now active.
	 */
	async enable(): Promise<boolean> {
		if (this.availability() === "needs-install" || !this.isSupported()) {
			return false;
		}

		const permission = await Notification.requestPermission();

		if (permission !== "granted") {
			// Remember the refusal so the UI never nags on the next visit.
			localStorage.setItem(DENIED_STORAGE_KEY, "1");
			return false;
		}

		localStorage.removeItem(DENIED_STORAGE_KEY);

		return this.syncToken();
	}

	/**
	 * Re-sends the current token on app start so `lastSeenAt` stays fresh and a
	 * token rotated by the browser replaces the stale one server-side.
	 */
	async refreshOnStartup(): Promise<void> {
		if (this.availability() !== "ready") {
			return;
		}

		await this.syncToken();
	}

	/** Unregisters this device. The token itself stays valid in the browser. */
	async disable(): Promise<void> {
		const token = localStorage.getItem(TOKEN_STORAGE_KEY);
		if (!token) return;

		await firstValueFrom(
			this.http.delete(`${environment.apiUrl}/clients/me/push-tokens/${encodeURIComponent(token)}`),
		);

		localStorage.removeItem(TOKEN_STORAGE_KEY);
	}

	/** Notifications that arrive while the app is open and focused. */
	onForegroundMessage(): Observable<unknown> {
		return new Observable((subscriber) => {
			if (!this.messaging) {
				subscriber.complete();
				return;
			}

			return onMessage(this.messaging, (payload) => subscriber.next(payload));
		});
	}

	getPreferences(): Observable<{ preferences: Record<string, boolean> }> {
		return this.http.get<{ preferences: Record<string, boolean> }>(
			`${environment.apiUrl}/clients/me/notification-preferences`,
		);
	}

	updatePreferences(
		preferences: Record<string, boolean>,
	): Observable<{ preferences: Record<string, boolean> }> {
		return this.http.patch<{ preferences: Record<string, boolean> }>(
			`${environment.apiUrl}/clients/me/notification-preferences`,
			{ preferences },
		);
	}

	getCatalog(): Observable<{
		rules: { key: string; label: string; description: string }[];
	}> {
		return this.http.get<{ rules: { key: string; label: string; description: string }[] }>(
			`${environment.apiUrl}/reminders/catalog`,
		);
	}

	private async syncToken(): Promise<boolean> {
		if (!this.messaging) return false;

		try {
			const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js");

			const token = await getToken(this.messaging, {
				vapidKey: (environment.firebase as { vapidKey?: string }).vapidKey,
				serviceWorkerRegistration: registration,
			});

			if (!token) return false;

			await firstValueFrom(
				this.http.post(`${environment.apiUrl}/clients/me/push-tokens`, {
					token,
					userAgent: navigator.userAgent,
				}),
			);

			localStorage.setItem(TOKEN_STORAGE_KEY, token);
			return true;
		} catch {
			// A failed registration must not break app start-up.
			return false;
		}
	}

	private isSupported(): boolean {
		return (
			typeof Notification !== "undefined" &&
			"serviceWorker" in navigator &&
			"PushManager" in window
		);
	}

	private isIos(): boolean {
		return /iPad|iPhone|iPod/.test(navigator.userAgent);
	}

	/** True when the PWA was added to the home screen. */
	private isStandalone(): boolean {
		return (
			window.matchMedia?.("(display-mode: standalone)").matches ||
			(navigator as { standalone?: boolean }).standalone === true
		);
	}
}
