import { HttpClient } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { BehaviorSubject, Observable, defer, of } from "rxjs";
import { catchError, distinctUntilChanged, map, tap } from "rxjs/operators";
import { environment } from "../../../../environments/environment";

export interface AvailableDays {
	availableDays: number;
	totalDays: number;
	planName?: string;
	expiryDate?: string;
}

export interface AvailableDaysResponse {
	success: boolean;
	data: AvailableDays;
}

@Injectable({
	providedIn: "root",
})
export class UserPlanService {
	private apiUrl = environment.apiUrl;
	private readonly latest$ = new BehaviorSubject<{ userId: string; data: AvailableDays } | null>(null);
	private lastRequestId = 0;
	private lastPublishedId = 0;

	constructor(private http: HttpClient) {}

	/**
	 * Últimos días disponibles conocidos del usuario, compartidos entre todas las pantallas.
	 * Emite null hasta la primera carga y se actualiza con cada getAvailableDays().
	 */
	availableDays$(userId: string): Observable<AvailableDays | null> {
		return this.latest$.pipe(
			map((latest) => (latest?.userId === userId ? latest.data : null)),
			distinctUntilChanged(),
		);
	}

	/**
	 * Obtiene los días disponibles del plan del usuario y los publica en availableDays$
	 * @param userId ID del usuario
	 * @returns Observable con la información de días disponibles
	 */
	getAvailableDays(userId: string): Observable<AvailableDays | null> {
		const url = `${this.apiUrl}/clients/available-days/${userId}`;

		return defer(() => {
			const requestId = ++this.lastRequestId;

			return this.http.get<AvailableDaysResponse>(url).pipe(
				map((response) => {
					if (response.success) {
						return response.data;
					}
					return null;
				}),
				tap((data) => {
					// Una respuesta vieja que llega tarde no pisa a una más nueva que ya se publicó
					if (data && requestId > this.lastPublishedId) {
						this.lastPublishedId = requestId;
						this.latest$.next({ userId, data });
					}
				}),
				catchError(() => {
					return of(null);
				}),
			);
		});
	}
}
