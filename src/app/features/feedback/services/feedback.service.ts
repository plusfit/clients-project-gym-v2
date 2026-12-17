import { HttpClient } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { environment } from "environments/environment";
import { Observable } from "rxjs";
import { map } from "rxjs/operators";
import { CreateFeedbackPayload, CreateFeedbackResponse, Feedback } from "../interfaces/feedback.interface";

@Injectable({
	providedIn: "root",
})
export class FeedbackService {
	private apiUrl = environment.apiUrl;

	constructor(private http: HttpClient) {}

	/**
	 * Envía una sugerencia del cliente.
	 * Los errores HTTP (por ejemplo, límite diario alcanzado) se propagan al llamador;
	 * el errorInterceptor global ya muestra el mensaje del backend en un toast.
	 */
	create(payload: CreateFeedbackPayload): Observable<Feedback> {
		return this.http.post<CreateFeedbackResponse>(`${this.apiUrl}/feedback`, payload).pipe(
			map((response) => {
				if (response?.success && response.data?.success && response.data.data) {
					return response.data.data;
				}
				throw new Error(response?.data?.message || "No se pudo enviar la sugerencia");
			})
		);
	}
}
