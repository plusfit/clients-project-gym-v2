import { HttpErrorResponse } from "@angular/common/http";

const DEFAULT_MESSAGE = "Algo salió mal. Probá de nuevo en un rato.";

const MESSAGES: Record<number, string> = {
	0: "No hay conexión. Revisá tu internet y probá de nuevo.",
	400: "No pudimos enviar ese mensaje. Revisalo y probá de nuevo.",
	401: "Tu sesión venció. La estamos renovando.",
	404: "No encontramos esa propuesta. Pedísela de nuevo al asistente.",
	409: "Esa propuesta ya no está disponible. Pedísela de nuevo al asistente.",
	429: "Llegaste al límite de mensajes de hoy. Mañana podés seguir.",
	503: "El asistente no está disponible en este momento. Probá de nuevo en un rato.",
};

/** Statuses whose body carries a readable Spanish message written by the backend */
const READABLE_STATUSES = [400, 404, 409, 429, 503];

/**
 * The request may have been carried out even though it failed: its reply got lost or cut on the way.
 * A 503 with a message is the assistant itself saying that it did nothing.
 */
export function isOutcomeUnknown(error: unknown): boolean {
	if (!(error instanceof HttpErrorResponse)) return false;
	return error.status === 0 || (error.status >= 500 && !(error.status === 503 && backendMessage(error)));
}

export function aiErrorMessage(error: unknown): string {
	if (!(error instanceof HttpErrorResponse)) {
		return DEFAULT_MESSAGE;
	}
	return backendMessage(error) ?? MESSAGES[error.status] ?? DEFAULT_MESSAGE;
}

function backendMessage(error: HttpErrorResponse): string | null {
	// Usually { data: { message } }, but the daily limit sends the text itself in data.
	// Validation errors send an array of technical messages, which is not shown.
	const data = error.error?.data;
	const fromBackend = typeof data === "string" ? data : (data?.message ?? error.error?.message);
	const isReadable = READABLE_STATUSES.includes(error.status) && typeof fromBackend === "string" && fromBackend;
	return isReadable ? fromBackend : null;
}
