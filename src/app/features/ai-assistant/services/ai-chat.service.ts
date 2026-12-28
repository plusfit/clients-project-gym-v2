import { HttpClient } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { withInlineErrors } from "@core/interceptors/inline-errors.context";
import { environment } from "environments/environment";
import { Observable } from "rxjs";
import { map } from "rxjs/operators";
import {
	AiChatReply,
	AiConfirmResult,
	AiFeedback,
	AiHistory,
	AiMessage,
	AiPendingAction,
	AiResetResult,
} from "../interfaces/ai-chat.interface";

interface ApiResponse<T> {
	success: boolean;
	data: T;
}

/** HTTP access to the assistant. Every request reports its errors inline, never in the global toast. */
@Injectable({
	providedIn: "root",
})
export class AiChatService {
	private apiUrl = `${environment.apiUrl}/ai`;

	constructor(private http: HttpClient) {}

	getHistory(): Observable<AiHistory> {
		return this.request("GET", "/history");
	}

	sendMessage(message: string): Observable<AiChatReply> {
		return this.request("POST", "/chat", { message });
	}

	reset(): Observable<AiResetResult> {
		return this.request("POST", "/reset", {});
	}

	confirmAction(actionId: string): Observable<AiConfirmResult> {
		return this.request("POST", `/actions/${actionId}/confirm`, {});
	}

	cancelAction(actionId: string): Observable<{ action: AiPendingAction }> {
		return this.request("POST", `/actions/${actionId}/cancel`, {});
	}

	setFeedback(messageId: string, feedback: AiFeedback | null): Observable<{ message: AiMessage }> {
		return this.request("POST", `/messages/${messageId}/feedback`, { feedback });
	}

	private request<T>(method: string, path: string, body?: object): Observable<T> {
		return this.http
			.request<ApiResponse<T>>(method, `${this.apiUrl}${path}`, { body, context: withInlineErrors() })
			.pipe(
				map((response) => {
					if (!response?.success || !response.data) {
						throw new Error("Unexpected assistant response");
					}
					return response.data;
				}),
			);
	}
}
